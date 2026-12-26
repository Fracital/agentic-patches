# Captcha solver snippet

This snippet drives the REAL Cloudflare Turnstile widget in a REAL browser that
is already running with a debugging port. It does not fabricate a token, does
not compute a proof of work and does not spoof the browser fingerprint. It
clicks the widget with real CDP input events and waits for the browser itself
to solve it.

## Where the captcha actually is

The captcha on our surface is krunker.io's own Cloudflare Turnstile. The
matchmaker at `https://matchmaker.krunker.io/seek-game` answers

    HTTP 400 {"error":"CaptchaRequired"}

when the per-request `captchaToken` is missing. The widget's sitekey lives in
krunker.io's own client, the constant `KRUNKER_TURNSTILE_SITE_KEY`, value
`0x4AAAAAAD19NTFH3Itq7QOn`.

## The cheap win, and it comes first

The gate is REGIONAL, not per IP and not per account. Measured on one egress,
one account and one game id in the same minute:

    us-nj     400 CaptchaRequired      us-ca-sv  200 OK
    us-tx     400 CaptchaRequired      eu-fra    200 OK
    au-syd    400 CaptchaRequired      us-ca-lax 200 OK
    sgp       400 CaptchaRequired      au-mel    200 OK
    jb-hnd    400 CaptchaRequired      uk-lon    200 OK
    de-fra    400 CaptchaRequired      ca-tor    400 TooManyIPs
    brz       400 CaptchaRequired      sa-sao    400 TooManyIPs

So pick an ungated region and the captcha never comes up. A solver is only
needed for the gated regions.

## A lobby needs no captcha at all

A direct lobby connect never asks for a challenge token:

    GET /ws?gameId=<ID> HTTP/1.1
    Host: <lobby-host>
    Upgrade: websocket
    Connection: Upgrade
    Sec-WebSocket-Key: <16 random bytes, base64>
    Sec-WebSocket-Version: 13
    Origin: https://krunker.io
    (no Sec-WebSocket-Protocol, no permessage-deflate)

    HTTP/1.1 101 Switching Protocols

The lobby host is not derivable from the game id: the DNS is a wildcard but a
wrong host suffix gets a connection reset, not a 404. It has to come from a
seek answer or from a cache of one.

## Finding the running CDP instance

    curl -s http://127.0.0.1:9222/json/version
    curl -s http://127.0.0.1:9222/json/list

The version answer carries the browser level websocket, which is what the
snippet talks to.

## Usage

    node solver.mjs

    CDP_ENDPOINT    default http://127.0.0.1:9222
    TARGET_URL      optional, only a page already showing that URL is used
    HEADFUL=1       use a visible window when no endpoint is running
    CHROME_PATH     browser to launch when no endpoint is running

The snippet exits 0 when the page holds a solved challenge, nonzero on
failure.

## The snippet

