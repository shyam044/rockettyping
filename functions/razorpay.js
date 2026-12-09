'use strict';
/*
 * Razorpay helpers (pure: no Firebase, no network) so they can be unit-tested.
 *   - verifyWebhookSignature : X-Razorpay-Signature = hex HMAC-SHA256 of the RAW body with the webhook secret
 *   - planFromRazorpayEvent  : webhook event -> what to write to /premium/{uid} (same plan shape as paddle.js)
 */
const crypto = require('crypto');
const { GRACE_MS } = require('./paddle');

const UID_RE = /^[A-Za-z0-9]{6,128}$/;

function verifyWebhookSignature(rawBody, signature, secret) {
  if (!rawBody || !signature || !secret) return false;
  if (!/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest();
  const got = Buffer.from(signature, 'hex');
  return got.length === expected.length && crypto.timingSafeEqual(got, expected);
}

const uidFrom = (sub) => {
  const n = sub && sub.notes;
  const u = n && typeof n === 'object' && !Array.isArray(n) ? n.uid : null;
  return typeof u === 'string' && UID_RE.test(u) ? u : null;
};

const STATUS_EVENTS = new Set([
  'subscription.authenticated', 'subscription.activated', 'subscription.pending', 'subscription.halted',
  'subscription.paused', 'subscription.resumed', 'subscription.cancelled', 'subscription.completed',
  'subscription.updated',
]);

const planOfSub = (sub, cfg) => {
  const id = sub && sub.plan_id;
  if (id && id === cfg.monthlyPlanId) return 'monthly';
  if (id && id === cfg.yearlyPlanId) return 'yearly';
  return null;
};

function planFromRazorpayEvent(event, cfg) {
  const type = event && event.event;
  const pl = event && event.payload;
  if (!type || !pl) return { action: 'ignore' };
  const now = cfg.now != null ? cfg.now : Date.now();
  const sub = pl.subscription && pl.subscription.entity;
  const pay = pl.payment && pl.payment.entity;
  const captured = (p) => !!p && (p.status === 'captured' || p.captured === true);

  // A subscription charge succeeded (monthly OR yearly; first payment AND every renewal) -> unlock / extend Premium.
  if (type === 'subscription.charged') {
    const plan = planOfSub(sub, cfg);
    if (!plan || !captured(pay)) return { action: 'ignore' };
    const periodEnd = Number(sub.current_end) * 1000;
    if (!Number.isFinite(periodEnd) || periodEnd <= 0) return { action: 'ignore' };
    return {
      action: 'grant',
      uid: uidFrom(sub),
      lookup: { field: 'subscriptionId', value: sub.id },
      fields: {
        until: periodEnd + GRACE_MS, // paid period + 24 h grace
        periodEnd, status: 'active', provider: 'razorpay', plan,
        subscriptionId: sub.id, customerId: sub.customer_id || null, lastTxn: pay.id, cancelAt: null,
      },
    };
  }

  // Lifecycle only updates the status shown in the UI. It never extends access.
  if (STATUS_EVENTS.has(type)) {
    if (!planOfSub(sub, cfg)) return { action: 'ignore' };
    return {
      action: 'status',
      uid: uidFrom(sub),
      lookup: { field: 'subscriptionId', value: sub.id },
      fields: { status: sub.status || 'active', provider: 'razorpay', subscriptionId: sub.id, customerId: sub.customer_id || null },
    };
  }

  // Full refund -> access ends immediately. Partial refunds are ignored.
  if (type === 'refund.processed') {
    const refund = pl.refund && pl.refund.entity;
    if (!refund || !refund.payment_id) return { action: 'ignore' };
    const fully = pay && (pay.status === 'refunded' || Number(pay.amount_refunded) >= Number(pay.amount));
    if (!fully) return { action: 'ignore' };
    return {
      action: 'revoke',
      uid: null,
      lookup: { field: 'lastTxn', value: refund.payment_id },
      fields: { until: now, periodEnd: now, plan: null, status: 'refunded' },
    };
  }
  return { action: 'ignore' };
}

/**
 * After the member cancels: when does the period they ALREADY PAID FOR end?
 * Our own record (periodEnd) is the source of truth; Razorpay's reply is only a fallback.
 */
function cancelAtFrom(cur, apiJson, now = Date.now()) {
  const stored = Number(cur && cur.periodEnd);
  if (stored > now) return stored;
  const fromApi = Number(apiJson && apiJson.current_end) * 1000;
  if (fromApi > now) return fromApi;
  const until = Number(cur && cur.until);
  return until > now ? until : null;
}

module.exports = { verifyWebhookSignature, planFromRazorpayEvent, cancelAtFrom };
