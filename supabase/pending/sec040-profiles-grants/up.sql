-- SEC-040 HapiEats TV (project hjvmpltmhxpvrewncnev): lock public.profiles to column grants. NOT applied (pending).
-- ORDER: apply LAST, only after the client that stops reading/writing own billing columns through the session client is live
--        (see README.md call-site list), then run the anon + authenticated probes in README.md.
-- Live state read 2026-11-28 (read-only): relacl anon/authenticated = arwdxtm (table-wide), has_column_privilege(role,UPDATE)=true for both,
-- RLS on (SELECT using true; UPDATE own row; moderators_suspend_profiles), trigger profiles_guard_privileged already blocks authenticated writes
-- to role/suspension/stripe_connect_id/stripe_account_id/platform_subscription_*/is_verified_chef/follower_count (kept: defense in depth).
-- Dependents preflight (policy/invoker fn/view reading suspended_at, suspension_reason, stripe_*, platform_subscription_*, email): 0 rows.
-- The only DB function that writes profiles (sync_follower_count) is SECURITY DEFINER -> unaffected.
BEGIN;

-- 1. Drop every table- and column-level privilege for the two API roles (service_role/postgres untouched).
REVOKE ALL ON TABLE public.profiles FROM anon, authenticated;

-- 2. SELECT by column. email, stripe_account_id, platform_subscription_id are granted to nobody (service_role only).
--    role stays readable: RLS policies on other tables read profiles.role as the caller (stations, moderator, creator_ecosystem). Phase 2: is_admin() helper, then drop role.
GRANT SELECT (id, username, display_name, bio, avatar_url, banner_url, is_creator, created_at, updated_at,
              profile_visibility, allow_comments, show_in_search, deleted_at, is_verified_chef,
              follower_count, flavor_profile, streak_count, role, platform_subscription_status) ON public.profiles TO anon;
GRANT SELECT (id, username, display_name, bio, avatar_url, banner_url, is_creator, created_at, updated_at,
              profile_visibility, allow_comments, show_in_search, deleted_at, is_verified_chef,
              follower_count, flavor_profile, streak_count, role, platform_subscription_status) ON public.profiles TO authenticated;
-- platform_subscription_status stays readable to anon AND authenticated (a Pro flag; exactly today's exposure): installed mobile builds embed it on other creators in signed-out feeds (watch, live-room). Marlowe decision 11-28. Phase 2: drop it from BOTH grants once the new mobile build is widely installed.
-- NOT granted to authenticated any more: suspended_at, suspension_reason, stripe_customer_id, stripe_connect_id
-- (the "viewable by everyone" policy made them readable for every row). Own values: get_my_billing() below.

-- 3. Writes: no INSERT/DELETE for API roles (signup goes through SECURITY DEFINER handle_new_user; deletes/admin edits use service_role).
--    UPDATE only the self-edit columns the app writes through the session client (RLS "Users can update their own profile" still scopes rows to auth.uid()).
--    is_creator stays because app/api/channels/create/route.ts sets it through the session client (open channel posting): known, listed under open risks.
GRANT UPDATE (display_name, username, bio, avatar_url, banner_url, profile_visibility, allow_comments, show_in_search,
              is_creator, updated_at) ON public.profiles TO authenticated;

-- 4. Own billing/status fields: SECURITY DEFINER, scoped to auth.uid(), no arguments that pick a row. Not callable by anon.
CREATE OR REPLACE FUNCTION public.get_my_billing()
RETURNS TABLE (stripe_customer_id text, stripe_connect_id text, platform_subscription_status text,
               suspended_at timestamptz, suspension_reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.stripe_customer_id, p.stripe_connect_id, p.platform_subscription_status, p.suspended_at, p.suspension_reason
    FROM public.profiles p WHERE p.id = auth.uid()
$$;
REVOKE ALL ON FUNCTION public.get_my_billing() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_billing() TO authenticated;

-- Set-once: stores the caller's own Stripe customer id only while it is empty and only if it looks like one; never overwrites.
CREATE OR REPLACE FUNCTION public.set_my_stripe_customer_id(p_customer_id text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501'; END IF;
  IF p_customer_id IS NULL OR p_customer_id !~ '^cus_[A-Za-z0-9]{6,64}$' THEN
    RAISE EXCEPTION 'invalid customer id' USING ERRCODE = '22023';
  END IF;
  UPDATE public.profiles SET stripe_customer_id = p_customer_id
   WHERE id = auth.uid() AND stripe_customer_id IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;
REVOKE ALL ON FUNCTION public.set_my_stripe_customer_id(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_my_stripe_customer_id(text) TO authenticated;

COMMIT;
