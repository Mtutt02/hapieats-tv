-- SEC-040 READ-ONLY pre-check, run in the SQL editor BEFORE up-step0-functions.sql / up.sql.
-- up-step0 / up.sql use CREATE OR REPLACE FUNCTION: if a function with the same name+args already exists live, it would be silently overwritten.
-- Expect 0 rows. Any row = STOP, read prosrc/proacl and decide (rename the new function or merge) before applying.
SELECT n.nspname AS schema, p.proname, pg_get_function_identity_arguments(p.oid) AS args, p.prosecdef AS security_definer,
       pg_get_userbyid(p.proowner) AS owner, p.proacl::text AS acl, left(regexp_replace(p.prosrc, '\s+', ' ', 'g'), 200) AS src_head
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE p.proname IN ('get_my_billing', 'set_my_stripe_customer_id');
