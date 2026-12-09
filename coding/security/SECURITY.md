# Rocket Typing – Coding: security notes

## What changed
* **No code is ever executed.** The compilers, Monaco editor, Run/Submit and "Without Code" mode are gone. There is no backend, sandbox, upload, voice input or user-written code anywhere, so the biggest attack surface of the old design no longer exists.
* **No untrusted text reaches `innerHTML`.** Everything from JSON or localStorage is inserted with `textContent`. Page data is a `<script type="application/json">` block (with `<` escaped), not executable inline script. Problem file names are validated with `SAFE_FILE_RE` before they are used in a link.
* **Paste, drop, cut and copy are blocked** in the typing box (so the score cannot be inflated by pasting).
* **Premium is read-only in the browser.** Premium is granted only by your Paddle webhook writing `premium/{uid}` (Admin SDK). The coding pages read it; they never write it. localStorage `rt_prem_until` is only a speed hint — anyone who looks like a subscriber is re-checked against Firestore (with App Check) before the typing area unlocks, and the solutions file is only downloaded after that check.
* **Firebase is loaded lazily**, only on problems 2–100 and only for visitors who look like subscribers. Free visitors never download it.
* Meta CSP now also has `upgrade-insecure-requests`; `object-src 'none'`, `base-uri 'self'`, `form-action 'self'` stay. All inline handlers were removed from the problem pages.

## Do these on the server (a `<meta>` tag cannot do them)
1. Add the headers from `_headers.txt` (Netlify / Cloudflare) or `firebase-headers.json` (Firebase Hosting): HSTS, nosniff, frame protection, Referrer-Policy, Permissions-Policy, COOP.
2. Publish the **Report-Only** CSP in `_headers.txt`, watch the browser console for a week, then rename it to `Content-Security-Policy`. It is report-only first because Mediavine / Google ads inject scripts dynamically and a too-strict policy would silently break ad revenue.
3. Deploy `firestore.rules.sample` for the `premium` collection (read only your own doc, never write from the client).
4. Keep App Check **enforced** for Firestore in the Firebase console.

## The one honest limit
A static website cannot truly hide files. The problem pages and `sol/NNN.json` are public files, so a determined person can open them directly and read the code of locked problems — client-side locking only stops normal visitors. To make the lock real:
* store the solutions in Firestore / private Storage instead of `sol/`, and serve them through the Cloud Function in `cloud-function-solutions.js.sample` (checks login + premium + App Check), then change `loadSolutions()` in `code-typing.js` to call it;
* optionally remove the extra solutions from the public SEO article (premium pages already show only the first solution per language in the public article).
