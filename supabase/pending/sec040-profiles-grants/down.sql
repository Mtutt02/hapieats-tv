-- SEC-040 rollback: restores the exact live ACL read 2026-11-28: anon/authenticated = arwdxtm (SELECT, INSERT, UPDATE, DELETE, REFERENCES, TRIGGER, MAINTAIN), no column ACLs.
-- Not part of the restore: TRUNCATE (never granted live). Functions are dropped last; apply after any client using them is reverted.
BEGIN;
REVOKE ALL ON TABLE public.profiles FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, REFERENCES, TRIGGER, MAINTAIN ON TABLE public.profiles TO anon, authenticated;
DROP FUNCTION IF EXISTS public.get_my_billing();
DROP FUNCTION IF EXISTS public.set_my_stripe_customer_id(text);
COMMIT;
-- Verify: select relacl from pg_class where oid='public.profiles'::regclass;  expect {postgres=arwdDxtm/postgres,anon=arwdxtm/postgres,authenticated=arwdxtm/postgres,service_role=arwdDxtm/postgres}
