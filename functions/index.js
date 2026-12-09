'use strict';
/*
 * Rocket Typing Premium backend (Firebase Cloud Functions v2)
 *
 *   India          -> Razorpay, in INR:   ₹99 / month   or   ₹999 / year
 *   Rest of world  -> Paddle (merchant of record, shown in the buyer's own currency):  $9.99 / year
 *
 *   createCheckout      POST  signed-in user -> Razorpay subscription / Paddle transaction tagged with their uid
 *   createPortal        POST  signed-in user -> Paddle's "manage / cancel subscription" page (yearly plan)
 *   cancelSubscription  POST  signed-in user -> Razorpay: stop billing now (Premium continues to the end of the paid period)
 *   razorpayWebhook     POST  Razorpay -> verified server-to-server -> writes /premium/{uid}
 *   paddleWebhook       POST  Paddle   -> verified server-to-server -> writes /premium/{uid}
 *
 * Security model
 *   - Browsers can NEVER grant themselves Premium: Firestore rules make /premium/* read-only for clients.
 *     Only this code (Admin SDK) writes it, and only after a gateway's signature has been verified.
 *   - Card / UPI details never touch this site or these functions; Razorpay and Paddle host the payment forms.
 *   - API keys and webhook secrets live in Secret Manager, never in code or in the browser.
 *
 * Config (see setup steps)
 *   secrets (set all four; use any placeholder text for a gateway you are not enabling yet):
 *       RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET, PADDLE_API_KEY, PADDLE_WEBHOOK_SECRET
 *   functions/.env :
 *       RAZORPAY_KEY_ID=rzp_live_xxxxxxxx
 *       RAZORPAY_PLAN_MONTHLY=plan_xxxxxxxx   # ₹99  every 1 month   (Razorpay dashboard > Subscriptions > Plans)
 *       RAZORPAY_PLAN_YEARLY=plan_xxxxxxxx    # ₹999 every 1 year
 *       PADDLE_PRICE_YEARLY=pri_xxxxxxxx      # $9.99 recurring, every 1 year
 *       PADDLE_ENV=production                 # LIVE ("sandbox" only when testing with sandbox keys)
 */
const { onRequest } = require('firebase-functions/v2/https');
const { defineSecret, defineString } = require('firebase-functions/params');
const logger = require('firebase-functions/logger');
const crypto = require('crypto');
const admin = require('firebase-admin');
const { verifySignature: verifyPaddle, planFromEvent: paddlePlan } = require('./paddle');
const { verifyWebhookSignature: verifyRazorpay, planFromRazorpayEvent, cancelAtFrom } = require('./razorpay');

admin.initializeApp();
const db = admin.firestore();

const REGION = 'asia-south1'; // Mumbai. If you change it, change CFG.api in /premium.js too.
// Only your real website may call these functions (other origins are refused by the browser's CORS check).
const ORIGINS = ['https://rockettyping.com', 'https://www.rockettyping.com'];
const RZP_TOTAL_COUNT = { monthly: 120, yearly: 10 }; // billing cycles authorised (10 years); the user can cancel anytime

const RAZORPAY_KEY_SECRET = defineSecret('RAZORPAY_KEY_SECRET');
const RAZORPAY_WEBHOOK_SECRET = defineSecret('RAZORPAY_WEBHOOK_SECRET');
const PADDLE_API_KEY = defineSecret('PADDLE_API_KEY');
const PADDLE_WEBHOOK_SECRET = defineSecret('PADDLE_WEBHOOK_SECRET');
const RAZORPAY_KEY_ID = defineString('RAZORPAY_KEY_ID', { default: '' });
const RAZORPAY_PLAN_MONTHLY = defineString('RAZORPAY_PLAN_MONTHLY', { default: '' });
const RAZORPAY_PLAN_YEARLY = defineString('RAZORPAY_PLAN_YEARLY', { default: '' });
const PADDLE_PRICE_YEARLY = defineString('PADDLE_PRICE_YEARLY', { default: '' });
const PADDLE_ENV = defineString('PADDLE_ENV', { default: 'production' });

