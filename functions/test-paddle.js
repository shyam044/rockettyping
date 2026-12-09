// Run: cd functions && npm test      (no network, no Firebase needed)
const assert = require('assert');
const crypto = require('crypto');
const { verifySignature, planFromEvent, DAY, GRACE_MS } = require('./paddle');

const secret = 'pdl_ntfset_test';
const body = JSON.stringify({ event_id: 'evt_1', event_type: 'transaction.completed' });
const now = Date.now();
const ts = Math.floor(now / 1000);
const h1 = crypto.createHmac('sha256', secret).update(`${ts}:${body}`).digest('hex');

assert(verifySignature(body, `ts=${ts};h1=${h1}`, secret, now), 'valid signature accepted');
assert(!verifySignature(body + ' ', `ts=${ts};h1=${h1}`, secret, now), 'tampered body rejected');
assert(!verifySignature(body, `ts=${ts};h1=${h1}`, 'wrong', now), 'wrong secret rejected');
assert(!verifySignature(body, `ts=${ts - 3600};h1=${h1}`, secret, now), 'old timestamp rejected');
assert(!verifySignature(body, 'garbage', secret, now), 'garbage header rejected');
assert(!verifySignature(body, `ts=${ts};h1=zz`, secret, now), 'non-hex signature rejected');
assert(verifySignature(body, `ts=${ts};h1=${'0'.repeat(64)};h1=${h1}`, secret, now), 'rotation: any matching h1 accepted');

const cfg = { yearlyPriceId: 'pri_year', now };
const uid = 'AbC123xyz789AbC123xyz789Abcd';
const ends = new Date(now + 365 * DAY).toISOString();
const item = (id) => [{ price: { id } }];

// yearly subscription payment
let p = planFromEvent({ event_type: 'transaction.completed', data: { id: 'txn_1', subscription_id: 'sub_1', customer_id: 'ctm_1',
  custom_data: { uid }, items: item('pri_year'), billing_period: { ends_at: ends } } }, cfg);
assert.strictEqual(p.action, 'grant'); assert.strictEqual(p.uid, uid); assert.strictEqual(p.fields.plan, 'yearly');
assert.strictEqual(p.fields.until, Date.parse(ends) + GRACE_MS);

// wrong or misconfigured prices can never grant anything
assert.strictEqual(planFromEvent({ event_type: 'transaction.completed', data: { id: 't', custom_data: { uid }, items: item('pri_year') } }, cfg).action, 'ignore', 'yearly price that is one-time is ignored');
assert.strictEqual(planFromEvent({ event_type: 'transaction.completed', data: { id: 't', custom_data: { uid }, items: item('pri_other') } }, cfg).action, 'ignore', 'other product ignored');
p = planFromEvent({ event_type: 'transaction.completed', data: { id: 't', custom_data: { uid: '../../x' }, subscription_id: 'sub_9', items: item('pri_year') } }, cfg);
assert.strictEqual(p.uid, null, 'unsafe uid rejected, falls back to subscription lookup');

// subscription lifecycle never extends access
p = planFromEvent({ event_type: 'subscription.updated', data: { id: 'sub_1', status: 'active', customer_id: 'ctm_1', items: item('pri_year'),
  scheduled_change: { action: 'cancel', effective_at: ends } } }, cfg);
assert.strictEqual(p.action, 'status'); assert.strictEqual(p.fields.cancelAt, Date.parse(ends)); assert.strictEqual(p.fields.until, undefined);

// refunds / chargebacks
p = planFromEvent({ event_type: 'adjustment.updated', data: { status: 'approved', action: 'refund', type: 'full', transaction_id: 'txn_1' } }, cfg);
assert.strictEqual(p.action, 'revoke'); assert.strictEqual(p.fields.until, now); assert.strictEqual(p.fields.plan, null);
assert.strictEqual(planFromEvent({ event_type: 'adjustment.updated', data: { status: 'approved', action: 'refund', type: 'partial', transaction_id: 'txn_1' } }, cfg).action, 'ignore');
assert.strictEqual(planFromEvent({ event_type: 'adjustment.updated', data: { status: 'pending_approval', action: 'refund', transaction_id: 'txn_1' } }, cfg).action, 'ignore');
assert.strictEqual(planFromEvent({ event_type: 'customer.created', data: {} }, cfg).action, 'ignore');
console.log('All Paddle backend tests passed');
