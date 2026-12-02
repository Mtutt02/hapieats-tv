// Run: node --test tests/billing.test.mjs   (Node >= 22.18 strips the TypeScript types of lib/billing.ts natively; no dependencies)
import test from 'node:test'
import assert from 'node:assert/strict'
import { getMyBilling, ensureStripeCustomerId, ensureStripeConnectId } from '../lib/billing.ts'

const row = (o = {}) => ({ stripe_customer_id: null, stripe_connect_id: null, platform_subscription_status: null, suspended_at: null, suspension_reason: null, ...o })
// rpc handlers: get -> queue of results, set -> result
const sb = ({ gets = [], set = { data: true, error: null } } = {}) => {
  const calls = []
  return { calls, rpc: async (name, args) => { calls.push([name, args]); return name === 'get_my_billing' ? gets.shift() ?? { data: [row()], error: null } : set } }
}
const stripeFake = () => {
  const s = { created: [], deleted: [], acctCreated: [], accDeleted: [] }
  s.customers = { create: async (a) => { s.created.push(a); return { id: 'cus_new' + s.created.length + 'abcdef' } }, del: async (id) => { s.deleted.push(id) } }
  s.accounts = { create: async (a) => { s.acctCreated.push(a); return { id: 'acct_new1' } }, del: async (id) => { s.accDeleted.push(id) } }
  return s
}
const user = { id: 'u1', email: 'u@x.test' }

test('getMyBilling: empty result row -> all null; db error throws (fail closed)', async () => {
  assert.equal((await getMyBilling(sb({ gets: [{ data: [], error: null }] }))).stripe_customer_id, null)
  await assert.rejects(getMyBilling(sb({ gets: [{ data: null, error: { message: 'boom' } }] })), /get_my_billing failed/)
})
test('ensureStripeCustomerId: existing id is returned, Stripe untouched', async () => {
  const st = stripeFake(); const c = sb({ gets: [{ data: [row({ stripe_customer_id: 'cus_exist12345' })], error: null }] })
  assert.equal(await ensureStripeCustomerId(c, st, user), 'cus_exist12345'); assert.equal(st.created.length, 0)
})
test('ensureStripeCustomerId: creates, stores via set_my_stripe_customer_id with only the id (no user id sent)', async () => {
  const st = stripeFake(); const c = sb()
  assert.equal(await ensureStripeCustomerId(c, st, user), 'cus_new1abcdef')
  assert.deepEqual(c.calls.at(-1), ['set_my_stripe_customer_id', { p_customer_id: 'cus_new1abcdef' }])
  assert.deepEqual(st.created[0], { email: 'u@x.test', metadata: { supabase_user_id: 'u1' } })
})
test('ensureStripeCustomerId: lost race -> uses the stored id and deletes the orphan customer', async () => {
  const st = stripeFake(); const c = sb({ gets: [{ data: [row()], error: null }, { data: [row({ stripe_customer_id: 'cus_winner1234' })], error: null }], set: { data: false, error: null } })
  assert.equal(await ensureStripeCustomerId(c, st, user), 'cus_winner1234'); assert.deepEqual(st.deleted, ['cus_new1abcdef'])
})
test('ensureStripeCustomerId: store error throws, never silently continues', async () => {
  const st = stripeFake()
  await assert.rejects(ensureStripeCustomerId(sb({ set: { data: null, error: { message: 'denied' } } }), st, user), /set_my_stripe_customer_id failed/)
  assert.deepEqual(st.deleted, ['cus_new1abcdef'])
})
test('ensureStripeCustomerId: read error throws before any Stripe call', async () => {
  const st = stripeFake()
  await assert.rejects(ensureStripeCustomerId(sb({ gets: [{ data: null, error: { message: 'x' } }] }), st, user))
  assert.equal(st.created.length, 0)
})
const svc = (res) => { const q = { upd: null, filters: [] }; const chain = { update: (v) => { q.upd = v; return chain }, eq: (...a) => { q.filters.push(['eq', ...a]); return chain }, is: (...a) => { q.filters.push(['is', ...a]); return chain }, select: async () => res }; return { q, from: (t) => { q.table = t; return chain } } }
test('ensureStripeConnectId: stores set-once for the verified user id with the service client', async () => {
  const st = stripeFake(); const s = svc({ data: [{ stripe_connect_id: 'acct_new1' }], error: null })
  assert.equal(await ensureStripeConnectId(sb(), s, st, user), 'acct_new1')
  assert.equal(s.q.table, 'profiles'); assert.deepEqual(s.q.upd, { stripe_connect_id: 'acct_new1' })
  assert.deepEqual(s.q.filters, [['eq', 'id', 'u1'], ['is', 'stripe_connect_id', null]])
})
test('ensureStripeConnectId: existing returned; race deletes orphan; store error throws', async () => {
  const st = stripeFake()
  assert.equal(await ensureStripeConnectId(sb({ gets: [{ data: [row({ stripe_connect_id: 'acct_old' })], error: null }] }), svc({}), st, user), 'acct_old')
  assert.equal(await ensureStripeConnectId(sb({ gets: [{ data: [row()], error: null }, { data: [row({ stripe_connect_id: 'acct_win' })], error: null }] }), svc({ data: [], error: null }), st, user), 'acct_win')
  assert.deepEqual(st.accDeleted, ['acct_new1'])
  await assert.rejects(ensureStripeConnectId(sb(), svc({ data: null, error: { message: 'x' } }), st, user), /store failed/)
  assert.deepEqual(st.accDeleted, ['acct_new1', 'acct_new1'])
  await assert.rejects(ensureStripeConnectId(sb({ gets: [{ data: [row()], error: null }, { data: [row()], error: null }] }), svc({ data: [], error: null }), st, user), /could not be stored/)
  assert.equal(st.accDeleted.length, 3)
})
