import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { stripe } from '@/lib/stripe'
import { getMyBilling } from '@/lib/billing'

export async function POST() {
  const key = process.env.STRIPE_SECRET_KEY ?? ''
  if (!key || key.length < 20 || key.includes('placeholder')) {
    return NextResponse.json({ error: 'Payments are not configured on this server.', setup: true }, { status: 503 })
  }

  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { stripe_connect_id: connectId } = await getMyBilling(supabase)

  if (!connectId) {
    return NextResponse.json({ error: 'No Stripe account connected' }, { status: 400 })
  }

  const loginLink = await stripe.accounts.createLoginLink(connectId)

  return NextResponse.json({ url: loginLink.url })
}
