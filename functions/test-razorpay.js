const assert = require('assert');
const crypto = require('crypto');
const { verifyWebhookSignature, planFromRazorpayEvent, cancelAtFrom } = require('./razorpay');

const secret = 'whsec_test';
const body = JSON.stringify({ event: 'subscription.charged' });
const sig = crypto.createHmac('sha256', secret).update(body).digest('hex');
assert(verifyWebhookSignature(body, sig, secret));
assert(!verifyWebhookSignature(body + ' ', sig, secret), 'tampered body');
assert(!verifyWebhookSignature(body, sig, 'other'), 'wrong secret');
assert(!verifyWebhookSignature(body, 'abc', secret), 'malformed');
assert(!verifyWebhookSignature(body, '', secret), 'missing');

const now = Date.now(), endSec = Math.floor(now / 1000) + 30 * 86400;
const cfg = { monthlyPlanId: 'plan_m', yearlyPlanId: 'plan_y', now };
const uid = 'AbC123xyz789AbC123xyz789Abcd';
const sub = (o = {}) => ({ entity: Object.assign({ id: 'sub_1', plan_id: 'plan_m', customer_id: 'cust_1', status: 'active', current_end: endSec, notes: { uid } }, o) });
const pay = (o = {}) => ({ entity: Object.assign({ id: 'pay_1', status: 'captured', captured: true, amount: 9900, amount_refunded: 0 }, o) });

// monthly + yearly subscription charges
let p = planFromRazorpayEvent({ event: 'subscription.charged', payload: { subscription: sub(), payment: pay() } }, cfg);
assert.strictEqual(p.action, 'grant'); assert.strictEqual(p.uid, uid); assert.strictEqual(p.fields.plan, 'monthly');
assert.strictEqual(p.fields.periodEnd, endSec * 1000); assert(p.fields.until > p.fields.periodEnd);
p = planFromRazorpayEvent({ event: 'subscription.charged', payload: { subscription: sub({ plan_id: 'plan_y' }), payment: pay({ amount: 99900 }) } }, cfg);
assert.strictEqual(p.fields.plan, 'yearly');
assert.strictEqual(planFromRazorpayEvent({ event: 'subscription.charged', payload: { subscription: sub({ plan_id: 'plan_other' }), payment: pay() } }, cfg).action, 'ignore', 'unknown plan');
assert.strictEqual(planFromRazorpayEvent({ event: 'subscription.charged', payload: { subscription: sub(), payment: pay({ status: 'failed', captured: false }) } }, cfg).action, 'ignore', 'uncaptured payment');
assert.strictEqual(planFromRazorpayEvent({ event: 'subscription.charged', payload: { subscription: sub({ current_end: null }), payment: pay() } }, cfg).action, 'ignore', 'no period end');
p = planFromRazorpayEvent({ event: 'subscription.charged', payload: { subscription: sub({ notes: [] }), payment: pay() } }, cfg);
assert.strictEqual(p.uid, null, 'empty notes -> falls back to lookup by subscription id');

// a one-off order payment must never unlock Premium
assert.strictEqual(planFromRazorpayEvent({ event: 'order.paid', payload: { payment: pay() } }, cfg).action, 'ignore', 'order.paid ignored');

// lifecycle + refunds
p = planFromRazorpayEvent({ event: 'subscription.cancelled', payload: { subscription: sub({ status: 'cancelled' }) } }, cfg);
assert.strictEqual(p.action, 'status'); assert.strictEqual(p.fields.until, undefined, 'status never extends access');
p = planFromRazorpayEvent({ event: 'refund.processed', payload: { refund: { entity: { payment_id: 'pay_1' } }, payment: pay({ status: 'refunded', amount_refunded: 9900 }) } }, cfg);
assert.strictEqual(p.action, 'revoke'); assert.strictEqual(p.fields.until, now); assert.strictEqual(p.fields.plan, null);
assert.strictEqual(planFromRazorpayEvent({ event: 'refund.processed', payload: { refund: { entity: { payment_id: 'pay_1' } }, payment: pay({ amount_refunded: 2000 }) } }, cfg).action, 'ignore', 'partial refund');
assert.strictEqual(planFromRazorpayEvent({ event: 'payment.failed', payload: {} }, cfg).action, 'ignore');
// cancellation: access runs to the end of the PAID period
const future = now + 200 * 86400000;
assert.strictEqual(cancelAtFrom({ periodEnd: future, until: future + 86400000 }, {}, now), future, 'our stored period end wins');
assert.strictEqual(cancelAtFrom({}, { current_end: Math.floor(future / 1000) }, now), Math.floor(future / 1000) * 1000, 'falls back to Razorpay current_end');
assert.strictEqual(cancelAtFrom({ until: future }, {}, now), future, 'then to until');
assert.strictEqual(cancelAtFrom({ periodEnd: now - 1000 }, { current_end: null }, now), null, 'nothing valid -> null');
console.log('All Razorpay backend tests passed');
