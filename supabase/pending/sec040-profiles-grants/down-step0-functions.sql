-- Rollback of STEP 0 (only after any client calling these is reverted).
BEGIN;
DROP FUNCTION IF EXISTS public.get_my_billing();
DROP FUNCTION IF EXISTS public.set_my_stripe_customer_id(text);
COMMIT;
