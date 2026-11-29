# SEC-040 profiles grants (HapiEats TV, project hjvmpltmhxpvrewncnev): PENDING, not applied

Files: `up.sql`, `down.sql` (exact rollback of the live ACL read 2026-11-28: anon/authenticated = `arwdxtm`, no column ACLs).
Apply order (UPDATED Phase B): (0) `up-step0-functions.sql` (additive: only the 2 functions; rollback `down-step0-functions.sql`), (1) Phase B client (lib/billing.ts, branch sec/040-phase-b-billing-rpc) live and walked, (2) backup of ACL (`select relacl from pg_class where oid='public.profiles'::regclass`), (3) up.sql, (4) probes, (5) down.sql on any regression.

## Live facts (read-only, 2026-11-28 ~19:20 ET)
- `has_column_privilege(anon|authenticated,'public.profiles','role','UPDATE')` = true; table INSERT/UPDATE/DELETE/SELECT = true for both.
- RLS on; policies: SELECT using(true); UPDATE own row; moderators_suspend_profiles. No INSERT/DELETE policy (RLS already denies them; the revoke is defense in depth).
- Trigger `profiles_guard_privileged` (live, not in repo migrations) already blocks authenticated writes to role, suspended_at, suspension_reason, is_verified_chef, stripe_account_id, stripe_connect_id, platform_subscription_*, follower_count. It does NOT cover stripe_customer_id, email, is_creator: up.sql closes those by column grant.
- Dependents (policy / non-definer fn / view reading the dropped columns): 0 rows. Only function writing profiles: sync_follower_count (SECURITY DEFINER).

## Client call sites that must change BEFORE up.sql (session client reads/writes of columns authenticated loses)
Switch to `supabase.rpc('get_my_billing')` / `supabase.rpc('set_my_stripe_customer_id', {p_customer_id})`, or `createServiceClient()` after `auth.getUser()`:
- read stripe_customer_id + write (update own): api/classes/[classId]/enroll/checkout:71,82; api/academy/pro/subscribe:43,54; api/academy/programs/[programId]/enroll:67,78; api/academy/courses/[courseId]/enroll:159,170; api/courses/enroll:109,120; api/flavor/purchase:60,71; api/tokens/purchase:76,87; api/credits/checkout:116,127,237,248; api/stripe/checkout:55,68. (api/credits/repay already writes via service client; its read at :65 uses the session client.)
- read stripe_connect_id: (creator)/dashboard/monetize/page.tsx:20; api/stripe/connect/portal:17; api/stripe/connect/status:12; api/stripe/connect/onboard:20 (and its write :41 is ALREADY blocked by profiles_guard_privileged for the session role: use service client).
- read platform_subscription_status: (creator)/studio/go-live/page.tsx:22; api/livestreams/create:18; mobile/providers/AuthProvider.tsx:34.
- MOBILE (decided by Marlowe 11-28, final): `platform_subscription_status` is KEPT in BOTH the anon and authenticated SELECT lists (up.sql:18,21): installed builds embed it on other creators in signed-out feeds, and mobile has no OTA channel (no expo-updates). It is today's exposure of a Pro flag only. PHASE 2: drop it from both grants once the new mobile build (embeds removed, AuthProvider via get_my_billing) is widely installed. Original note: mobile/app/(tabs)/home.tsx:19, live.tsx:18, watch/[id].tsx:31, live-room/[id].tsx:42 embed `creator:creator_id(... platform_subscription_status)` for OTHER users (never displayed). Installed mobile builds would get 42501 on those feeds. Either ship a mobile build that drops the field first, or keep `platform_subscription_status` in the authenticated SELECT list (low sensitivity: a Pro flag) and treat the rest as the fix.

## Probes after apply (anon key, signed out; expect 42501 on every row)
`/rest/v1/profiles?select=email`, `?select=stripe_customer_id`, `?select=stripe_connect_id`, `?select=suspended_at`, `?select=*`; PATCH/POST/DELETE `/rest/v1/profiles`. Still 200: `?select=id,username,display_name,avatar_url,role`.
As signed-in user B: `?select=stripe_customer_id&id=eq.<A>` = 42501; `rpc/get_my_billing` returns only B's row; PATCH own `role` / `stripe_customer_id` = 42501.

## Dry run (PGlite on Rolandas-MacBook ~/sec040_lane2, model schema + live guard trigger copied from the live DB, NOT the live DB): 61/61 pass (platform_subscription_status kept for authenticated), rollback restores `anon=arwdxtm authenticated=arwdxtm`.

## DOCUMENTED EXCEPTION: `role` readable by anon + authenticated (Marlowe decision 11-28)
Live already exposes every column and RLS policies on other tables (stations, moderator, creator_ecosystem) read `profiles.role` as the caller, so it stays granted. Role values are not secret; writes are blocked (no column UPDATE grant + guard trigger).
PHASE 2 (own task): add `public.is_admin()` / `is_moderator()` SECURITY DEFINER helpers (search_path pinned, auth.uid() based, EXECUTE to authenticated), rewrite those policies to call them, probe with the preflight query, then `REVOKE SELECT (role)` from anon and authenticated.

## Phase 2 list
1. Drop `platform_subscription_status` from the anon AND authenticated SELECT grants (after the new mobile build is widely installed).
2. `is_admin()` / `is_moderator()` helpers, then drop `role` from both grants (see exception above).
3. Move `is_creator` writes to a service route.

## Open risks
1. `is_creator` stays self-writable (api/channels/create sets it through the session client; open channel posting). Phase 2: move to service client / definer function.
2. `role` readable: documented exception above.
3. moderators_suspend_profiles UPDATE policy cannot work for the API role (guard trigger + no column grant); admin suspend goes through service-role routes already.
4. Apply requires the live up.sql after client; mobile compatibility above.
