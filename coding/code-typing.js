/**
 * Rocket Typing – Coding Practice
 * coding/code-typing.js — typing-only runtime for every problem page.
 *
 * Nothing is compiled or executed anywhere (no backend, no sandbox, no Monaco).
 * The visitor picks a language + method, reads the optional line-by-line walkthrough,
 * then types the reference code. When the last character is typed the result screen
 * shows WPM, raw, accuracy, consistency and the rocket graph (same look and same
 * formulas as the main typing test).
 *
 * Premium: problem #1 is free; all others need an upgraded account (see Premium in
 * coding-core.js). Solutions are only downloaded AFTER the gate says "unlocked".
 *
 * Security notes: every piece of text that comes from JSON/localStorage is inserted with
 * textContent (never innerHTML); the page data is a <script type="application/json">;
 * paste/drop into the typing box is blocked; file names are validated (isSafeFile).
 */
"use strict";
(function () {
  const $ = (id) => document.getElementById(id);
  const LANGS = [
    ["python", "Python"], ["javascript", "JavaScript"], ["java", "Java"], ["cpp", "C++"], ["c", "C"],
    ["typescript", "TypeScript"], ["go", "Go"], ["rust", "Rust"], ["kotlin", "Kotlin"], ["swift", "Swift"],
    ["php", "PHP"], ["csharp", "C#"], ["ruby", "Ruby"]
  ];
  const LANG_NAME = Object.fromEntries(LANGS);
  const MAX_CODE = 6000;

  /* ───────── page data ───────── */
  let P;
  try { P = JSON.parse($("rp-data").textContent); } catch (e) { return; }
  P.id = parseInt(P.id, 10);
  const metaForState = { t: P.title, d: P.difficulty, f: isSafeFile(P.file) ? P.file : "" };

  /* ───────── state ───────── */
  let solutions = null;        // { lang: [ {name, code, explain[]} ] }
  let lang = "python", mi = 0, cur = null;
  let target = "", pos = 0, chars = [];
  let started = false, finished = false, t0 = 0;
  let allTs = [], okTs = [], errTs = [];
  let timerId = null, blinkId = null;
  let unlockedFlag = false;

  /* ───────── tiny helpers ───────── */
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function show(id, on) { const e = $(id); if (e) e.hidden = !on; }
  function fmtTime(ms) {
    const s = Math.floor(ms / 1000);
    return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
  }
  function cleanSolutions(raw) {
    const out = {};
    if (!raw || typeof raw !== "object") return out;
    LANGS.forEach(([k]) => {
      const arr = raw[k];
      if (!Array.isArray(arr)) return;
      const list = [];
      arr.slice(0, 60).forEach((m) => {
        if (!m || typeof m.code !== "string" || !m.code || m.code.length > MAX_CODE) return;
        list.push({
          name: String(m.name || "Solution").slice(0, 80),
          code: m.code.replace(/\r/g, "").replace(/\t/g, "    ").replace(/\n+$/, ""),
          explain: Array.isArray(m.explain) ? m.explain.slice(0, 400).map((x) => String(x || "").slice(0, 400)) : []
        });
      });
      if (list.length) out[k] = list;
    });
    return out;
  }

  /* ───────── fonts (non-blocking) ───────── */
  const fc = $("font-css");
  if (fc) fc.media = "all";

  /* ───────── sidebar tabs / bookmark / notes ───────── */
  function initSidebar() {
    document.querySelectorAll(".sidebar-tab").forEach((b) => {
      b.addEventListener("click", () => {
        document.querySelectorAll(".sidebar-tab").forEach((x) => { x.classList.remove("active"); x.setAttribute("aria-selected", "false"); });
        b.classList.add("active"); b.setAttribute("aria-selected", "true");
        ["desc", "notes", "hint"].forEach((n) => { const p = $("sidebar-" + n); if (p) p.hidden = n !== b.dataset.tab; });
      });
    });
    const bm = $("bm-btn");
    if (bm) {
      const paint = () => { bm.textContent = AppState.getBookmark(P.id) ? "🔖 Bookmarked" : "🔖 Bookmark"; };
      paint();
      bm.addEventListener("click", () => { AppState.toggleBookmark(P.id); AppState.setMeta(P.id, metaForState); paint(); });
    }
    const na = $("notes-area");
    if (na) {
      na.value = AppState.getNote(P.id);
      let nt = null;
      na.addEventListener("input", () => { clearTimeout(nt); nt = setTimeout(() => AppState.setNote(P.id, na.value.slice(0, 5000)), 400); });
    }
  }

  /* ───────── gate ───────── */
  function setGate(state) {            // 'checking' | 'locked' | 'open'
    show("gate-checking", state === "checking");
    show("gate-locked", state === "locked");
    show("practice", state === "open");
    const tb = $("toolbar");
    if (tb) tb.hidden = state !== "open";
  }

  async function verifyPremiumFromServer() {
    const cfg = {
      apiKey: "AIzaSyDFlSFyLG8RtOshIRI3XJ-d2Ws4R6bCqjE",
      authDomain: "typing-usernames.firebaseapp.com",
      projectId: "typing-usernames",
      storageBucket: "typing-usernames.firebasestorage.app",
      messagingSenderId: "978036744790",
      appId: "1:978036744790:web:1c66d79a27f19a7493d1f7"
    };
    const V = "10.12.2", B = "https://www.gstatic.com/firebasejs/" + V + "/";
    const [appM, checkM, fsM, authM] = await Promise.all([
      import(B + "firebase-app.js"), import(B + "firebase-app-check.js"),
      import(B + "firebase-firestore.js"), import(B + "firebase-auth.js")
    ]);
    const app = appM.getApps().length ? appM.getApp() : appM.initializeApp(cfg);
    try {
      checkM.initializeAppCheck(app, {
        provider: new checkM.ReCaptchaEnterpriseProvider("6Lc-VFQtAAAAAKXHBKgK-v4XgeBU8HcZQMvZr9y6"),
        isTokenAutoRefreshEnabled: true
      });
    } catch (e) { /* already initialised */ }
    const auth = authM.getAuth(app);
    const user = await new Promise((res) => { const un = authM.onAuthStateChanged(auth, (u) => { un(); res(u); }); });
    if (!user) return 0;
    const snap = await fsM.getDoc(fsM.doc(fsM.getFirestore(app), "premium", user.uid));
    return snap.exists() ? Number(snap.data().until) || 0 : 0;
  }

  async function runGate() {
    if (Premium.isFree(P.id)) { openPractice(); return; }
    // Anyone who looks like a subscriber is verified against the server before unlocking.
    // Everyone else sees the lock straight away and never downloads Firebase.
    let maybe = Premium.hint();
    try { maybe = maybe || !!localStorage.getItem("rt_registered_name"); } catch (e) {}
    if (!maybe) { setGate("locked"); return; }
    setGate("checking");
    try {
      const until = await Promise.race([
        verifyPremiumFromServer(),
        new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 12000))
      ]);
      Premium.store(until);
      if (until > Date.now()) openPractice(); else setGate("locked");
    } catch (e) {
      setGate("locked");
      const n = $("gate-note");
      if (n) n.textContent = "We couldn't verify your subscription just now. Check your connection and reload — or log in on the main page first.";
    }
  }

  /* ───────── solutions ───────── */
  async function loadSolutions() {
    if (solutions) return solutions;
    if (!/^sol\/[0-9]{3}\.json(\?v=[A-Za-z0-9._-]{1,20})?$/.test(P.sol || "")) throw new Error("bad sol path");
    const res = await fetch(P.sol, { credentials: "same-origin" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    solutions = cleanSolutions((await res.json()).solutions);
    return solutions;
  }

  async function openPractice() {
    unlockedFlag = true;
    setGate("open");
    try {
      await loadSolutions();
    } catch (e) {
      const p = $("preview-body");
      p.textContent = "Couldn't load the code for this problem. Check your connection and reload the page.";
      return;
    }
    let saved = "python";
    try { saved = localStorage.getItem("rkt_lang") || "python"; } catch (e) {}
    const sel = $("lang-select");
    sel.textContent = "";
    LANGS.forEach(([k, n]) => {
      if (!solutions[k]) return;
      const o = el("option", "", n); o.value = k; sel.appendChild(o);
    });
    lang = solutions[saved] ? saved : (solutions.python ? "python" : sel.options[0].value);
    sel.value = lang;
    fillMethods();
    showPreview();
  }

  function fillMethods() {
    const list = solutions[lang] || [];
    const ms = $("method-select");
    ms.textContent = "";
    list.forEach((m, i) => {
      const o = el("option", "", (list.length > 1 ? (i + 1) + ". " : "") + m.name);
      o.value = String(i); ms.appendChild(o);
    });
    ms.hidden = list.length < 2;
    mi = 0; ms.value = "0";
  }

  /* ───────── walkthrough preview ───────── */
  function showPreview() {
    stopTimer(); started = false; finished = false;
    cur = (solutions[lang] || [])[mi];
    if (!cur) return;
    show("typing-wrap", false); show("preview-wrap", true);
    resetStartBtn();
    $("wpm-live").textContent = "0 WPM";
    $("timer").textContent = "00:00";
    const body = $("preview-body");
    body.textContent = "";
    const lines = cur.code.split("\n");
    const ex = cur.explain || [];
    const aligned = ex.length === lines.length && ex.some((x) => x.trim());
    lines.forEach((ln, i) => {
      const row = el("div", "pv-row");
      row.style.setProperty("--d", Math.min(i, 30) * 40 + "ms");
      row.appendChild(el("code", "pv-code", ln.length ? ln : " "));
      if (aligned && ex[i] && ex[i].trim()) row.appendChild(el("span", "pv-ex", ex[i]));
      body.appendChild(row);
    });
    if (!aligned && ex.some((x) => x.trim())) {
      const ol = el("ol", "pv-notes");
      ex.filter((x) => x.trim()).forEach((x) => ol.appendChild(el("li", "", x)));
      body.appendChild(el("div", "pv-notes-title", "How it works"));
      body.appendChild(ol);
    }
    $("meta-line").textContent = LANG_NAME[lang] + " · " + cur.name + " · " + lines.length + (lines.length === 1 ? " line" : " lines");
  }

  /* ───────── typing ───────── */
  function startTyping() {
    if (!cur) return;
    show("preview-wrap", false); show("typing-wrap", true);
    target = cur.code; pos = 0; started = false; finished = false;
    allTs = []; okTs = []; errTs = [];
    const box = $("tp-text");
    box.textContent = "";
    chars = [];
    const frag = document.createDocumentFragment();
    for (let i = 0; i < target.length; i++) {
      const c = target[i];
      const s = el("span", c === "\n" ? "ch nl" : "ch");
      s.textContent = c;
      frag.appendChild(s); chars.push(s);
    }
    box.appendChild(frag);
    skipAuto();
    paint();
    box.scrollTop = 0;
    lastTop = -1;
    // make sure the typing area is fully on screen (above the sticky ad / on-screen keyboard) before typing starts
    try { const r = $("tp-box").getBoundingClientRect(); if (r.top < 60 || r.bottom > innerHeight - 110) $("tp-box").scrollIntoView({ block: "center" }); } catch (e) {}
    focusInput();
  }

  function focusInput() { const i = $("tp-input"); if (i) { try { i.focus({ preventScroll: true }); } catch (e) { i.focus(); } } }

  // Indentation and runs of newlines are never typed by hand.
  function skipAuto() {
    let moved = true;
    while (moved) {
      moved = false;
      while (pos < target.length && target[pos] === "\n") { mark(pos, true); pos++; moved = true; }
      const bol = pos === 0 || target[pos - 1] === "\n";
      if (bol) while (pos < target.length && target[pos] === " ") { mark(pos, true); pos++; moved = true; }
    }
  }
  function mark(i, ok) { chars[i].className = (chars[i].className.indexOf("nl") > -1 ? "ch nl " : "ch ") + (ok ? "ok" : "bad"); }

  let lastTop = -1;
  function paint() {
    const prev = document.querySelector("#tp-text .cur");
    if (prev) prev.classList.remove("cur");
    if (pos < chars.length) {
      chars[pos].classList.add("cur");
      const box = $("tp-text"), c = chars[pos];
      const top = c.offsetTop, bot = top + c.offsetHeight;
      // 1) the code box scrolls by itself so the cursor line always stays inside it (keeps ~2 lines of look-ahead)
      const la = c.offsetHeight * 2;
      if (top < box.scrollTop + 24) box.scrollTop = Math.max(0, top - 24);
      else if (bot > box.scrollTop + box.clientHeight - la) box.scrollTop = bot - box.clientHeight + la;
      // 2) when the cursor moves to a new line, also keep it above the sticky ad / on-screen keyboard on the page itself
      if (top !== lastTop) {
        lastTop = top;
        const r = c.getBoundingClientRect(), vh = (window.visualViewport ? window.visualViewport.height : innerHeight);
        const floor = vh - 120;
        if (r.bottom > floor) window.scrollBy(0, r.bottom - floor + 40);
        else if (r.top < 70) window.scrollBy(0, r.top - 90);
      }
    }
    const pct = target.length ? Math.round(pos / target.length * 100) : 0;
    $("tp-bar").style.width = pct + "%";
  }

  function type(ch) {
    if (finished || pos >= target.length) return;
    const now = Date.now();
    if (!started) { started = true; t0 = now; startTimer(); }
    const want = target[pos];
    if (allTs.length < 50000) allTs.push(now);
    if (ch === want) {
      okTs.push(now);
      mark(pos, true); pos++;
      skipAuto(); paint();
      if (pos >= target.length) finish();
    } else {
      errTs.push(now);
      const s = chars[pos];
      s.classList.remove("shake"); void s.offsetWidth; s.classList.add("shake");
    }
  }

  function onKeyDown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Escape") { e.preventDefault(); restart(); return; }
    if (e.key === "Backspace" || e.key === "Tab") { e.preventDefault(); return; }
    if (e.key === "Enter") { e.preventDefault(); type("\n"); return; }
    if (e.key === " " && target[pos] === "\n") { e.preventDefault(); type("\n"); return; }
    if (e.key.length === 1) { e.preventDefault(); type(e.key); }
    // anything else (mobile keyboards report "Unidentified") is handled by onInput
  }
  function onInput(e) {
    const i = e.target, v = i.value;
    i.value = "";
    if (!v) return;
    for (const ch of v.slice(0, 8)) type(ch === "\r" ? "\n" : ch);
  }

  function startTimer() {
    stopTimer();
    timerId = setInterval(() => {
      const ms = Date.now() - t0;
      $("timer").textContent = fmtTime(ms);
      const w = Math.round(okTs.length / 5 / Math.max(ms / 60000, 0.0083));
      $("wpm-live").textContent = (ms < 1500 ? 0 : w) + " WPM";
    }, 250);
  }
  function stopTimer() { if (timerId) { clearInterval(timerId); timerId = null; } }

  function restart() { closeResult(); if (cur) { showPreview(); } }

  /* ───────── finish + stats (same formulas as the main typing test) ───────── */
  function finish() {
    finished = true; stopTimer();
    const end = Date.now();
    const elapsedMs = Math.max(end - t0, 1);
    const min = elapsedMs / 60000;
    const wpm = Math.round(okTs.length / 5 / min);
    const raw = Math.round(allTs.length / 5 / min);
    const errors = errTs.length;
    const acc = okTs.length + errors > 0 ? Math.round(okTs.length / (okTs.length + errors) * 100) : 100;

    let cons = 100;
    if (allTs.length > 5) {
      const nb = Math.ceil(elapsedMs / 1000) || 1, b = new Array(nb).fill(0);
      allTs.forEach((t) => { const k = Math.floor((t - t0) / 1000); if (k >= 0 && k < nb) b[k]++; });
      let r = b.map((c) => (c * 60) / 5).filter((w) => w > 0);
      if (r.length > 4) r = r.slice(1, -1);
      if (r.length) {
        const mean = r.reduce((a, c) => a + c, 0) / r.length;
        const sd = Math.sqrt(r.reduce((a, c) => a + (c - mean) * (c - mean), 0) / r.length);
        cons = Math.max(1, Math.round(100 - (mean > 0 ? sd / mean * 100 : 0)));
      }
    }

    // per-second chart data
    const secs = Math.min(3600, Math.max(1, Math.ceil(elapsedMs / 1000)));
    const wA = [], rA = [], bA = [], bb = new Array(secs).fill(0);
    allTs.forEach((t) => { const k = Math.min(Math.floor((t - t0) / 1000), secs - 1); if (k >= 0) bb[k]++; });
    let cp = 0, rp = 0;
    for (let s = 1; s <= secs; s++) {
      const at = Math.min(t0 + s * 1000, end);
      while (cp < okTs.length && okTs[cp] <= at) cp++;
      while (rp < allTs.length && allTs[rp] <= at) rp++;
      const m = (at - t0) / 60000;
      wA.push(m > 0 ? Math.round(cp / 5 / m) : 0);
      rA.push(m > 0 ? Math.round(rp / 5 / m) : 0);
      const ws = t0 + (s - 1) * 1000, we = Math.min(t0 + s * 1000, end), d = we - ws;
      bA.push(d >= 900 ? Math.round(bb[s - 1] / 5 * (60000 / d)) : (bA.length ? bA[bA.length - 1] : 0));
    }

    try {
      AppState.setStatus(P.id, "solved", metaForState);
      AppState.addSubmission({ qid: P.id, title: P.title, file: metaForState.f, lang: LANG_NAME[lang], method: cur.name,
        accepted: true, wpm: wpm, accuracy: acc, consistency: cons, time: Math.round(elapsedMs / 1000), at: Date.now() });
      AppState.updateAvgStats(wpm, acc, cons);
      AppState.bumpStreak();
      localStorage.setItem("rkt_lang", lang);
    } catch (e) {}

    setTimeout(() => showResult({ wpm, raw, acc, cons, errors, elapsedMs, wA, rA, bA }), 350);
  }

  /* ───────── result modal ───────── */
  let chartData = null, chartRaf = 0;
  function tipFor(wpm, acc, cons) {
    if (wpm >= 120) return "You're a typing GOD! 🌌 No one can catch you!";
    if (wpm >= 90) return "Elite pilot! You're dominating the leaderboard.";
    if (acc >= 97) return "Near-perfect accuracy — precision like a laser!";
    if (cons >= 92) return "Incredible rhythm! Your fingers are on fire.";
    if (wpm >= 60) return "Great momentum! You're on track for supersonic speeds.";
    return "Solid run! Keep launching every day.";
  }
  function setStat(id, label, val, suffix) {
    const box = $(id); box.textContent = "";
    box.appendChild(el("span", "stat-label", label));
    const v = el("span", "stat-value", "0"); box.appendChild(v);
    const to = val, t1 = performance.now();
    (function tick(now) {
      const k = Math.min((now - t1) / 900, 1);
      v.textContent = Math.round(to * (1 - Math.pow(1 - k, 3))) + (suffix || "");
      if (k < 1) requestAnimationFrame(tick);
    })(t1);
  }
  function showResult(r) {
    chartData = r;
    const res = $("result"), ov = $("result-overlay");
    setStat("r-wpm", "YOUR SPEED", r.wpm);
    setStat("r-raw", "RAW", r.raw);
    setStat("r-acc", "ACCURACY", r.acc, "%");
    setStat("r-cons", "CONSISTENCY", r.cons, "%");
    $("tip-text").textContent = tipFor(r.wpm, r.acc, r.cons);
    $("r-type").textContent = "code · " + LANG_NAME[lang].toLowerCase();
    $("r-sub").textContent = cur.name;
    $("r-time").textContent = fmtTime(r.elapsedMs);
    $("r-errors").textContent = String(r.errors);
    ov.hidden = false; res.scrollTop = 0;
    document.documentElement.classList.add("modal-open");
    requestAnimationFrame(() => { ov.classList.add("visible"); drawChart(); $("r-retry").focus(); });
  }
  function closeResult() {
    const ov = $("result-overlay");
    if (!ov || ov.hidden) return;
    ov.classList.remove("visible"); ov.hidden = true;
    document.documentElement.classList.remove("modal-open");
    cancelAnimationFrame(chartRaf);
  }

  function drawChart() {
    const d = chartData, canvas = $("rocket-chart");
    if (!d || !canvas) return;
    cancelAnimationFrame(chartRaf);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = canvas.clientWidth || 560, H = canvas.clientHeight || 240;
    canvas.width = W * dpr; canvas.height = H * dpr;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const PAD = { top: 20, right: 22, bottom: 28, left: 40 };
    const cW = W - PAD.left - PAD.right, cH = H - PAD.top - PAD.bottom;
    const wA = d.wA, rA = d.rA, bA = d.bA, n = wA.length;
    if (!n) return;
    const maxV = Math.max.apply(null, wA.concat(rA, bA, [20])) * 1.18;
    const floorY = PAD.top + cH;
    const gx = (i) => PAD.left + (n === 1 ? cW / 2 : i / (n - 1) * cW);
    const gy = (v) => PAD.top + cH - Math.max(0, Math.min(v, maxV)) / maxV * cH;
    const yAt = (arr, p) => {
      if (arr.length === 1) return gy(arr[0]);
      const rr = p * (arr.length - 1), i0 = Math.min(Math.floor(rr), arr.length - 1), i1 = Math.min(i0 + 1, arr.length - 1);
      return gy(arr[i0] + (arr[i1] - arr[i0]) * (rr - i0));
    };
    const errs = errTs.slice().sort((a, b) => a - b);
    const el_ = Math.max(d.elapsedMs, 1);
    const errX = errs.map((t) => PAD.left + Math.max(0, Math.min(1, (t - t0) / el_)) * cW);
    const ROCK = [["#ffd700", wA], ["#00e6cc", rA], ["#ff9900", bA]];
    const live = [], rest = []; let ne = 0;

    function drop(x, y) {
      ctx.beginPath(); ctx.arc(x, y, 4.2, 0, 6.2832); ctx.fill();
      ctx.beginPath(); ctx.moveTo(x - 3, y - 2); ctx.quadraticCurveTo(x, y - 10, x + 3, y - 2); ctx.fill();
    }
    function grid() {
      ctx.fillStyle = "rgba(0,0,0,0.28)"; ctx.fillRect(PAD.left, PAD.top, cW, cH);
      ctx.font = "9px 'Roboto Mono',monospace"; ctx.textAlign = "right";
      for (let g = 0; g <= 4; g++) {
        const y = PAD.top + g / 4 * cH;
        ctx.strokeStyle = "rgba(255,255,255,0.06)"; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(PAD.left, y); ctx.lineTo(PAD.left + cW, y); ctx.stroke();
        ctx.fillStyle = "rgba(255,255,255,0.42)"; ctx.fillText(Math.round(maxV * (1 - g / 4)), PAD.left - 4, y + 3);
      }
      const step = n <= 12 ? 1 : n <= 35 ? 5 : n <= 120 ? 10 : 30;
      ctx.textAlign = "center"; ctx.fillStyle = "rgba(255,255,255,0.38)";
      for (let s = 0; s < n; s += step) ctx.fillText(s + 1, gx(s), H - 8);
      ctx.strokeStyle = "rgba(255,255,255,0.15)"; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(PAD.left, PAD.top); ctx.lineTo(PAD.left, floorY); ctx.lineTo(PAD.left + cW, floorY); ctx.stroke();
    }
    function trail(arr, color, upTo) {
      ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 2.4; ctx.globalAlpha = 0.65; ctx.lineJoin = "round";
      ctx.beginPath(); ctx.moveTo(gx(0), gy(arr[0]));
      for (let i = 1; i <= upTo; i++) ctx.lineTo(gx(i), gy(arr[i]));
      ctx.stroke(); ctx.restore();
    }
    function rocket(x, y) { ctx.save(); ctx.font = "14px serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("🚀", x + 1, y); ctx.restore(); }
    function finalFrame() {
      live.forEach((p) => rest.push({ x: p.x, y: floorY - 5 })); live.length = 0;
      ctx.clearRect(0, 0, W, H); grid();
      ROCK.forEach((r) => trail(r[1], r[0], n - 1));
      ctx.save(); ctx.fillStyle = "#ff2244"; ctx.shadowBlur = 10; ctx.shadowColor = "#f00";
      rest.forEach((p) => drop(p.x, p.y)); ctx.restore();
      ROCK.forEach((r) => rocket(PAD.left + cW, gy(r[1][n - 1])));
    }
    const reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) { errX.forEach((x) => rest.push({ x, y: floorY - 5 })); finalFrame(); }
    else {
      const DUR = 1500; let st = null;
      (function frame(ts) {
        if (!st) st = ts;
        const p = Math.min((ts - st) / DUR, 1), si = Math.floor(p * (n - 1));
        ctx.clearRect(0, 0, W, H); grid();
        ROCK.forEach((r) => trail(r[1], r[0], si));
        while (ne < errs.length && (errs[ne] - t0) / el_ <= p) { live.push({ x: errX[ne], y: yAt(wA, (errs[ne] - t0) / el_), vy: 1.2 }); ne++; }
        for (let i = live.length - 1; i >= 0; i--) {
          const q = live[i]; q.y += q.vy; q.vy += 0.28;
          if (q.y >= floorY - 5) { rest.push({ x: q.x, y: floorY - 5 }); live.splice(i, 1); }
        }
        ctx.save(); ctx.fillStyle = "#ff2244"; rest.forEach((q) => drop(q.x, q.y));
        ctx.fillStyle = "#ff4466"; live.forEach((q) => drop(q.x, q.y)); ctx.restore();
        ROCK.forEach((r) => rocket(PAD.left + p * cW, yAt(r[1], p)));
        if (p < 1) chartRaf = requestAnimationFrame(frame); else finalFrame();
      })(performance.now());
    }

    // hover / touch tooltip
    const tip = $("chart-tooltip"), panel = canvas.parentElement;
    function hide() { tip.hidden = true; finalFrame(); }
    function move(cx, cy) {
      const rc = canvas.getBoundingClientRect(), mx = cx - rc.left;
      if (mx < PAD.left || mx > PAD.left + cW) { hide(); return; }
      cancelAnimationFrame(chartRaf);
      const idx = Math.max(0, Math.min(n - 1, Math.round((mx - PAD.left) / cW * (n - 1))));
      const a = t0 + idx * 1000, b = a + 1000;
      $("ctt-sec").textContent = (idx + 1) + "s";
      $("ctt-errors").textContent = errTs.filter((t) => t >= a && t < b).length;
      $("ctt-wpm").textContent = wA[idx]; $("ctt-raw").textContent = rA[idx]; $("ctt-burst").textContent = bA[idx];
      tip.hidden = false;
      const pr = panel.getBoundingClientRect();
      let tx = gx(idx) + rc.left - pr.left + 14;
      if (tx + tip.offsetWidth > pr.width - 4) tx = gx(idx) + rc.left - pr.left - tip.offsetWidth - 14;
      tip.style.left = Math.max(0, tx) + "px";
      tip.style.top = Math.max(0, Math.min(cy - pr.top - 20, pr.height - tip.offsetHeight)) + "px";
      finalFrame();
      ctx.save(); ctx.strokeStyle = "rgba(255,255,255,0.18)"; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(gx(idx), PAD.top); ctx.lineTo(gx(idx), floorY); ctx.stroke(); ctx.setLineDash([]);
      ROCK.forEach((r) => { ctx.beginPath(); ctx.arc(gx(idx), gy(r[1][idx]), 4.5, 0, 6.2832); ctx.fillStyle = r[0]; ctx.fill(); });
      ctx.restore();
    }
    canvas.onmousemove = (e) => move(e.clientX, e.clientY);
    canvas.onmouseleave = hide;
    canvas.ontouchmove = (e) => { e.preventDefault(); move(e.touches[0].clientX, e.touches[0].clientY); };
    canvas.ontouchend = hide;
  }

  /* ───────── round Start button: floats in the middle of the walkthrough, drag it anywhere ───────── */
  function resetStartBtn() {
    const b = $("start-btn"); if (!b) return;
    b.style.left = ""; b.style.top = ""; b.style.right = ""; b.style.bottom = ""; b.style.transform = "";
  }
  function initStartBtn() {
    const b = $("start-btn"), wrap = $("preview-wrap");
    b.textContent = "start"; b.setAttribute("aria-label", "Start typing"); b.title = "Start typing (or press Enter) — drag to move me";
    let d = null;
    const fixedMode = () => window.matchMedia("(max-width: 900px)").matches;   // phones/tablets: the button floats over the screen
    if (window.IntersectionObserver) {
      new IntersectionObserver((en) => { b.classList.toggle("off", !en[0].isIntersecting); }, { threshold: 0.05 }).observe(wrap);
    }
    b.addEventListener("pointerdown", (e) => {
      const r = b.getBoundingClientRect();
      d = { moved: false, sx: e.clientX, sy: e.clientY, ox: e.clientX - r.left, oy: e.clientY - r.top };
      try { b.setPointerCapture(e.pointerId); } catch (x) {}
      b.classList.add("dragging");
    });
    b.addEventListener("pointermove", (e) => {
      if (!d) return;
      if (!d.moved && Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) < 6) return;   // a tap is not a drag
      d.moved = true;
      const fx = fixedMode();
      const w = fx ? { left: 0, top: 0, width: innerWidth, height: innerHeight } : wrap.getBoundingClientRect();
      const left = Math.max(0, Math.min(e.clientX - w.left - d.ox, w.width - b.offsetWidth));
      const top = Math.max(0, Math.min(e.clientY - w.top - d.oy, w.height - b.offsetHeight));
      b.style.transform = "none"; b.style.right = "auto"; b.style.bottom = "auto"; b.style.left = left + "px"; b.style.top = top + "px";
    });
    function up(e) {
      if (!d) return;
      const was = d.moved; d = null;
      b.classList.remove("dragging");
      try { b.releasePointerCapture(e.pointerId); } catch (x) {}
      if (!was && e.type === "pointerup") startTyping();
    }
    b.addEventListener("pointerup", up);
    b.addEventListener("pointercancel", up);
    b.addEventListener("click", (e) => { if (e.detail === 0) startTyping(); });   // keyboard (Enter / Space on the focused button)
  }

  /* ───────── wiring ───────── */
  function wire() {
    $("lang-select").addEventListener("change", (e) => { lang = e.target.value; fillMethods(); showPreview(); });
    $("method-select").addEventListener("change", (e) => { mi = parseInt(e.target.value, 10) || 0; showPreview(); });
    initStartBtn();
    $("reset-btn").addEventListener("click", () => { if (cur) showPreview(); });
    $("tp-restart").addEventListener("click", () => { if (cur) startTyping(); });
    $("tp-new").addEventListener("click", () => { if (cur) showPreview(); });
    $("r-retry").addEventListener("click", () => { closeResult(); startTyping(); });
    $("r-close").addEventListener("click", closeResult);
    $("result-overlay").addEventListener("click", (e) => { if (e.target.id === "result-overlay") closeResult(); });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeResult();
      if (e.key === "Enter" && !$("preview-wrap").hidden && unlockedFlag && document.activeElement && document.activeElement.tagName !== "SELECT" && document.activeElement.tagName !== "TEXTAREA" && document.activeElement.tagName !== "BUTTON" && document.activeElement.tagName !== "A") startTyping();
    });
    const inp = $("tp-input");
    inp.addEventListener("keydown", onKeyDown);
    inp.addEventListener("input", onInput);
    ["paste", "drop", "cut", "copy"].forEach((ev) => inp.addEventListener(ev, (e) => e.preventDefault()));
    inp.addEventListener("focus", () => $("tp-box").classList.add("focus"));
    inp.addEventListener("blur", () => $("tp-box").classList.remove("focus"));
    $("tp-box").addEventListener("pointerdown", () => setTimeout(focusInput, 0));
    $("tp-box").addEventListener("copy", (e) => e.preventDefault());
    let rt = null;
    window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => { if (!$("result-overlay").hidden) drawChart(); }, 200); });
    const up = $("upgrade-btn");
    if (up) up.addEventListener("click", () => { window.location.href = Premium.upgradeUrl(); });
    // keep this tab in sync when the subscription changes in another tab (e.g. after paying)
    window.addEventListener("storage", (e) => { if (e.key === "rt_prem_until" && !unlockedFlag && !Premium.isFree(P.id)) runGate(); });
  }

  /* ───────── prev / next ───────── */
  async function nav() {
    try {
      const n = await ProblemIndex.getNeighbors(P.id);
      const mk = (id, p, label) => {
        const a = $(id); if (!a) return;
        if (p && isSafeFile(p.file)) {
          a.href = p.file; a.hidden = false;
          a.textContent = label.replace("%", "#" + p.id + (Premium.isFree(p.id) || Premium.hint() ? "" : " 🔒"));
        }
      };
      mk("nav-prev", n.prev, "← Prev %"); mk("nav-next", n.next, "Next % →");
      const rn = $("r-next");
      if (rn && n.next && isSafeFile(n.next.file)) { rn.href = n.next.file; rn.hidden = false; }
      const pos = $("nav-pos"); if (pos) pos.textContent = "Problem " + n.position + " of " + n.total;
    } catch (e) { /* the page works without it */ }
  }

  document.addEventListener("DOMContentLoaded", () => {
    initSidebar(); wire(); nav();
    AppState.setMeta(P.id, metaForState);
    runGate();
  });
})();