const razorpayCfg = () => ({ monthlyPlanId: RAZORPAY_PLAN_MONTHLY.value(), yearlyPlanId: RAZORPAY_PLAN_YEARLY.value() });
const paddleCfg = () => ({ yearlyPriceId: PADDLE_PRICE_YEARLY.value() });

const paddleBase = () => (PADDLE_ENV.value() === 'production' ? 'https://api.paddle.com' : 'https://sandbox-api.paddle.com');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function authenticate(req) {
  const m = /^Bearer (.+)$/.exec(req.get('Authorization') || '');
  if (!m) throw new HttpError(401, 'Please sign in first.');
  let decoded;
  try {
    decoded = await admin.auth().verifyIdToken(m[1]);
  } catch (e) {
    throw new HttpError(401, 'Please sign in again.');
  }
  // App Check: proves the call comes from the real site (same protection your Firestore already uses).
  if (process.env.REQUIRE_APP_CHECK !== 'false') {
    const t = req.get('X-Firebase-AppCheck');
    if (!t) throw new HttpError(401, 'Verification failed. Please refresh and try again.');
    try {
      await admin.appCheck().verifyToken(t);
    } catch (e) {
      throw new HttpError(401, 'Verification failed. Please refresh and try again.');
    }
  }
  return decoded;
}

async function gatewayFetch(name, url, init) {
  const r = await fetch(url, init);
  let json = null;
  try { json = await r.json(); } catch (e) { /* non-JSON error page */ }
  if (!r.ok) {
    logger.error(name + ' API error', { url: url.replace(/\/\/[^/]+/, ''), status: r.status, error: json && json.error });
    throw new HttpError(502, 'Payment service is unavailable right now. Please try again shortly.');
  }
  return json;
}
const paddleFetch = (path, method, body) =>
  gatewayFetch('Paddle', paddleBase() + path, {
    method,
    headers: { Authorization: `Bearer ${PADDLE_API_KEY.value()}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
const razorpayFetch = (path, method, body) =>
  gatewayFetch('Razorpay', 'https://api.razorpay.com/v1' + path, {
    method,
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${RAZORPAY_KEY_ID.value()}:${RAZORPAY_KEY_SECRET.value()}`).toString('base64'),
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });

function wrap(handler) {
  return async (req, res) => {
    try {
      if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
      const out = await handler(req);
      res.status(200).json(out);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (!(e instanceof HttpError)) logger.error('Unhandled error', e);
      res.status(status).json({ error: e instanceof HttpError ? e.message : 'Something went wrong.' });
    }
  };
}

const common = { region: REGION, cors: ORIGINS, maxInstances: 5, timeoutSeconds: 30 };
const readPremium = async (uid) => {
  const snap = await db.doc(`premium/${uid}`).get();
  return snap.exists ? snap.data() : null;
};

