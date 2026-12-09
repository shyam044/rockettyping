/**
 * Rocket Typing — Coding Practice v2
 * typing-engine.js — shared by every concept page.
 *
 * Typing-only: no editor, no compiler, no run/submit. The page shows a fixed
 * code snippet; the visitor types it; we track WPM / accuracy / consistency
 * and draw a hand-drawn canvas chart in the result card. The caret glides
 * between characters with a CSS transform transition instead of jumping, and
 * the code itself glides upward a row at a time once typing moves past the
 * first couple of visible rows, so the active line always stays in view.
 *
 * Reads window.ROCKET_CONCEPT = {
 *   lang, langLabel, title, code, prevUrl, nextUrl, langIndexUrl
 * }
 */
"use strict";

(function () {
  const DATA = window.ROCKET_CONCEPT;
  if (!DATA) return;

  const codeViewport = document.getElementById("code-viewport");
  const codeDisplay = document.getElementById("code-display");
  const typeBox = document.getElementById("type-box");
  const caret = document.getElementById("caret");
  const capture = document.getElementById("capture");
  const statWpm = document.getElementById("stat-wpm");
  const statAcc = document.getElementById("stat-acc");
  const statTime = document.getElementById("stat-time");
  const resultOverlay = document.getElementById("result-overlay");
  const toastContainer = document.getElementById("toast-container");
  const fontDec = document.getElementById("font-dec");
  const fontInc = document.getElementById("font-inc");
  const fontLabel = document.getElementById("font-size-label");

  const target = DATA.code.replace(/\r\n/g, "\n");
  let spans = [];

  /* ── Code text size control (persisted per-visitor) ── */
  const FONT_SIZES = [13, 14, 15, 16, 18, 20, 22, 24];
  const FONT_KEY = "rkt_code2_fontsize";
  let fontSizeIdx = 3; // 16px default
  try {
    const saved = parseInt(localStorage.getItem(FONT_KEY), 10);
    const found = FONT_SIZES.indexOf(saved);
    if (found >= 0) fontSizeIdx = found;
  } catch (e) { /* storage unavailable — use default */ }

  function applyFontSize() {
    const size = FONT_SIZES[fontSizeIdx];
    codeDisplay.style.fontSize = size + "px";
    if (fontLabel) fontLabel.textContent = size + "px";
    try { localStorage.setItem(FONT_KEY, String(size)); } catch (e) { /* ignore */ }
    resizeViewport();
    moveCaretTo(typedLen);
    updateScroll(typedLen);
  }

  fontDec?.addEventListener("click", () => {
    fontSizeIdx = Math.max(0, fontSizeIdx - 1);
    applyFontSize();
  });
  fontInc?.addEventListener("click", () => {
    fontSizeIdx = Math.min(FONT_SIZES.length - 1, fontSizeIdx + 1);
    applyFontSize();
  });

  /* ── Build the char-by-char display ── */
  function buildDisplay() {
    const frag = document.createDocumentFragment();
    spans = [];
    for (let i = 0; i < target.length; i++) {
      const ch = target[i];
      const span = document.createElement("span");
      span.className = "ch";
      span.textContent = ch;
      frag.appendChild(span);
      spans.push(span);
    }
    codeDisplay.innerHTML = "";
    codeDisplay.appendChild(frag);
    codeDisplay.appendChild(caret);
  }
  buildDisplay();

  /* ── State ── */
  let typedLen = 0;
  let startTime = null;
  let finished = false;
  let totalTyped = 0, correctTyped = 0, backspaces = 0;
  let wpmSamples = []; // {t, wpm}
  let sampleTimer = null;
  let charState = new Array(target.length).fill("pending"); // pending|correct|incorrect

  function reset() {
    typedLen = 0; startTime = null; finished = false;
    totalTyped = 0; correctTyped = 0; backspaces = 0;
    wpmSamples = [];
    charState = new Array(target.length).fill("pending");
    if (sampleTimer) { clearInterval(sampleTimer); sampleTimer = null; }
    capture.value = "";
    spans.forEach(s => { s.className = "ch"; });
    typeBox.classList.remove("typing");
    moveCaretTo(0);
    updateScroll(0);
    updateLiveStats();
    resultOverlay.classList.remove("open");
  }

  function moveCaretTo(index) {
    const containerRect = codeDisplay.getBoundingClientRect();
    let rect;
    if (index < spans.length) {
      let span = spans[index];
      if (span.textContent === "\n" && spans[index + 1]) span = spans[index + 1];
      rect = span.getBoundingClientRect();
    } else if (spans.length > 0) {
      const last = spans[spans.length - 1];
      rect = last.getBoundingClientRect();
      rect = { left: rect.right, top: rect.top, height: rect.height };
    } else {
      rect = containerRect;
    }
    const x = rect.left - containerRect.left;
    const y = rect.top - containerRect.top;
    caret.style.height = (rect.height || 20) + "px";
    caret.style.transform = `translate(${x}px, ${y}px)`;
  }

  /* ── Row-at-a-time scroll: only a few rows are visible in the viewport.
     Once the caret moves past the first couple of rows, the code glides
     upward so the active row stays put instead of growing off-screen. ── */
  const VISIBLE_ROWS = 3;

  function currentLineHeight() {
    const cs = getComputedStyle(codeDisplay);
    let lh = parseFloat(cs.lineHeight);
    if (!lh || isNaN(lh)) {
      const fs = parseFloat(cs.fontSize) || 16;
      lh = fs * 1.85;
    }
    return lh;
  }

  function resizeViewport() {
    if (!codeViewport) return;
    codeViewport.style.height = (currentLineHeight() * VISIBLE_ROWS) + "px";
  }

  function updateScroll(index) {
    if (!codeViewport || !spans.length) return;
    const lh = currentLineHeight();
    const span = spans[Math.min(index, spans.length - 1)];
    // offsetTop reflects layout position only (ignores the transform we use
    // to scroll), so it's a stable row number to scroll against
    const row = Math.round(span.offsetTop / lh);
    const topRow = Math.max(0, row - 1);
    codeDisplay.style.transform = `translateY(${-topRow * lh}px)`;
  }

  function elapsedMs() { return startTime ? (performance.now() - startTime) : 0; }

  function currentWpm() {
    const mins = elapsedMs() / 60000;
    if (mins <= 0) return 0;
    return Math.round((correctTyped / 5) / mins);
  }

  function updateLiveStats() {
    statWpm.textContent = finished || startTime ? String(currentWpm()) : "0";
    const acc = totalTyped ? Math.round((correctTyped / totalTyped) * 100) : 100;
    statAcc.textContent = acc + "%";
    const secs = Math.floor(elapsedMs() / 1000);
    statTime.textContent = `${String(Math.floor(secs / 60)).padStart(2, "0")}:${String(secs % 60).padStart(2, "0")}`;
  }

  function startSampling() {
    sampleTimer = setInterval(() => {
      wpmSamples.push({ t: elapsedMs(), wpm: currentWpm() });
      updateLiveStats();
    }, 1000);
  }

  function applyCharClasses() {
    for (let i = 0; i < spans.length; i++) {
      const st = charState[i];
      spans[i].className = "ch" + (st === "correct" ? " correct" : st === "incorrect" ? " incorrect" : i === typedLen ? " current" : "");
    }
  }

  function onInput() {
    if (finished) { capture.value = ""; return; }
    let val = capture.value;
    if (val.length > target.length) val = val.slice(0, target.length);

    if (!startTime && val.length > 0) { startTime = performance.now(); startSampling(); typeBox.classList.add("typing"); }

    if (val.length > typedLen) {
      // forward keystrokes typed since last event
      for (let i = typedLen; i < val.length; i++) {
        const ok = val[i] === target[i];
        charState[i] = ok ? "correct" : "incorrect";
        totalTyped++; if (ok) correctTyped++;
      }
    } else if (val.length < typedLen) {
      backspaces += (typedLen - val.length);
      for (let i = val.length; i < typedLen; i++) charState[i] = "pending";
    }
    typedLen = val.length;
    applyCharClasses();
    moveCaretTo(typedLen);
    updateScroll(typedLen);
    updateLiveStats();

    if (typedLen >= target.length) finish();
  }

  capture.addEventListener("input", onInput);
  capture.addEventListener("focus", () => typeBox.classList.add("focused"));
  capture.addEventListener("blur", () => typeBox.classList.remove("focused"));
  typeBox.addEventListener("click", () => capture.focus());
  // code is visible immediately; typing begins the moment a key is pressed,
  // no click-to-reveal step required
  capture.focus();

  window.addEventListener("resize", () => {
    resizeViewport();
    moveCaretTo(typedLen);
    updateScroll(typedLen);
    if (resultOverlay.classList.contains("open")) {
      drawWpmChart(wpmSamples);
    }
  });

  /* ── Finish + stats ── */
  function consistencyScore() {
    if (wpmSamples.length < 2) return 100;
    const vals = wpmSamples.map(s => s.wpm).filter(v => v >= 0);
    if (vals.length < 2) return 100;
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    if (mean === 0) return 100;
    const variance = vals.reduce((a, b) => a + (b - mean) * (b - mean), 0) / vals.length;
    const sd = Math.sqrt(variance);
    const cv = sd / mean;
    return Math.max(0, Math.min(100, Math.round(100 - cv * 100)));
  }

  function finish() {
    finished = true;
    if (sampleTimer) { clearInterval(sampleTimer); sampleTimer = null; }
    wpmSamples.push({ t: elapsedMs(), wpm: currentWpm() });
    typeBox.classList.remove("typing");
    showResult();
  }

  function showResult() {
    const wpm = currentWpm();
    const acc = totalTyped ? Math.round((correctTyped / totalTyped) * 100) : 100;
    const cons = consistencyScore();
    const secs = Math.max(1, Math.round(elapsedMs() / 1000));

    document.getElementById("res-wpm").textContent = wpm;
    document.getElementById("res-acc").textContent = acc + "%";
    document.getElementById("res-cons").textContent = cons + "%";
    document.getElementById("res-time").textContent = secs + "s";
    document.getElementById("res-keys").textContent = totalTyped;
    document.getElementById("res-bs").textContent = backspaces;

    // Open the overlay BEFORE measuring/drawing the canvas: it's inside a
    // display:none container until now, so its box reports zero size and a
    // chart drawn earlier would be laid out against a 0×0 canvas.
    resultOverlay.classList.add("open");
    requestAnimationFrame(() => {
      drawWpmChart(wpmSamples);
    });

    saveBestScore(wpm, acc, cons);
  }

  /* ── localStorage: per-concept best score (lightweight, no server) ── */
  function saveBestScore(wpm, acc, cons) {
    try {
      const key = "rkt_code2_best";
      const store = JSON.parse(localStorage.getItem(key) || "{}");
      const id = DATA.lang + "/" + DATA.slug;
      const prev = store[id];
      if (!prev || wpm > prev.wpm) store[id] = { wpm, acc, cons, ts: Date.now() };
      localStorage.setItem(key, JSON.stringify(store));
    } catch (e) { /* storage unavailable — ignore */ }
  }

  /* ── Hand-drawn canvas charts (no chart library) ── */
  function setupCanvas(canvas) {
    const box = canvas.parentElement;
    const dpr = window.devicePixelRatio || 1;
    const w = box.clientWidth, h = box.clientHeight;
    canvas.width = w * dpr; canvas.height = h * dpr;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  function drawGrid(ctx, w, h, pad) {
    ctx.strokeStyle = "rgba(255,255,255,.08)";
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = pad.t + ((h - pad.t - pad.b) / 4) * i;
      ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
    }
  }

  function drawWpmChart(samples) {
    const canvas = document.getElementById("wpm-chart");
    if (!canvas) return;
    const { ctx, w, h } = setupCanvas(canvas);
    ctx.clearRect(0, 0, w, h);
    const pad = { l: 30, r: 10, t: 10, b: 20 };
    drawGrid(ctx, w, h, pad);
    if (samples.length < 2) return;
    const maxWpm = Math.max(10, ...samples.map(s => s.wpm));
    const maxT = samples[samples.length - 1].t || 1;
    const x = t => pad.l + (t / maxT) * (w - pad.l - pad.r);
    const y = v => h - pad.b - (v / maxWpm) * (h - pad.t - pad.b);

    const grad = ctx.createLinearGradient(0, pad.t, 0, h - pad.b);
    grad.addColorStop(0, "rgba(34,211,238,.35)");
    grad.addColorStop(1, "rgba(34,211,238,0)");
    ctx.beginPath();
    ctx.moveTo(x(samples[0].t), y(samples[0].wpm));
    samples.forEach(s => ctx.lineTo(x(s.t), y(s.wpm)));
    ctx.lineTo(x(samples[samples.length - 1].t), h - pad.b);
    ctx.lineTo(x(samples[0].t), h - pad.b);
    ctx.closePath();
    ctx.fillStyle = grad; ctx.fill();

    ctx.beginPath();
    ctx.moveTo(x(samples[0].t), y(samples[0].wpm));
    samples.forEach(s => ctx.lineTo(x(s.t), y(s.wpm)));
    ctx.strokeStyle = "#22d3ee"; ctx.lineWidth = 2; ctx.stroke();

    ctx.fillStyle = "#a6a9d6"; ctx.font = "10px var(--font-mono), monospace";
    ctx.fillText(String(Math.round(maxWpm)), 2, pad.t + 8);
    ctx.fillText("0", 2, h - pad.b);
  }

  /* ── result card actions ── */
  window.closeConceptResult = function () { resultOverlay.classList.remove("open"); reset(); capture.focus(); };
  window.retryConcept = function () { resultOverlay.classList.remove("open"); reset(); capture.focus(); };
  window.goNextConcept = function () { if (DATA.nextUrl) window.location.href = DATA.nextUrl; };

  document.getElementById("result-close")?.addEventListener("click", window.closeConceptResult);
  document.getElementById("btn-retry")?.addEventListener("click", window.retryConcept);
  document.getElementById("btn-next")?.addEventListener("click", window.goNextConcept);
  document.getElementById("btn-restart")?.addEventListener("click", () => { reset(); capture.focus(); });

  /* kick off */
  applyFontSize();
  resizeViewport();
  reset();
})();
