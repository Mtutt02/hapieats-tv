import type { SupabaseClient } from '@supabase/supabase-js'
import type Stripe from 'stripe'

/**
 * Own billing/status fields of the signed-in user (SEC-040).
 *
 * profiles.stripe_customer_id / stripe_connect_id / suspended_at / suspension_reason are NOT readable
 * by the authenticated API role any more (column grants), so session clients go through the
 * SECURITY DEFINER functions get_my_billing() / set_my_stripe_customer_id(), which are scoped to
 * auth.uid() inside the database. Callers must have verified the session with auth.getUser() first.
 * Everything here fails CLOSED: a database error throws, it is never read as "no customer yet".
 */
export interface MyBilling {
  stripe_customer_id: string | null
  stripe_connect_id: string | null
  platform_subscription_status: string | null
  suspended_at: string | null
  suspension_reason: string | null
}

const EMPTY: MyBilling = {
  stripe_customer_id: null,
  stripe_connect_id: null,
  platform_subscription_status: null,
  suspended_at: null,
  suspension_reason: null,
}

export async function getMyBilling(supabase: SupabaseClient): Promise<MyBilling> {
  const { data, error } = await supabase.rpc('get_my_billing')
  if (error) throw new Error(`get_my_billing failed: ${error.message}`)
  const row = Array.isArray(data) ? data[0] : data
  return row ? { ...EMPTY, ...(row as Partial<MyBilling>) } : { ...EMPTY }
}

/** Existing Stripe customer of the caller, or create one and store it (set-once, race safe). */
export async function ensureStripeCustomerId(
  supabase: SupabaseClient,
  stripe: Stripe,
  user: { id: string; email?: string | null },
): Promise<string> {
  const existing = (await getMyBilling(supabase)).stripe_customer_id
  if (existing) return existing

  const customer = await stripe.customers.create({
    email: user.email ?? undefined,
    metadata: { supabase_user_id: user.id },
  })

  const { data: stored, error } = await supabase.rpc('set_my_stripe_customer_id', { p_customer_id: customer.id })
  if (error) {
    await stripe.customers.del(customer.id).catch(() => {})
    throw new Error(`set_my_stripe_customer_id failed: ${error.message}`)
  }
  if (stored === true) return customer.id

  // Another request stored a customer first: use that one and drop the one we just made.
  const winner = (await getMyBilling(supabase)).stripe_customer_id
  await stripe.customers.del(customer.id).catch(() => {})
  if (!winner) throw new Error('stripe customer id could not be stored')
  return winner
}

/**
 * Existing Stripe Connect account of the caller, or create one and store it. The write uses the
 * service client (no RPC, nothing client-supplied: the id comes from Stripe and the row from the
 * verified session user) and is set-once (.is('stripe_connect_id', null)).
 */
export async function ensureStripeConnectId(
  supabase: SupabaseClient,
  service: SupabaseClient,
  stripe: Stripe,
  user: { id: string; email?: string | null },
): Promise<string> {
  const existing = (await getMyBilling(supabase)).stripe_connect_id
  if (existing) return existing

  const account = await stripe.accounts.create({
    type: 'express',
    email: user.email ?? undefined,
    capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
    metadata: { supabase_user_id: user.id },
  })

  const { data, error } = await service
    .from('profiles')
    .update({ stripe_connect_id: account.id })
    .eq('id', user.id)
    .is('stripe_connect_id', null)
    .select('stripe_connect_id')
  if (error) {
    await stripe.accounts.del(account.id).catch(() => {})
    throw new Error(`stripe_connect_id store failed: ${error.message}`)
  }
  if (data && data.length === 1) return account.id

  const winner = (await getMyBilling(supabase)).stripe_connect_id
  await stripe.accounts.del(account.id).catch(() => {})
  if (!winner) throw new Error('stripe connect id could not be stored')
  return winner
}