// ── 1) Start a purchase ─────────────────────────────────────────────────────
exports.createCheckout = onRequest(
  { ...common, secrets: [PADDLE_API_KEY, RAZORPAY_KEY_SECRET] },
  wrap(async (req) => {
    const user = await authenticate(req);
    const provider = req.body && req.body.provider === 'razorpay' ? 'razorpay' : 'paddle';
    const plan = req.body && req.body.plan;
    const allowed = provider === 'razorpay' ? ['monthly', 'yearly'] : ['yearly'];
    if (!allowed.includes(plan)) throw new HttpError(400, 'Please choose a plan.');

    const cur = await readPremium(user.uid);
    if (cur && Number(cur.until) > Date.now()) return { alreadyPremium: true };

    if (provider === 'razorpay') {
      if (!RAZORPAY_KEY_ID.value()) throw new HttpError(503, 'This payment method is not available yet.');
      const planId = plan === 'monthly' ? RAZORPAY_PLAN_MONTHLY.value() : RAZORPAY_PLAN_YEARLY.value();
      if (!planId) throw new HttpError(503, 'This plan is not available yet.');
      const json = await razorpayFetch('/subscriptions', 'POST', {
        plan_id: planId,
        total_count: RZP_TOTAL_COUNT[plan],
        quantity: 1,
        customer_notify: 1,
        notes: { uid: user.uid, plan }, // how the webhook knows WHO paid; set here, on the server
      });
      const id = json && json.id;
      if (!/^sub_[A-Za-z0-9]+$/.test(id || '')) throw new HttpError(502, 'Could not start checkout. Please try again.');
      return { provider, plan, subscriptionId: id, keyId: RAZORPAY_KEY_ID.value() };
    }

    const priceId = PADDLE_PRICE_YEARLY.value();
    if (!priceId) throw new HttpError(503, 'This plan is not available yet.');
    const body = {
      items: [{ price_id: priceId, quantity: 1 }],
      collection_mode: 'automatic',
      custom_data: { uid: user.uid, plan },
    };
    if (cur && /^ctm_[a-z0-9]+$/.test(cur.customerId || '')) body.customer_id = cur.customerId;
    const json = await paddleFetch('/transactions', 'POST', body);
    const id = json && json.data && json.data.id;
    if (!/^txn_[a-z0-9]+$/.test(id || '')) throw new HttpError(502, 'Could not start checkout. Please try again.');
    return { provider, plan, transactionId: id };
  })
);

// ── 2a) Manage / cancel — Paddle customers (Paddle-hosted portal) ───────────
exports.createPortal = onRequest(
  { ...common, secrets: [PADDLE_API_KEY] },
  wrap(async (req) => {
    const user = await authenticate(req);
    const cur = await readPremium(user.uid);
    if (!cur || cur.provider === 'razorpay' || !/^ctm_[a-z0-9]+$/.test(cur.customerId || '')) throw new HttpError(404, 'No subscription found.');
    const sub = /^sub_[a-z0-9]+$/.test(cur.subscriptionId || '') ? [cur.subscriptionId] : [];
    const json = await paddleFetch(`/customers/${cur.customerId}/portal-sessions`, 'POST', { subscription_ids: sub });
    const url = json && json.data && json.data.urls && json.data.urls.general && json.data.urls.general.overview;
    if (typeof url !== 'string' || !url.startsWith('https://')) throw new HttpError(502, 'Could not open billing portal.');
    return { url };
  })
);

// ── 2b) Cancel — Razorpay customers ────────────────────────────────────────
// Billing is stopped IMMEDIATELY at Razorpay (so the dashboard shows "Cancelled" and no further charge can ever happen).
// The member keeps Premium until the end of the period they already paid for: access is decided by OUR record
// (/premium/{uid}.until), not by Razorpay's status.
exports.cancelSubscription = onRequest(
  { ...common, secrets: [RAZORPAY_KEY_SECRET] },
  wrap(async (req) => {
    const user = await authenticate(req);
    const cur = await readPremium(user.uid);
    if (!cur || cur.provider !== 'razorpay' || !/^sub_[A-Za-z0-9]+$/.test(cur.subscriptionId || '')) throw new HttpError(404, 'No subscription found.');
    if (cur.status === 'cancelled') return { cancelAt: cancelAtFrom(cur, null) }; // already cancelled (double tap / retry)
    const json = await razorpayFetch(`/subscriptions/${cur.subscriptionId}/cancel`, 'POST', { cancel_at_cycle_end: false });
    const cancelAt = cancelAtFrom(cur, json);
    await db.doc(`premium/${user.uid}`).set({ cancelAt, status: 'cancelled', updated: Date.now() }, { merge: true });
    return { cancelAt };
  })
);

