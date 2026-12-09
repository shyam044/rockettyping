/* Rocket Typing Premium — upgrade / checkout window.
 * Loaded ON DEMAND by rtOpenUpgrade() (see index.html), so visitors who never open it download nothing extra.
 * India -> Razorpay: ₹99 / month or ₹999 / year (UPI Autopay, cards, netbanking, wallets).
 * Everywhere else -> Paddle: $9.99 / year, shown in the buyer's own currency.
 * Each gateway's script is downloaded only when it is actually needed. Card/UPI details never touch rockettyping.com.
 * Premium is granted only by the server after Paddle's signed webhook — nothing here can unlock it.
 */
(function () {
  'use strict';
  if (window._rtPremUI) return;

  /* ====== EDIT THESE VALUES (all are PUBLIC values; secrets live only on the server) ====== */
  var CFG = {
    api: 'https://asia-south1-typing-usernames.cloudfunctions.net', // your Cloud Functions base URL
    inr: { monthly: 99, yearly: 999 },               // shown to Indian visitors; must match your two Razorpay plan amounts
    // Paddle (rest of world):
    env: 'production',                               // LIVE. ('sandbox' only for testing with a test_ token)
    token: 'live_9628f99e99eff453db02fc54a2e',  // Paddle (LIVE account) > Developer tools > Authentication > Client-side token (live_…)
    priceId: 'pri_01m9bt9zzjqf3yykj6sqbxt0f7',    // Paddle (LIVE account) > Catalog > your $9.99 YEARLY price (pri_…)
    usdYearly: 9.99                                  // only for the offline fallback label
  };
  // A sandbox token only works with env 'sandbox' and a live token only with 'production' (prevents mix-ups).
  var configured = (CFG.env === 'production' ? /^live_/ : /^test_/).test(CFG.token) && /^pri_/.test(CFG.priceId);

  var FEATURE_HINT = {
    review: '▶ Typing Review is a Premium feature (you get 1 free review per day).',
    code: '💻 Coding problems 2–100 are Premium (problem 1 is free).',
    background: '🎬 Background videos, photos and your own image/video are Premium.'
  };

  var css =
    '#rt-prem-ov{position:fixed;inset:0;z-index:100000;display:none;align-items:center;justify-content:center;' +
    'padding:max(12px,env(safe-area-inset-top)) 12px max(12px,env(safe-area-inset-bottom));background:rgba(4,6,18,.78);' +
    'overscroll-behavior:contain}' +
    '#rt-prem-ov.open{display:flex}' +
    '#rt-prem-box{position:relative;box-sizing:border-box;width:min(440px,100%);max-height:100%;overflow-y:auto;' +
    'background:linear-gradient(160deg,#14142e,#0d0d22);color:#e8e8f0;border:1px solid rgba(226,183,20,.45);' +
    'border-radius:18px;padding:26px 22px 20px;box-shadow:0 20px 70px rgba(0,0,0,.65);font-family:"Roboto Mono",monospace}' +
    '#rt-prem-x{position:absolute;top:10px;right:12px;width:36px;height:36px;border:0;border-radius:50%;background:transparent;' +
    'color:#9a9ab0;font-size:22px;cursor:pointer}#rt-prem-x:hover{color:#fff}' +
    '.rtp-crown{font-size:38px;text-align:center;line-height:1}' +
    '.rtp-title{margin:8px 0 2px;text-align:center;font-size:20px;font-weight:900;letter-spacing:.5px;color:#ffd700}' +
    '.rtp-hint{margin:10px 0 0;padding:8px 10px;border-radius:8px;background:rgba(226,183,20,.1);font-size:12px;text-align:center;color:#ffe9a0}' +
    '.rtp-price{margin:14px 0 4px;text-align:center;font-size:34px;font-weight:900;color:#fff;min-height:42px}' +
    '.rtp-price small{display:block;margin-top:2px;font-size:12px;font-weight:400;color:#9a9ab0}' +
    '.rtp-list{list-style:none;margin:14px 0;padding:0;font-size:13px;line-height:1.5}' +
    '.rtp-list li{padding:9px 10px;margin:6px 0;border-radius:8px;background:rgba(255,255,255,.05)}' +
    '.rtp-cta{width:100%;padding:14px;border:0;border-radius:12px;cursor:pointer;font:900 15px "Roboto Mono",monospace;' +
    'letter-spacing:.6px;color:#0a0a23;background:linear-gradient(135deg,#ffd700,#ff9900);touch-action:manipulation}' +
    '.rtp-cta:disabled{opacity:.6;cursor:default}' +
    '.rtp-alt{width:100%;margin-top:10px;padding:11px;border-radius:10px;cursor:pointer;background:transparent;' +
    'border:1px solid rgba(255,255,255,.2);color:#ddd;font:12px "Roboto Mono",monospace}' +
    '.rtp-status{min-height:18px;margin:10px 0 0;text-align:center;font-size:12px;color:#9ad1ff}' +
    '.rtp-status.err{color:#ff8a8a}' +
    '.rtp-fine{margin:12px 0 0;text-align:center;font-size:11px;line-height:1.55;color:#80809a}' +
    '.rtp-fine a{color:#b8b8d0}' +
    '.rtp-plans{display:flex;gap:8px;margin:14px 0 4px}' +
    '.rtp-plan{flex:1;min-width:0;padding:10px 6px;border-radius:12px;cursor:pointer;text-align:center;color:#ddd;' +
    'background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.18);font-family:"Roboto Mono",monospace;touch-action:manipulation}' +
    '.rtp-plan b{display:block;font-size:12px;letter-spacing:.4px}' +
    '.rtp-plan span{display:block;margin:4px 0 2px;font-size:22px;font-weight:900;color:#fff}' +
    '.rtp-plan small{display:block;font-size:10px;color:#9a9ab0}' +
    '.rtp-plan.on{border-color:#ffd700;background:rgba(255,215,0,.12);box-shadow:0 0 0 1px #ffd700 inset}' +
    '@media (max-width:380px){#rt-prem-box{padding:22px 14px 16px}.rtp-price{font-size:28px}.rtp-plan span{font-size:18px}}';

  var ov, box, statusEl, ctaEl, lastFeature = '', activated = false, paddleP = null, rzpP = null, pricePromise = null, busy = false;
  var provider = null; // 'razorpay' (India) | 'paddle' (rest of world)
  var plan = 'yearly'; // India can choose 'monthly' or 'yearly'; the rest of the world has the yearly plan only

  /* Which gateway to offer first. The visitor can always switch with the link in the window. */
  function guessIndia() {
    try { var c = (localStorage.getItem('rt_user_country') || '').toLowerCase(); if (c) return c === 'india'; } catch (e) {}
    try { var tz = Intl.DateTimeFormat().resolvedOptions().timeZone; if (tz === 'Asia/Kolkata' || tz === 'Asia/Calcutta') return true; } catch (e) {}
    return /-IN$/i.test(navigator.language || '');
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function ensureDom() {
    if (ov) return;
    var st = document.createElement('style');
    st.textContent = css;
    document.head.appendChild(st);
    ov = el('div'); ov.id = 'rt-prem-ov';
    box = el('div'); box.id = 'rt-prem-box';
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Rocket Typing Premium');
    var x = el('button', null, '×'); x.id = 'rt-prem-x'; x.type = 'button'; x.setAttribute('aria-label', 'Close');
    x.addEventListener('click', close);
    ov.appendChild(box);
    ov.addEventListener('mousedown', function (e) { if (e.target === ov) close(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && ov.classList.contains('open')) close(); });
    document.body.appendChild(ov);
    box._x = x;
  }
  function close() {
    if (!ov) return;
    ov.classList.remove('open');
    document.documentElement.style.overflow = '';
  }
  function setStatus(msg, isErr) {
    if (!statusEl) return;
    statusEl.textContent = msg || '';
    statusEl.className = 'rtp-status' + (isErr ? ' err' : '');
  }
  function setBusy(b, msg) {
    busy = b;
    if (ctaEl) ctaEl.disabled = b;
    if (msg !== undefined) setStatus(msg, false);
  }

  /* ---------- Paddle.js (loaded only now) ---------- */
  function loadPaddle() {
    if (paddleP) return paddleP;
    paddleP = new Promise(function (res, rej) {
      if (window.Paddle) return res(window.Paddle);
      var s = document.createElement('script');
      s.src = 'https://cdn.paddle.com/paddle/v2/paddle.js';
      s.async = true;
      s.onload = function () { res(window.Paddle); };
      s.onerror = function () { paddleP = null; rej(new Error('paddle-load')); };
      document.head.appendChild(s);
    }).then(function (P) {
      if (CFG.env === 'sandbox') P.Environment.set('sandbox');
      P.Initialize({ token: CFG.token, eventCallback: onPaddleEvent });
      return P;
    });
    return paddleP;
  }
  function loadRazorpay() {
    if (rzpP) return rzpP;
    rzpP = new Promise(function (res, rej) {
      if (window.Razorpay) return res(window.Razorpay);
      var sc = document.createElement('script');
      sc.src = 'https://checkout.razorpay.com/v1/checkout.js';
      sc.async = true;
      sc.onload = function () { res(window.Razorpay); };
      sc.onerror = function () { rzpP = null; rej(new Error('rzp-load')); };
      document.head.appendChild(sc);
    });
    return rzpP;
  }
  function onPaddleEvent(ev) {
    if (!ev || !ev.name) return;
    if (ev.name === 'checkout.completed') waitForActivation();
    if (ev.name === 'checkout.closed' && !activated) setBusy(false, '');
  }

  /* ---------- price: Paddle returns it already in the visitor's local currency ---------- */
  function cycleLabel(bc) {
    if (!bc) return '';
    var unit = { day: 'day', week: 'week', month: 'month', year: 'year' }[bc.interval] || bc.interval;
    return bc.frequency > 1 ? 'every ' + bc.frequency + ' ' + unit + 's' : 'per ' + unit;
  }
  function inr(n) { return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n); }
  function loadPrice() {
    if (pricePromise) return pricePromise;
    // Shown only if Paddle is not configured yet or its price lookup fails (the real price always comes from Paddle).
    var fallback = { text: '$' + CFG.usdYearly.toFixed(2),
                     label: 'per year', note: 'US dollars — the price in your local currency appears at checkout.' };
    if (!configured) { pricePromise = Promise.resolve(fallback); return pricePromise; }
    // Paddle.js (and its price lookup) is only loaded for non-India visitors.
    pricePromise = loadPaddle().then(function (P) {
      return P.PricePreview({ items: [{ priceId: CFG.priceId, quantity: 1 }] });
    }).then(function (r) {
      var li = r.data.details.lineItems[0];
      return { text: li.formattedTotals.total, label: cycleLabel(li.price && li.price.billingCycle),
               note: 'Price shown in your local currency (' + r.data.currencyCode + '). Taxes included.' };
    }).catch(function (err) {
      console.warn('[premium] Paddle price lookup failed — check that CFG.env matches the token (sandbox <-> test_, production <-> live_) and that CFG.priceId is a price from the SAME Paddle account.', err);
      return fallback;
    });
    return pricePromise;
  }

  /* ---------- server calls ---------- */
  function post(path, payload) {
    var u = window.auth && window.auth.currentUser;
    if (!u) return Promise.reject(new Error('signin'));
    return Promise.all([u.getIdToken(), window._rtGetAppCheckToken ? window._rtGetAppCheckToken().catch(function () { return ''; }) : Promise.resolve('')])
      .then(function (t) {
        var ctl = new AbortController();
        var timer = setTimeout(function () { ctl.abort(); }, 25000);
        return fetch(CFG.api + path, {
          method: 'POST', signal: ctl.signal, credentials: 'omit',
          headers: { 'Authorization': 'Bearer ' + t[0], 'X-Firebase-AppCheck': t[1], 'Content-Type': 'application/json' },
          body: JSON.stringify(payload || {})
        }).catch(function (err) {
          clearTimeout(timer);
          // "Failed to fetch" = the browser could not complete the request (blocked by CORS, wrong URL / region,
          // function not deployed, or offline). The real reason is shown in the browser console and Network tab.
          console.error('[premium] Could not reach ' + CFG.api + path + ' — check: 1) functions are deployed, 2) CFG.api matches the URL printed by "firebase deploy", ' +
            '3) you opened the site from https://rockettyping.com (other web addresses are blocked on purpose).', err);
          throw new Error('Could not reach the payment server. Please check your connection and try again.');
        }).then(function (r) {
          clearTimeout(timer);
          return r.json().catch(function () { return {}; }).then(function (j) {
            if (!r.ok) throw new Error(j.error || 'Request failed');
            return j;
          });
        });
      });
  }

  /* ---------- views ---------- */
  function fmtDate(ms) {
    try { return new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }); } catch (e) { return ''; }
  }
  function header(title) {
    box.textContent = '';
    box.appendChild(box._x);
    box.appendChild(el('div', 'rtp-crown', '👑'));
    box.appendChild(el('h2', 'rtp-title', title));
  }
  function perks() {
    var ul = el('ul', 'rtp-list');
    ['▶ Typing Review — replay every word with move ratings, unlimited',
     '💻 Coding practice — all 100 problems in 13 languages',
     '🎬 Every background video & photo, plus your own image or video'].forEach(function (t) { ul.appendChild(el('li', null, t)); });
    return ul;
  }
  function fine() {
    var p = el('p', 'rtp-fine');
    p.appendChild(document.createTextNode(provider === 'razorpay'
      ? 'Subscription renews automatically every ' + (plan === 'monthly' ? 'month' : 'year') + '. Cancel anytime. Secure payment by Razorpay — UPI, cards, netbanking and wallets. '
      : 'Yearly subscription, renews automatically. Cancel anytime. Secure payment by Paddle — cards, PayPal, Apple Pay, Google Pay and local methods. '));
    var a = el('a', null, 'Terms'); a.href = '/terms'; a.target = '_blank'; a.rel = 'noopener';
    var b = el('a', null, 'Privacy'); b.href = '/privacy'; b.target = '_blank'; b.rel = 'noopener';
    p.appendChild(a); p.appendChild(document.createTextNode(' · ')); p.appendChild(b);
    return p;
  }

  function renderOffer() {
    if (!provider) provider = guessIndia() ? 'razorpay' : 'paddle';
    var isIN = provider === 'razorpay';
    if (!isIN) plan = 'yearly';
    header('Go Premium');
    if (FEATURE_HINT[lastFeature]) box.appendChild(el('p', 'rtp-hint', FEATURE_HINT[lastFeature]));
    var price = el('div', 'rtp-price');
    var amt = el('span', null, isIN ? inr(CFG.inr[plan]) : '…');
    var small = el('small', null, isIN ? (plan === 'monthly' ? 'per month' : 'per year') + ' · UPI, cards, netbanking & wallets' : '');
    price.appendChild(amt);
    price.appendChild(small);

    if (isIN) {
      // Monthly / Yearly choice (India only)
      var tabs = el('div', 'rtp-plans'); tabs.setAttribute('role', 'radiogroup'); tabs.setAttribute('aria-label', 'Choose a plan');
      [['monthly', 'Monthly', 'per month'], ['yearly', 'Yearly', 'per year · save ' + Math.round((1 - CFG.inr.yearly / (CFG.inr.monthly * 12)) * 100) + '%']].forEach(function (pl) {
        var b = el('button', 'rtp-plan' + (plan === pl[0] ? ' on' : '')); b.type = 'button';
        b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', plan === pl[0] ? 'true' : 'false');
        b.appendChild(el('b', null, pl[1]));
        b.appendChild(el('span', null, inr(CFG.inr[pl[0]])));
        b.appendChild(el('small', null, pl[2]));
        b.addEventListener('click', function () { if (busy) return; plan = pl[0]; renderOffer(); });
        tabs.appendChild(b);
      });
      box.appendChild(tabs);
    } else {
      box.appendChild(price);
    }
    box.appendChild(perks());
    var verb = (window.auth && window.auth.currentUser) ? '👑 UPGRADE NOW' : '👑 LOG IN TO UPGRADE';
    ctaEl = el('button', 'rtp-cta', verb);
    ctaEl.type = 'button';
    ctaEl.addEventListener('click', startCheckout);
    // Warm the payment script while the visitor is deciding (still nothing is downloaded until they interact).
    ['pointerenter', 'focus', 'touchstart'].forEach(function (ev) {
      ctaEl.addEventListener(ev, function () { (isIN ? loadRazorpay() : (configured ? loadPaddle() : Promise.resolve())).catch(function () {}); }, { once: true, passive: true });
    });
    box.appendChild(ctaEl);
    var sw = el('button', 'rtp-alt', isIN ? 'Paying from outside India? Pay in your own currency' : 'In India? Pay in ₹ with UPI / cards');
    sw.type = 'button';
    sw.addEventListener('click', function () { provider = isIN ? 'paddle' : 'razorpay'; plan = 'yearly'; renderOffer(); });
    box.appendChild(sw);
    statusEl = el('p', 'rtp-status'); statusEl.setAttribute('aria-live', 'polite');
    box.appendChild(statusEl);
    box.appendChild(fine());
    if (!isIN) {
      loadPrice().then(function (p) {
        if (provider !== 'paddle') return;
        amt.textContent = p.text;
        small.textContent = (p.label ? p.label + ' · ' : '') + p.note;
      });
      if (!configured) setStatus('Payments are being set up — please check back soon.', false);
    }
  }

  function renderActive() {
    var info = (window.rtPremium && window.rtPremium.info) || {};
    var endsOn = info.periodEnd || (window.rtPremium && window.rtPremium.until) || 0;
    var ending = !!info.cancelAt || info.status === 'cancelled' || info.status === 'canceled';
    header("You're Premium!");
    box.appendChild(perks());
    var endDate = fmtDate(info.cancelAt || endsOn);
    var msg = ending ? 'Subscription cancelled — you will not be charged again. Premium stays active until ' + endDate + '.'
                     : (info.subscriptionId ? 'Renews on ' + fmtDate(endsOn) + '.' : 'Active until ' + fmtDate(endsOn) + '.');
    box.appendChild(el('p', 'rtp-hint', msg));
    statusEl = el('p', 'rtp-status'); statusEl.setAttribute('aria-live', 'polite');
    if (info.provider === 'razorpay' && !ending) {
      var c = el('button', 'rtp-alt', 'Cancel subscription'); c.type = 'button';
      var armed = false;
      c.addEventListener('click', function () {
        if (!armed) { armed = true; c.textContent = 'Tap again to confirm: no more charges, Premium stays until ' + fmtDate(endsOn); return; }
        c.disabled = true; setStatus('Cancelling…', false);
        post('/cancelSubscription').then(function (j) {
          var cur = window.rtPremium;
          window.rtSetPremium(cur.until, Object.assign({}, cur.info || {}, { cancelAt: j.cancelAt, status: 'cancelled' }));
          renderActive();
        }).catch(function (e) { c.disabled = false; armed = false; c.textContent = 'Cancel subscription'; setStatus(e.message || 'Could not cancel. Please try again.', true); });
      });
      box.appendChild(c);
    } else if (info.provider !== 'razorpay' && info.customerId) {
      var m = el('button', 'rtp-alt', 'Manage or cancel subscription');
      m.type = 'button';
      m.addEventListener('click', function () {
        m.disabled = true; setStatus('Opening billing page…', false);
        post('/createPortal').then(function (j) { window.location.href = j.url; })
          .catch(function (e) { m.disabled = false; setStatus(e.message || 'Could not open billing page.', true); });
      });
      box.appendChild(m);
    }
    var done = el('button', 'rtp-alt', 'Close'); done.type = 'button'; done.addEventListener('click', close);
    box.appendChild(done);
    box.appendChild(statusEl);
  }

  function renderSuccess() {
    header('Welcome to Premium!');
    box.appendChild(el('p', 'rtp-hint', 'Payment received. Hard mode, Code typing and all backgrounds are unlocked.'));
    var b = el('button', 'rtp-cta', 'START TYPING'); b.type = 'button'; b.addEventListener('click', close);
    box.appendChild(b);
  }

  /* ---------- purchase flow ---------- */
  function startCheckout() {
    if (busy) return;
    var user = window.auth && window.auth.currentUser;
    if (!user) {
      try { sessionStorage.setItem('rt_resume_upg', '1'); } catch (e) {}
      close();
      if (window.openAuthModal) window.openAuthModal('signup');
      return;
    }
    var gw = provider;
    if (gw === 'paddle' && !configured) return;
    setBusy(true, 'Preparing secure checkout…');
    post('/createCheckout', { provider: gw, plan: gw === 'razorpay' ? plan : 'yearly' }).then(function (j) {
      if (j.alreadyPremium) { return refreshFromServer().then(function () { setBusy(false); open(); }); }
      if (gw === 'razorpay') {
        return loadRazorpay().then(function (Razorpay) {
          var rzp = new Razorpay({
            key: j.keyId,
            subscription_id: j.subscriptionId,
            name: 'Rocket Typing',
            description: 'Premium — ' + (plan === 'monthly' ? 'monthly' : 'yearly') + ' subscription',
            prefill: { email: user.email || '' },
            theme: { color: '#e2b714' },
            // Success is confirmed by the SERVER (signed webhook); this callback only starts the "activating…" wait.
            handler: function () { waitForActivation(); },
            modal: { ondismiss: function () { if (!activated) setBusy(false, ''); } }
          });
          rzp.on('payment.failed', function (r) {
            var d = r && r.error && r.error.description;
            setBusy(false, ''); setStatus(d ? 'Payment failed: ' + d : 'Payment failed. Please try again.', true);
          });
          setBusy(true, 'Complete the payment in the secure window…');
          rzp.open();
        });
      }
      return loadPaddle().then(function (P) {
        setBusy(true, 'Complete the payment in the secure window…');
        P.Checkout.open({ transactionId: j.transactionId, settings: { displayMode: 'overlay', theme: 'dark', variant: 'one-page' } });
      });
    }).catch(function (e) {
      setBusy(false, '');
      var known = e && e.message && e.message !== 'paddle-load' && e.message !== 'rzp-load';
      setStatus(known ? e.message : 'Could not start checkout. Please check your connection and try again.', true);
    });
  }

  function refreshFromServer() {
    var u = window.auth && window.auth.currentUser;
    if (!u || !window.getDoc) return Promise.resolve(false);
    return window.getDoc(window.doc(window.db, 'premium', u.uid)).then(function (s) {
      var d = s.exists() ? s.data() : null;
      window.rtSetPremium(d ? Number(d.until) || 0 : 0, d);
      return window.rtPremiumOK();
    }).catch(function () { return false; });
  }

  // The webhook usually lands within seconds of payment; poll for up to ~90 s.
  function waitForActivation() {
    activated = false;
    setBusy(true, 'Payment received — activating Premium…');
    var tries = 0;
    (function poll() {
      refreshFromServer().then(function (ok) {
        if (ok) {
          activated = true;
          try { window.Paddle && window.Paddle.Checkout.close(); } catch (e) {}
          ensureDom(); ov.classList.add('open'); renderSuccess();
          return;
        }
        if (++tries > 36) {
          try { window.Paddle && window.Paddle.Checkout.close(); } catch (e) {}
          setBusy(false, 'Payment received. Activation is taking longer than usual — it will appear automatically; refresh in a minute.');
          return;
        }
        setTimeout(poll, 2500);
      });
    })();
  }

  function open(feature) {
    if (feature !== undefined) { lastFeature = feature || ''; provider = null; }
    ensureDom();
    ov.classList.add('open');
    document.documentElement.style.overflow = 'hidden';
    if (window.rtPremiumOK && window.rtPremiumOK()) renderActive(); else renderOffer();
    try { box._x.focus(); } catch (e) {}
  }

  window._rtPremUI = { open: open, close: close };
})();
