import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { stripe } from '@/lib/stripe'
import { ensureStripeConnectId } from '@/lib/billing'

export async function POST() {
  const key = process.env.STRIPE_SECRET_KEY ?? ''
  if (!key || key === 'sk_test_' || key.length < 20 || key.includes('placeholder')) {
    return NextResponse.json({
      error: 'Stripe is not configured on this server. Add STRIPE_SECRET_KEY to your environment variables.',
      setup: true,
    }, { status: 503 })
  }

  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // SEC-040: read own id via get_my_billing(); the create+store (set-once) runs server-side with the service client for the verified user.id
  const connectId = await ensureStripeConnectId(supabase, createServiceClient(), stripe, user)

  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000'

  // Create onboarding link
  const accountLink = await stripe.accountLinks.create({
    account: connectId,
    refresh_url: `${appUrl}/dashboard/monetize?refresh=1`,
    return_url: `${appUrl}/dashboard/monetize?connected=1`,
    type: 'account_onboarding',
  })

  return NextResponse.json({ url: accountLink.url })
}