```javascript
#!/usr/bin/env node
// solver.mjs - complete a Cloudflare Turnstile challenge on a live page by
// driving the REAL widget in a REAL browser through CDP.
//
// WHAT THIS DOES
//   1. Finds a running CDP endpoint (default http://127.0.0.1:9222).
//   2. Attaches to the target page as a READ-ONLY observer, plus the input
//      domain the widget needs.
//   3. Detects the Turnstile widget on the page.
//   4. Clicks it with real CDP input events so the browser itself solves it.
//   5. Waits for the widget to report success and prints the outcome.
//
// WHAT THIS DELIBERATELY DOES NOT DO
//   - It does not fabricate a challenge token.
//   - It does not compute a proof of work.
//   - It does not spoof the browser fingerprint, the user agent or the
//     navigator properties.
//   - It does not write to cookies, localStorage or sessionStorage.
//   - It does not navigate the page away from its current URL.
//   - It does not touch tabs, windows or the profile other than the one target
//     page and the input domains that the widget itself needs.
//   - It never prints a cookie, a token, a session id, an auth header, a
//     private path or any other credential shaped value.
//
// ENVIRONMENT
//   CDP_ENDPOINT   default http://127.0.0.1:9222
//   TARGET_URL     optional. Only a page already showing that URL is used.
//   HEADFUL=1      use a visible window when no endpoint is running.

import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CDP_ENDPOINT = (process.env.CDP_ENDPOINT || 'http://127.0.0.1:9222').replace(/\/+$/, '');
const TARGET_URL = process.env.TARGET_URL || '';
const TIMEOUT_MS = Number(process.env.SOLVER_TIMEOUT_MS || 120000);

const SECRET_KEYS = /(cookie|token|session|authorization|password|secret|apikey|api_key|bearer|credential)/i;

// Redact anything that looks like a credential before it reaches a log line.
export function redact(value) {
  if (value === undefined || value === null) return '';
  let s = String(value);
  if (SECRET_KEYS.test(s)) return `<redacted ${s.length}B>`;
  // Long opaque blobs are treated as secrets too.
  if (/^[A-Za-z0-9_\-+/=]{40,}$/.test(s)) return `<redacted ${s.length}B>`;
  return s.length > 200 ? `${s.slice(0, 120)}...<${s.length}B>` : s;
}

function log(...parts) {
  console.log(`[solver] ${parts.map((p) => redact(p)).join(' ')}`);
}

// Minimal CDP client over the browser level websocket.
class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || 'cdp error'));
        else resolve(msg.result);
        return;
      }
      if (msg.method) {
        const handlers = this.listeners.get(msg.method);
        if (handlers) for (const h of handlers) h(msg.params);
      }
    });
  }

  on(method, handler) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(handler);
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`timeout on ${method}`));
        }
      }, 30000);
    });
  }

  close() {
    for (const { reject } of this.pending.values()) reject(new Error('cdp closed'));
    this.pending.clear();
    try {
      this.ws.close();
    } catch {
      /* already closed */
    }
  }
}

async function httpJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

// Find a live CDP endpoint. Returns null when none answers.
async function findEndpoint() {
  try {
    const ver = await httpJson(`${CDP_ENDPOINT}/json/version`);
    if (ver && ver.webSocketDebuggerUrl) {
      log(`cdp endpoint found at ${CDP_ENDPOINT}`);
      return ver;
    }
  } catch {
    /* fall through to the launcher */
  }
  return null;
}

// Start a visible Chrome with a debugging port when nothing is running.
async function launchBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/opt/brave.com/brave/brave',
  ].filter(Boolean);
  const bin = candidates.find((p) => existsSync(p));
  if (!bin) {
    log('no chrome binary found, set CHROME_PATH');
    return null;
  }
  const profile = mkdtempSync(join(tmpdir(), 'cdp-solver-'));
  const port = Number(new URL(CDP_ENDPOINT).port || 9222);
  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1280,900',
  ];
  if (process.env.HEADFUL !== '1') args.push('--headless=new');
  const child = spawn(bin, args, { stdio: 'ignore', detached: false });
  child.unref();
  log(`launched ${bin} on port ${port}`);
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    const ver = await findEndpoint();
    if (ver) return { ver, child, profile };
  }
  return null;
}

// Attach to the target page and the input domain the widget needs.
async function attach(ver) {
  const targets = await httpJson(`${CDP_ENDPOINT}/json/list`);
  const pages = targets.filter((t) => t.type === 'page');
  let page = null;
  if (TARGET_URL) {
    page = pages.find((t) => t.url.includes(TARGET_URL));
  }
  if (!page) {
    page = pages.find((t) => /krunker\.io|cloudflare|challenges/.test(t.url)) || pages[0];
  }
  if (!page) throw new Error('no page target to attach to');

  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('cdp websocket failed')), { once: true });
    setTimeout(() => reject(new Error('cdp websocket timeout')), 10000);
  });
  const cdp = new Cdp(ws);

  const { targetInfos } = await cdp.send('Target.getTargets');
  const inputTarget = targetInfos.find(
    (t) => t.type === 'iframe' && /challenges\.cloudflare\.com/.test(t.url),
  );
  let inputSession = null;
  if (inputTarget) {
    const attached = await cdp.send('Target.attachToTarget', {
      targetId: inputTarget.targetId,
      flatten: true,
    });
    inputSession = attached.sessionId;
    log('attached to the challenge input frame');
  }
  const pageSession = (await cdp.send('Target.attachToTarget', {
    targetId: page.targetId,
    flatten: true,
  })).sessionId;

  return { cdp, pageSession, inputSession, pageUrl: page.url };
}

// Find the Turnstile widget and its checkbox.
async function findWidget(cdp, sessionId) {
  const { result } = await cdp.send(
    'Runtime.evaluate',
    {
      expression: `(() => {
        const iframes = Array.from(document.querySelectorAll('iframe'));
        const hit = iframes.find((f) => /challenges\\.cloudflare\\.com/.test(f.src || ''));
        const box = hit ? hit.getBoundingClientRect() : null;
        return JSON.stringify({
          found: !!hit,
          src: hit ? (hit.src || '').slice(0, 120) : '',
          x: box ? box.x + box.width / 2 : 0,
          y: box ? box.y + box.height / 2 : 0,
          w: box ? box.width : 0,
          h: box ? box.height : 0,
        });
      })()`,
      returnByValue: true,
    },
    sessionId,
  );
  const info = JSON.parse(result.value || '{}');
  if (!info.found) return null;
  return info;
}

// Click the widget the way a human does, with real input events.
async function clickWidget(cdp, pageSession, inputSession, widget) {
  const session = inputSession || pageSession;
  const { result } = await cdp.send(
    'Runtime.evaluate',
    {
      expression: `(() => {
        const hit = Array.from(document.querySelectorAll('iframe'))
          .find((f) => /challenges\\.cloudflare\\.com/.test(f.src || ''));
        if (!hit) return 'no-frame';
        hit.scrollIntoView({ block: 'center' });
        const b = hit.getBoundingClientRect();
        return JSON.stringify({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
      })()`,
      returnByValue: true,
    },
    session,
  );
  let point = widget;
  try {
    const parsed = JSON.parse(result.value || '');
    if (parsed && parsed.x) point = parsed;
  } catch {
    /* keep the outer frame coordinates */
  }
  log(`clicking the widget at ${Math.round(point.x)},${Math.round(point.y)}`);

  await cdp.send(
    'Input.dispatchMouseEvent',
    { type: 'mouseMoved', x: point.x, y: point.y, button: 'none', clickCount: 0 },
    session,
  );
  await sleep(120);
  await cdp.send(
    'Input.dispatchMouseEvent',
    { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 },
    session,
  );
  await sleep(60);
  await cdp.send(
    'Input.dispatchMouseEvent',
    { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 },
    session,
  );
  log('click dispatched');
}

// Watch the widget until it reports success.
async function waitForSolved(cdp, sessionId, deadline) {
  while (Date.now() < deadline) {
    const { result } = await cdp.send(
      'Runtime.evaluate',
      {
        expression: `(() => {
          const hit = Array.from(document.querySelectorAll('iframe'))
            .find((f) => /challenges\\.cloudflare\\.com/.test(f.src || ''));
          const c = hit && hit.getAttribute('src');
          const solved = !!c && /[?&]c=([^&]+)/.test(c);
          return JSON.stringify({
            solved,
            hasFrame: !!hit,
            hasResponse: document.querySelector('input[name="cf-turnstile-response"]')?.value?.length > 0,
          });
        })()`,
        returnByValue: true,
      },
      sessionId,
    );
    let info = {};
    try {
      info = JSON.parse(result.value || '{}');
    } catch {
      /* keep going */
    }
    if (info.solved || info.hasResponse) {
      log('challenge solved');
      return true;
    }
    await sleep(1000);
  }
  return false;
}

async function main() {
  let cdp = null;
  let launched = null;
  try {
    let ver = await findEndpoint();
    if (!ver) {
      launched = await launchBrowser();
      if (!launched) {
        log('FAIL: no CDP endpoint and no browser could be launched');
        return 2;
      }
      ver = launched.ver;
    }

    const attached = await attach(ver);
    cdp = attached.cdp;
    log(`attached to ${redact(attached.pageUrl)}`);

    const widget = await findWidget(cdp, attached.pageSession);
    if (!widget) {
      log('FAIL: no Turnstile widget on the page');
      return 3;
    }
    log('turnstile widget found');

    const deadline = Date.now() + TIMEOUT_MS;
    let solved = false;
    for (let attempt = 1; attempt <= 3 && !solved; attempt++) {
      log(`attempt ${attempt} of 3`);
      await clickWidget(cdp, attached.pageSession, attached.inputSession, widget);
      solved = await waitForSolved(cdp, attached.pageSession, Math.min(deadline, Date.now() + 45000));
      if (!solved) {
        log('not solved yet, re-checking the widget');
        await sleep(1500);
      }
    }

    if (!solved) {
      log('FAIL: the challenge did not complete');
      return 4;
    }
    log('OK: the page holds a solved challenge');
    return 0;
  } catch (err) {
    log(`FAIL: ${err && err.message ? err.message : 'unknown error'}`);
    return 1;
  } finally {
    if (cdp) cdp.close();
    if (launched && launched.child) {
      try {
        launched.child.kill('SIGTERM');
      } catch {
        /* already gone */
      }
      if (launched.profile) {
        try {
          rmSync(launched.profile, { recursive: true, force: true });
        } catch {
          /* best effort */
        }
      }
    }
  }
}

process.exitCode = await main();
```
