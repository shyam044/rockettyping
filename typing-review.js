/*!
 * Rocket Typing – Typing Review (word-by-word game-review style replay)
 * Loaded on demand (only when the player presses TYPING REVIEW), so it costs nothing on first load.
 * Input : window._rtReview = { log: [ { w: target word, t: what the player typed, a: start ms, e: end ms, sp: ended with space } ] }
 * Output: a modal that replays the typed words one by one; a caret walks word by word and a move badge
 *         (!!, !, ★ …) pops up above every word.
 * Security: no innerHTML anywhere — every string is written with textContent.
 */
(function () {
  "use strict";
  if (window._rtReviewOpen) return;

  /* ───────── move classes (shared with the result screen, defined in app-core.js) ───────── */
  var MOVES = window.RT_MOVES, ORDER = window.RT_MOVE_ORDER, classify = window.rtClassifyWord;
  if (!MOVES || !ORDER || !classify) return;

  /* ───────── sound effects (synthesised with the Web Audio API — no audio files to download) ───────── */
  var actx = null, muted = false;
  try { muted = localStorage.getItem("rt_review_mute") === "1"; } catch (e) {}
  function audio() {
    if (!actx) { var C = window.AudioContext || window.webkitAudioContext; if (!C) return null; try { actx = new C(); } catch (e) { return null; } }
    if (actx.state === "suspended") actx.resume();
    return actx;
  }
  function tone(f, t, dur, type, vol, to) {
    var o = actx.createOscillator(), g = actx.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(actx.destination);
    o.start(t); o.stop(t + dur + 0.03);
  }
  var SFX = {
    brilliant:  function (t) { [784, 988, 1319, 1568].forEach(function (f, i) { tone(f, t + i * 0.07, 0.35, "triangle", 0.16); }); tone(2093, t + 0.28, 0.5, "sine", 0.08); },
    great:      function (t) { tone(659, t, 0.18, "triangle", 0.16); tone(988, t + 0.09, 0.3, "triangle", 0.16); },
    best:       function (t) { tone(880, t, 0.3, "sine", 0.17); tone(1320, t, 0.3, "sine", 0.07); },
    excellent:  function (t) { tone(740, t, 0.16, "sine", 0.14); tone(988, t + 0.07, 0.2, "sine", 0.12); },
    good:       function (t) { tone(600, t, 0.09, "sine", 0.12); },
    book:       function (t) { tone(220, t, 0.1, "triangle", 0.18, 150); },
    inaccuracy: function (t) { tone(330, t, 0.16, "square", 0.05); tone(311, t + 0.09, 0.2, "square", 0.05); },
    mistake:    function (t) { tone(392, t, 0.14, "triangle", 0.15); tone(294, t + 0.12, 0.26, "triangle", 0.15); },
    miss:       function (t) { tone(500, t, 0.22, "sawtooth", 0.06, 160); },
    blunder:    function (t) { tone(196, t, 0.5, "sawtooth", 0.09, 70); tone(147, t + 0.05, 0.5, "square", 0.05, 60); }
  };
  function playSfx(kind) {
    if (muted || !SFX[kind]) return;
    var c = audio(); if (!c) return;
    try { SFX[kind](c.currentTime + 0.01); } catch (e) {}
  }

  /* ───────── tiny DOM helper ───────── */
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  /* ───────── styles (injected once) ───────── */
  function addStyle() {
    if (document.getElementById("rvw-style")) return;
    var s = document.createElement("style");
    s.id = "rvw-style";
    s.textContent = [
      "#rvw{position:fixed;inset:0;z-index:100000;background:rgba(5,5,15,.9);backdrop-filter:blur(5px);display:flex;align-items:center;justify-content:center;padding:12px 12px 130px;overflow-y:auto;overscroll-behavior:contain;font-family:'Inter',system-ui,sans-serif}",
      "#rvw[hidden]{display:none}",
      "#rvw .rvw-card{position:relative;margin:auto;width:min(1060px,100%);background:linear-gradient(145deg,#0f1b2e,#1a2a44);border:2px solid #00e6cc;border-radius:18px;box-shadow:0 0 40px rgba(0,230,204,.45);padding:20px 22px 16px;color:#e6edf3}",
      "#rvw .rvw-x{position:absolute;top:8px;right:10px;background:none;border:0;color:#8b949e;font-size:22px;line-height:1;cursor:pointer;padding:8px}",
      "#rvw .rvw-x:hover{color:#fff}",
      "#rvw h2{margin:0 0 12px;font:700 18px 'Roboto Mono',monospace;color:#ffd700;letter-spacing:.5px}",
      "#rvw .rvw-grid{display:grid;grid-template-columns:minmax(0,1fr) 250px;gap:18px;align-items:start}",
      "#rvw .rvw-text{position:relative;scroll-padding:40px;max-height:clamp(140px,calc(100vh - 400px),420px);overflow-y:auto;background:rgba(0,0,0,.32);border:1px solid rgba(255,255,255,.1);border-radius:12px;padding:30px 18px 14px;font:500 clamp(16px,1.2vw + 10px,24px)/3 'Roboto Mono',monospace;scrollbar-width:thin}",
      "#rvw .rvw-w{position:relative;display:inline-block;margin:0 .45em 0 0;color:#5b6472;white-space:pre;cursor:pointer;border-radius:4px}",
      "#rvw .rvw-w.seen{color:#e6edf3}",
      "#rvw .rvw-w .ok{color:#e6edf3}#rvw .rvw-w .bad{color:#ff4466}#rvw .rvw-w .ext{color:#ff4466;text-decoration:underline wavy}#rvw .rvw-w .mis{color:#6b7280;text-decoration:underline}",
      "#rvw .rvw-w:not(.seen) span{color:inherit;text-decoration:none}",
      "#rvw .rvw-w.cur{background:rgba(255,215,0,.12)}",
      "#rvw .rvw-b{position:absolute;left:50%;top:-1.15em;transform:translate(-50%,6px) scale(.4);opacity:0;min-width:1.35em;height:1.35em;padding:0 .25em;border-radius:99px;display:flex;align-items:center;justify-content:center;font:800 .62em/1 'Inter',sans-serif;color:#fff;box-shadow:0 2px 8px rgba(0,0,0,.5);pointer-events:none;transition:transform .28s cubic-bezier(.2,1.6,.4,1),opacity .2s}",
      "#rvw .rvw-w.seen .rvw-b{opacity:1;transform:translate(-50%,0) scale(1)}",
      "#rvw .rvw-caret{position:absolute;width:3px;background:#ffd700;border-radius:2px;box-shadow:0 0 10px #ffd700;transition:left .16s ease,top .16s ease;pointer-events:none}",
      "#rvw .rvw-now{margin-top:12px;display:flex;align-items:center;gap:12px;min-height:46px;padding:8px 12px;border-radius:12px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.1)}",
      "#rvw .rvw-now .rvw-b2{flex:0 0 auto;min-width:34px;height:34px;padding:0 8px;border-radius:99px;display:flex;align-items:center;justify-content:center;font:800 16px 'Inter',sans-serif;color:#fff}",
      "#rvw .rvw-now b{font-size:16px}#rvw .rvw-now small{display:block;color:#8b949e;font-size:12px}",
      "#rvw .rvw-ctl{margin:0 0 12px;display:flex;gap:8px;flex-wrap:wrap;align-items:center}",
      "#rvw .rvw-ctl button{background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.18);color:#e6edf3;border-radius:50px;padding:8px 14px;font:600 13px 'Inter',sans-serif;cursor:pointer;min-width:44px;min-height:38px}",
      "#rvw .rvw-ctl button:hover{border-color:#00e6cc;color:#00e6cc}",
      "#rvw .rvw-ctl button.on{background:#00e6cc;color:#0a0a23;border-color:#00e6cc}",
      "#rvw .rvw-ctl .sp{flex:1}",
      "#rvw .rvw-sum{background:rgba(0,0,0,.25);border:1px solid rgba(255,255,255,.1);border-radius:12px;padding:10px 12px}",
      "#rvw .rvw-sum h3{margin:0 0 8px;font:700 12px 'Inter',sans-serif;letter-spacing:1.5px;color:#a0d8ff;text-transform:uppercase}",
      "#rvw .rvw-row{display:flex;align-items:center;gap:10px;padding:4px 0;font-size:13px}",
      "#rvw .rvw-row i{font-style:normal;flex:0 0 28px;height:22px;border-radius:99px;display:flex;align-items:center;justify-content:center;font:800 11px 'Inter',sans-serif;color:#fff}",
      "#rvw .rvw-row span{flex:1}#rvw .rvw-row b{font-family:'Roboto Mono',monospace}",
      "#rvw .rvw-row.zero{opacity:.35}",
      "#rvw .rvw-leg{margin:10px 0 0;color:#8b949e;font-size:11px;line-height:1.5}",
      "@media (max-width:820px){#rvw .rvw-grid{grid-template-columns:1fr}#rvw .rvw-sum{order:2}}",
      "@media (max-width:480px){#rvw .rvw-card{padding:16px 12px 12px;border-radius:14px}#rvw .rvw-text{padding:28px 10px 10px;max-height:40vh}#rvw .rvw-ctl button{padding:8px 11px}}",
      "@media (min-width:1600px){#rvw .rvw-card{width:min(1280px,100%)}#rvw .rvw-grid{grid-template-columns:minmax(0,1fr) 300px}}",
      "@media (prefers-reduced-motion:reduce){#rvw .rvw-caret,#rvw .rvw-b{transition:none}}"
    ].join("\n");
    document.head.appendChild(s);
  }

  /* ───────── build + run ───────── */
  var root, textBox, caret, nowBox, wEls = [], rows = [], idx = -1, timer = null, speed = 1, playing = false, results = [], lastFocus = null;

  function renderWord(span, r) {
    var w = r.w, t = r.t, n = Math.max(w.length, t.length), k, c;
    if (t.length === 0) { c = el("span", "mis", w); span.appendChild(c); return; }
    for (k = 0; k < n; k++) {
      if (k < t.length) {
        c = el("span", k >= w.length ? "ext" : (t[k] === w[k] ? "ok" : "bad"), t[k]);
      } else {
        c = el("span", "mis", w[k]);
      }
      span.appendChild(c);
    }
  }

  function build(log) {
    addStyle();
    if (root) root.remove();
    wEls = []; rows = []; results = []; idx = -1; playing = false; clearTimeout(timer);
    root = el("div"); root.id = "rvw"; root.setAttribute("role", "dialog"); root.setAttribute("aria-modal", "true"); root.setAttribute("aria-label", "Typing review");
    var card = el("div", "rvw-card");
    var x = el("button", "rvw-x", "✕"); x.type = "button"; x.setAttribute("aria-label", "Close review"); x.addEventListener("click", close);
    card.appendChild(x);
    card.appendChild(el("h2", "", "TYPING REVIEW"));
    var grid = el("div", "rvw-grid"), left = el("div"), side = el("div", "rvw-sum");
    textBox = el("div", "rvw-text"); textBox.tabIndex = 0;
    caret = el("div", "rvw-caret"); textBox.appendChild(caret);
    log.forEach(function (r, i) {
      var c = classify(r), m = MOVES[c.k];
      results.push(c);
      var s = el("span", "rvw-w"); s.setAttribute("data-i", String(i));
      renderWord(s, r);
      var b = el("span", "rvw-b", m.sym); b.style.background = m.color; b.setAttribute("aria-hidden", "true");
      s.appendChild(b);
      s.title = m.name + (c.wpm ? " · " + c.wpm + " WPM" : "");
      s.addEventListener("click", function () { pause(); goTo(i); });
      textBox.appendChild(s); wEls.push(s);
      textBox.appendChild(document.createTextNode(" "));
    });
    var ctl = el("div", "rvw-ctl");
    left.appendChild(ctl);
    left.appendChild(textBox);
    nowBox = el("div", "rvw-now"); left.appendChild(nowBox);
    function btn(label, fn, aria) { var b = el("button", "", label); b.type = "button"; b.setAttribute("aria-label", aria || label); b.addEventListener("click", fn); ctl.appendChild(b); return b; }
    btn("⏮", function () { pause(); goTo(-1); }, "Back to start");
    btn("◀", function () { pause(); goTo(Math.max(-1, idx - 1)); }, "Previous word");
    var pb = btn("⏸", toggle, "Play or pause"); pb.id = "rvw-play";
    btn("▶", function () { pause(); goTo(Math.min(wEls.length - 1, idx + 1)); }, "Next word");
    btn("⏭", function () { pause(); goTo(wEls.length - 1); }, "Skip to the end");
    ctl.appendChild(el("span", "sp"));
    [1, 2, 4].forEach(function (s) { var b = btn(s + "x", function () { speed = s; [].forEach.call(ctl.querySelectorAll("[data-sp]"), function (q) { q.classList.toggle("on", q === b); }); }, "Speed " + s + "x"); b.setAttribute("data-sp", String(s)); if (s === speed) b.classList.add("on"); });

    var mb = btn(muted ? "🔇" : "🔊", function () {
      muted = !muted; mb.textContent = muted ? "🔇" : "🔊";
      try { localStorage.setItem("rt_review_mute", muted ? "1" : "0"); } catch (e) {}
      if (!muted) playSfx("best");
    }, "Sound effects on or off");
    mb.title = "Sound effects";

    side.appendChild(el("h3", "", "Move summary"));
    ORDER.forEach(function (k) {
      var n = 0; results.forEach(function (r) { if (r.k === k) n++; });
      var row = el("div", "rvw-row" + (n ? "" : " zero")), ic = el("i", "", MOVES[k].sym); ic.style.background = MOVES[k].color;
      row.appendChild(ic); row.appendChild(el("span", "", MOVES[k].name)); var cnt = el("b", "", String(n)); row.appendChild(cnt);
      row.title = MOVES[k].info; side.appendChild(row); rows.push(row);
    });
    var best = 0; results.forEach(function (r) { if (r.wpm > best) best = r.wpm; });
    side.appendChild(el("p", "rvw-leg", "Fastest word: " + best + " WPM · " + log.length + " words reviewed. Each word is scored on its own speed: 300+ Brilliant, 200+ Great, 100+ Best, 50+ Excellent, 25–49 Good, 0–24 Book."));
    grid.appendChild(left); grid.appendChild(side); card.appendChild(grid);
    root.appendChild(card);
    root.addEventListener("click", function (e) { if (e.target === root) close(); });
    document.body.appendChild(root);
    document.documentElement.style.overflow = "hidden";
  }

  function placeCaret(i) {
    if (i < 0 || !wEls[i]) { caret.style.opacity = "0"; return; }
    var w = wEls[i];
    caret.style.opacity = "1";
    caret.style.height = w.offsetHeight * 0.7 + "px";
    caret.style.left = (w.offsetLeft + w.offsetWidth + 1) + "px";
    caret.style.top = (w.offsetTop + w.offsetHeight * 0.15) + "px";
    var top = w.offsetTop, bot = top + w.offsetHeight;
    if (top < textBox.scrollTop + 30) textBox.scrollTop = Math.max(0, top - 40);
    else if (bot > textBox.scrollTop + textBox.clientHeight - 14) textBox.scrollTop = bot - textBox.clientHeight + 40;
  }

  function showNow(i) {
    nowBox.textContent = "";
    if (i < 0) { nowBox.appendChild(el("small", "", "Press play — the caret walks through your words one by one.")); return; }
    var c = results[i], m = MOVES[c.k], ic = el("div", "rvw-b2", m.sym); ic.style.background = m.color;
    var box = el("div"), b = el("b", "", m.name); b.style.color = m.color;
    box.appendChild(b);
    box.appendChild(el("small", "", "word " + (i + 1) + " · " + (c.wpm ? c.wpm + " WPM · " : "") + m.info));
    nowBox.appendChild(ic); nowBox.appendChild(box);
  }

  function goTo(i) {
    idx = i;
    for (var k = 0; k < wEls.length; k++) {
      wEls[k].classList.toggle("seen", k <= i);
      wEls[k].classList.toggle("cur", k === i);
    }
    placeCaret(i); showNow(i);
    if (i >= 0 && results[i]) playSfx(results[i].k);
    if (i >= wEls.length - 1 && playing) pause();
  }
  function step() {
    if (!playing) return;
    if (idx >= wEls.length - 1) { pause(); return; }
    goTo(idx + 1);
    if (!playing) return;
    var c = results[idx], gap = c.k === "brilliant" ? 900 : 620;
    timer = setTimeout(step, gap / speed);
  }
  function play() {
    if (idx >= wEls.length - 1) goTo(-1);
    playing = true; var p = document.getElementById("rvw-play"); if (p) p.textContent = "⏸";
    clearTimeout(timer); timer = setTimeout(step, 350 / speed);
  }
  function pause() { playing = false; clearTimeout(timer); var p = document.getElementById("rvw-play"); if (p) p.textContent = "▶"; }
  function toggle() { playing ? pause() : play(); }

  function onKey(e) {
    if (!root || root.hidden) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === " " && e.target.tagName !== "BUTTON") { e.preventDefault(); e.stopPropagation(); toggle(); }
    else if (e.key === "ArrowRight") { pause(); goTo(Math.min(wEls.length - 1, idx + 1)); }
    else if (e.key === "ArrowLeft") { pause(); goTo(Math.max(-1, idx - 1)); }
  }
  function close() {
    pause();
    if (root) root.hidden = true;
    document.documentElement.style.overflow = "";
    document.removeEventListener("keydown", onKey, true);
    if (lastFocus && lastFocus.focus) try { lastFocus.focus(); } catch (e) {}
  }

  window._rtReviewOpen = function (data) {
    var log = data && Array.isArray(data.log) ? data.log.slice(0, 2000) : [];
    log = log.filter(function (r) { return r && typeof r.w === "string" && typeof r.t === "string"; });
    if (!log.length) return false;
    lastFocus = document.activeElement;
    build(log);
    root.hidden = false;
    document.addEventListener("keydown", onKey, true);   // capture: keep the typing test from seeing these keys
    goTo(-1);
    var p = root.querySelector("#rvw-play"); if (p) p.focus();
    play();
    return true;
  };
})();
