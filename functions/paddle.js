'use strict';
/*
 * Pure helpers (no Firebase, no network) so they can be unit-tested:
 *   - verifySignature : checks the Paddle-Signature header (HMAC-SHA256 over "ts:rawBody")
 *   - planFromEvent   : turns a Paddle webhook event into "what should we write to Firestore"
 */
const crypto = require('crypto');

const DAY = 86400000;
const GRACE_MS = DAY;                 // 24 h grace after the paid period ends (renewals settle a few hours late)
const UID_RE = /^[A-Za-z0-9]{6,128}$/; // Firebase Auth uids; never trust anything else as a document id

function verifySignature(rawBody, header, secret, nowMs = Date.now(), toleranceSec = 300) {
  if (!rawBody || !header || !secret) return false;
  let ts = null;
  const sigs = [];
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === 'ts') ts = v;
    else if (k === 'h1') sigs.push(v);
  }
  if (!ts || !/^\d+$/.test(ts) || sigs.length === 0) return false;
  if (Math.abs(nowMs / 1000 - Number(ts)) > toleranceSec) return false; // replay protection
  const expected = crypto.createHmac('sha256', secret).update(`${ts}:${rawBody}`).digest();
  return sigs.some((h) => {
    if (!/^[0-9a-f]{64}$/i.test(h)) return false;
    const got = Buffer.from(h, 'hex');
    return got.length === expected.length && crypto.timingSafeEqual(got, expected);
  });
}

const toMs = (iso) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};
const uidFrom = (data) => {
  const u = data && data.custom_data && data.custom_data.uid;
  return typeof u === 'string' && UID_RE.test(u) ? u : null;
};

// Is this one of OUR prices?  (only the yearly subscription is sold through Paddle)
const hasYearlyPrice = (items, cfg) =>
  Array.isArray(items) && items.some((i) => i && i.price && i.price.id && i.price.id === cfg.yearlyPriceId);

/**
 * @returns {{action:'ignore'}|{action:'grant'|'status'|'revoke', uid:string|null,
 *           lookup:{field:string,value:string}|null, fields:object}}
 */
function planFromEvent(event, cfg) {
  const type = event && event.event_type;
  const data = event && event.data;
  if (!type || !data) return { action: 'ignore' };
  const now = cfg.now != null ? cfg.now : Date.now();

  switch (type) {
    // A yearly subscription payment succeeded (first year AND every yearly renewal). This is what unlocks Premium.
    case 'transaction.completed': {
      if (!hasYearlyPrice(data.items, cfg)) return { action: 'ignore' };
      if (!data.subscription_id) return { action: 'ignore' }; // must be a RECURRING price; one-off payments never unlock anything
      const periodEnd = (data.billing_period && toMs(data.billing_period.ends_at)) || now + 366 * DAY;
      return {
        action: 'grant',
        uid: uidFrom(data),
        lookup: { field: 'subscriptionId', value: data.subscription_id },
        fields: {
          until: periodEnd + GRACE_MS, periodEnd, status: 'active', provider: 'paddle', plan: 'yearly',
          subscriptionId: data.subscription_id, customerId: data.customer_id || null, lastTxn: data.id, cancelAt: null,
        },
      };
    }

    // Subscription lifecycle: only keeps the status shown in the UI up to date.
    // It never extends access; only a completed payment does.
    case 'subscription.created':
    case 'subscription.activated':
    case 'subscription.updated':
    case 'subscription.resumed':
    case 'subscription.past_due':
    case 'subscription.paused':
    case 'subscription.canceled': {
      if (!hasYearlyPrice(data.items, cfg)) return { action: 'ignore' };
      const sc = data.scheduled_change;
      return {
        action: 'status',
        uid: uidFrom(data),
        lookup: { field: 'subscriptionId', value: data.id },
        fields: {
          status: data.status || 'active',
          provider: 'paddle',
          cancelAt: sc && sc.action === 'cancel' ? toMs(sc.effective_at) : null,
          subscriptionId: data.id,
          customerId: data.customer_id || null,
        },
      };
    }

    // Full refund or chargeback => access ends immediately.
    case 'adjustment.created':
    case 'adjustment.updated': {
      if (data.status !== 'approved') return { action: 'ignore' };
      if (data.action !== 'refund' && data.action !== 'chargeback') return { action: 'ignore' };
      if (data.type === 'partial') return { action: 'ignore' };
      if (!data.transaction_id) return { action: 'ignore' };
      return {
        action: 'revoke',
        uid: null,
        lookup: { field: 'lastTxn', value: data.transaction_id },
        fields: { until: now, periodEnd: now, plan: null, status: data.action === 'chargeback' ? 'chargeback' : 'refunded' },
      };
    }

    default:
      return { action: 'ignore' };
  }
}

module.exports = { verifySignature, planFromEvent, GRACE_MS, DAY };
