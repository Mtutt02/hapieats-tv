-- SEC-040 STEP 0 (additive, safe before the client ships): the two own-row functions only. No grants are touched.
-- Phase B client (lib/billing.ts) calls these, so they MUST exist before that client is deployed. up.sql (the lock) re-creates them idempotently.
BEGIN;
CREATE OR REPLACE FUNCTION public.get_my_billing()
RETURNS TABLE (stripe_customer_id text, stripe_connect_id text, platform_subscription_status text,
               suspended_at timestamptz, suspension_reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.stripe_customer_id, p.stripe_connect_id, p.platform_subscription_status, p.suspended_at, p.suspension_reason
    FROM public.profiles p WHERE p.id = auth.uid()
$$;
REVOKE ALL ON FUNCTION public.get_my_billing() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_billing() TO authenticated;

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