// ── 3) Gateways -> us (the only place Premium is granted) ───────────────────
async function applyPlan(eventId, plan, now) {
  await db.runTransaction(async (tx) => {
    const evRef = db.collection('paddle_events').doc(eventId); // server-only collection; name kept for both gateways
    if ((await tx.get(evRef)).exists) return; // gateways retry; each event is processed once

    let ref = null;
    if (plan.uid) ref = db.doc(`premium/${plan.uid}`);
    else if (plan.lookup) {
      const q = await tx.get(db.collection('premium').where(plan.lookup.field, '==', plan.lookup.value).limit(1));
      if (!q.empty) ref = q.docs[0].ref;
    }
    let prev = {};
    if (ref) {
      const s = await tx.get(ref);
      prev = s.exists ? s.data() : {};
    }

    tx.set(evRef, {
      action: plan.action,
      at: now,
      expireAt: admin.firestore.Timestamp.fromMillis(now + 30 * 86400000), // enable a TTL policy on this field
    });
    if (!ref) {
      logger.warn('Gateway event could not be matched to a user', { eventId, action: plan.action });
      return;
    }

    const f = { ...plan.fields, updated: now };
    if (plan.action === 'grant') {
      f.until = Math.max(Number(prev.until) || 0, f.until); // out-of-order events can never shorten access
      f.uid = ref.id;
    }
    tx.set(ref, f, { merge: true });
  });
}

exports.paddleWebhook = onRequest(
  { region: REGION, secrets: [PADDLE_WEBHOOK_SECRET], maxInstances: 5, timeoutSeconds: 30 },
  async (req, res) => {
    if (req.method !== 'POST') return res.status(405).send('Method not allowed');
    const raw = req.rawBody ? req.rawBody.toString('utf8') : '';
    if (!verifyPaddle(raw, req.get('Paddle-Signature'), PADDLE_WEBHOOK_SECRET.value())) {
      logger.warn('Rejected Paddle webhook: bad signature');
      return res.status(401).send('Invalid signature');
    }
    let event;
    try {
      event = JSON.parse(raw);
    } catch (e) {
      return res.status(400).send('Bad request');
    }
    if (!event || typeof event.event_id !== 'string' || !/^[A-Za-z0-9_-]{6,100}$/.test(event.event_id)) {
      return res.status(400).send('Bad request');
    }
    try {
      const plan = paddlePlan(event, paddleCfg());
      if (plan.action !== 'ignore') await applyPlan(event.event_id, plan, Date.now());
      return res.status(200).send('ok');
    } catch (e) {
      logger.error('Paddle webhook failed', { eventId: event.event_id, message: e.message });
      return res.status(500).send('error'); // non-2xx => Paddle retries automatically
    }
  }
);

exports.razorpayWebhook = onRequest(
  { region: REGION, secrets: [RAZORPAY_WEBHOOK_SECRET], maxInstances: 5, timeoutSeconds: 30 },
  async (req, res) => {
    if (req.method !== 'POST') return res.status(405).send('Method not allowed');
    const raw = req.rawBody ? req.rawBody.toString('utf8') : '';
    if (!verifyRazorpay(raw, req.get('X-Razorpay-Signature'), RAZORPAY_WEBHOOK_SECRET.value())) {
      logger.warn('Rejected Razorpay webhook: bad signature');
      return res.status(401).send('Invalid signature');
    }
    let event;
    try {
      event = JSON.parse(raw);
    } catch (e) {
      return res.status(400).send('Bad request');
    }
    // De-duplication key: Razorpay's event id header, or a hash of the (identical-on-retry) body.
    const hdr = req.get('X-Razorpay-Event-Id') || '';
    const eventId = 'rzp_' + (/^[A-Za-z0-9_-]{6,100}$/.test(hdr) ? hdr : crypto.createHash('sha256').update(raw).digest('hex').slice(0, 40));
    try {
      const plan = planFromRazorpayEvent(event, razorpayCfg());
      if (plan.action !== 'ignore') await applyPlan(eventId, plan, Date.now());
      return res.status(200).send('ok');
    } catch (e) {
      logger.error('Razorpay webhook failed', { eventId, message: e.message });
      return res.status(500).send('error'); // non-2xx => Razorpay retries automatically
    }
  }
);
