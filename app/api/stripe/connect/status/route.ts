import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { stripe } from '@/lib/stripe'
import { getMyBilling } from '@/lib/billing'

export async function GET() {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { stripe_connect_id: connectId } = await getMyBilling(supabase)

  if (!connectId) {
    return NextResponse.json({ connected: false, chargesEnabled: false, payoutsEnabled: false })
  }

  const account = await stripe.accounts.retrieve(connectId)

  return NextResponse.json({
    connected: true,
    chargesEnabled: account.charges_enabled,
    payoutsEnabled: account.payouts_enabled,
    requiresInfo: !account.details_submitted,
    accountId: account.id,
  })
}
