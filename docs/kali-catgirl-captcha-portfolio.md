# Kali Catgirl captcha and anti-bot portfolio

Date: 2026-12-28
Scope: First-party and authorized infrastructure owned and operated by vida on devbox (CT 218), edge (CT 201), amph (CT 213), terp (CT 216), and first-party domains (`fracit.al`, `wisp.baby`, `holyunb.locker`, `abstracteducation.loan`, `krunk.io`, `krunker.io`, `estro.help`).

This document is the precedent library for Kali Catgirl when she meets a captcha, proof-of-work, rate-limit, or web-filter gate on master's authorized infrastructure. Every case below is drawn from real source files, test outputs, incident records, or live read-only API reads on devbox. No case or metric is invented, and no automated solver, token extractor, or evasion path is included.

## Summary table

| Case ID | Target | Challenge class | Outcome | One-line lesson for Kali Catgirl |
| --- | --- | --- | --- | --- |
| Case 1 | holyWisp `captcha_app` (`127.0.0.1:6080`) | Image-tile grid + SHA-256 PoW + server bot score | 269/269 challenge checks pass; 19,265 tiles/s/core; live daemon stopped on 2026-12-28 | Never expect secrets, seeds, or tile labels in payloads; signed image URLs are single-use and server bot scores override client reports. |
| Case 2 | KrunkNative Box Office (`krunk.io`, `kn_brain`) | Proof of work (ALTCHA SHA-256/384/512) | `kn_brain_captcha_test` and `kn_captcha_test` pass; 7 flows covered; 45 s in-game timeout | ALTCHA payloads are single-use and purpose-bound (`for=login|register|hosting|seek|game`); expect 400 `CaptchaRequired` on seek retry. |
| Case 3 | Official `krunker.io` matchmaker (`seek-game`) | Cloudflare Turnstile (`interaction-only`) | Live 400 `CaptchaRequired` without fresh ~709 B token; `110200` on wrong origin; 688 B token on `krunker.io/robots.txt` | Turnstile sitekeys are origin-bound and tokens are single-use; route human completion through the live visible UI on the real origin. |
| Case 4 | Fracital Discord `/discord/verify` (`fracit.al`) | Cloudflare Turnstile + OAuth2 state + anti-alt IP | 200 form, 400 expired state, 403 duplicate IP collision with webhook alert | A valid Turnstile solve still fails with 403 if the OAuth2 state expired or the client IP matches another verified account. |
| Case 5 | `abulxt` / `abstract` (`abstracteducation.loan`) | hCaptcha / Cloudflare Turnstile | Server-side `siteverify` (5-8 s timeout), hostname pinning, localhost bypass, prod disable switch | Verify hostname pinning and active provider config before diagnosing rejected tokens; localhost bypasses captcha in local dev. |
| Case 6 | powerMouse / Stomp (`stomp.fracit.al`, `kits4beats.com`) | Cloudflare JS challenge + PAT probe; hCaptcha/reCAPTCHA iframe compat | Fixed `blob:` worker origin so PAT probe returns native 401; cut 2 s of 18 s CPU; VDOM bridge tests pass | Preserve `blob:` worker origin, URL `#` fragments, and iframe dimensions so third-party widgets complete natively without looping. |
| Case 7 | `infra` edge (`edge`, CT 201) flood guard and WARP router | Rate limit (429), bare-POST 403, IP-bound `cf_clearance` stickiness | Mitigated 13k req/s (2026-11-18) and 448,345-req (2026-11-25) floods; 45,129,225 all-time edge sessions | Keep Referer/Origin on POSTs, stay under 30r/s (5r/s POST), and pin one egress IP per registrable domain for `cf_clearance`. |
| Case 8 | Holt filter API (`fracit.al/_holt/api/filter/`) | Web-filter / reputation gate (121 vendors, 105 configured) | Live 2026-12-28 verdicts: `fracit.al` 3/82, `wisp.baby` 0/81, `holyunb.locker` 11/81, `krunker.io` 12/82 blocked | Query Holt first to separate school/network filter blocks from application-layer captcha gates. |
| Case 9 | `estro.help` and holyWisp Vault / Email | Application-layer rate limit (429 + `Retry-After`) | Per-caller token bucket (Estro) and sliding-window limits (20/IP email, 10 auth guards in Vault) | Honor `Retry-After` on 429 responses instead of tight-looping retries that trigger longer lockouts. |

## Case studies

### Case 1: holyWisp first-party procedural image-tile captcha and layered PoW

- Target and where it runs: holyWisp C11 captcha subsystem (`captcha_app`, `captcha_challenge`, `captcha_gen`, `captcha_conveyor`, and the 6 `captcha_*` MCP tools), running in-process or on loopback `http://127.0.0.1:6080` on devbox (CT 218).
- Challenge class: Image-tile grid (`grid-select`, `dot-target`, `odd-one-out`, `sequence`, plus MCP `count` alias), layered with SHA-256 proof of work (`16` to `20` leading zero bits), server-side HTTP/TLS fingerprint bot scoring (`max_bot_score = 45`), minimum solve time (`150 ms`), and signed single-use image URLs (`/captcha/image/<id>?exp=<unix>&sig=<hmac>`).
- What happened: holyWisp replaced static/guessable challenge images and client-trusted bot scores with a pure C11 procedural tile conveyor, HMAC-signed challenge envelopes, constant-time verification, and a recursive privacy filter in `hw_ops_captcha.c` that blocks any key leaking answers, seeds, or corpus paths.
- What the system did:
  1. `POST /captcha/challenge` issues a 128-bit random challenge ID, 120 s TTL, 3 max attempts, adaptive difficulty (`0..100`, baseline `20`), and a signed `image_ref`.
  2. `GET /captcha/image/<id>?exp=<unix>&sig=<hmac>` validates the HMAC in constant time, rejects expired or replayed IDs (`403` / `410`), and serves `image/png` with `Cache-Control: no-store, private`.
  3. `POST /captcha/verify` checks an 8,192-slot replay ring, per-client exponential lockout (10 consecutive failures -> 15 s doubling to 300 s across 2,048 client slots), server-derived bot score, minimum solve time, SHA-256 PoW, and HMAC-SHA256 solution digest, then mints a fingerprint-bound clearance token.
- Outcome with numbers:
  - `test_captcha_challenge`: 269/269 checks passed on 2026-12-28.
  - `test_captcha_gen`: measured `19,265` tiles/sec/core (`51.9 us/tile`) and `2,183` 3x3 challenges/sec (`458.1 us/challenge`); 1,000-tile atlas `2560x1600 px` (`15.63 MiB` PNG).
  - `test_captcha_conveyor`: measured `283.7 tiles/s` active generation rate and `28.0 tiles/s` idle rate.
  - `test_captcha_app` and `test_hw_ops_captcha`: all tests passed on 2026-12-28.
  - Live MCP check on 2026-12-28 (`captcha_status`, `captcha_audit`): returned `SERVICE_UNAVAILABLE` (`ECONNREFUSED` on `http://127.0.0.1:6080`) because the local captcha daemon is not running on devbox.
- Reusable lesson for Kali Catgirl: When testing or inspecting holyWisp's own captcha endpoints, expect single-use signed image URLs (`410 Gone` on replay), zero ground-truth fields in JSON responses, and server-side lockout after 10 consecutive failures. If `captcha_status` returns `ECONNREFUSED`, the local daemon on port 6080 is down rather than blocked by a gate.
- Evidence paths:
  - `/home/dev/src/holyWisp/docs/captcha/challenges.md` lines 1-159
  - `/home/dev/src/holyWisp/src/apps/captcha_challenge.h` lines 18-38
  - `/home/dev/src/holyWisp/src/apps/captcha_challenge.c` lines 19-60, 145-260
  - `/home/dev/src/holyWisp/src/apps/captcha_app.c` lines 37-76, 824, 1193-1275
  - `/home/dev/src/holyWisp/src/mcp/hw_ops_captcha.c` lines 40-88, 1721-2730
  - Test run timestamp: 2026-12-28 (`/home/dev/src/holyWisp/build/release/test_captcha_{challenge,gen,conveyor,app}` and `test_hw_ops_captcha`)

### Case 2: KrunkNative Box Office ALTCHA proof-of-work across 7 flows

- Target and where it runs: KrunkNative Box Office backend (`kn_brain` on `krunk.io`), game server (`server_bin`), and native/web client (`client_bin`), source in `/home/dev/src/KrunkNative`.
- Challenge class: Proof of work (ALTCHA; SHA-256 on Box Office, plus SHA-384 and SHA-512 support for official `krunker.io` game socket `cpt` challenges).
- What happened: Native desktop clients cannot render domain-bound Cloudflare Turnstile without a platform webview, so Box Office standardized all first-party gates (`login`, `register`, `hosting`, `seek`, in-game `cpt`, HTTP `/auth/login`, and v10 `/auth/login/username`) on self-hosted ALTCHA challenges verified with `HMAC-SHA256(brain.join_secret, "kn-captcha-altcha-v1")`.
- What the system did:
  1. `GET /mm/captcha?for=login|register|hosting|seek` issues `{algorithm, challenge, maxnumber, salt, signature}` with `salt = 24 hex + ?expires=<unix>&for=<purpose>`.
  2. `captcha_verify` / `captcha_verify_bound` validates the hash, constant-time HMAC signature, expiry (`ttl_s = 300`, clamped `10..3600`), purpose binding, and a 16,384-slot per-brain replay table.
  3. On `seek-game` with `captcha.enforce` enabled, missing or rejected tokens return `400 {"error":"CaptchaRequired"}` before spending the validation token; the client retries at most twice.
  4. In-game `cpt` challenges must be answered within `45 s` via `NET_EXT_CAPTCHA_ANSWER` or the server closes the connection with `NET_PACKET_ERROR` `"CAPTCHA FAILED"` (code `004008`).
- Outcome with numbers:
  - Default `captcha.max_number = 100,000` (clamped `1,000..10,000,000`), averaging ~50,000 SHA-256 hashes per solve.
  - Client schedules work in `KN_CAPTCHA_SLICE_MS = 6 ms` per-frame slices (up to `4` in-flight, `30 s` deadline).
  - Unit tests `kn_brain_captcha_test` and `kn_captcha_test` both printed `ok` on 2026-12-28.
- Reusable lesson for Kali Catgirl: On Box Office (`krunk.io`), ALTCHA is first-party and purpose-bound. A payload minted for `login` is rejected on `hosting` or `seek`, and replays are rejected across the 16,384-slot replay window. Watch `captcha.enforce` (default `false` in shadow mode) before assuming a 400 came from ALTCHA.
- Evidence paths:
  - `/home/dev/src/KrunkNative/doc/v10/captcha.md` lines 1-184
  - `/home/dev/src/KrunkNative/services/brain/captcha.c` lines 89, 183-265
  - `/home/dev/src/KrunkNative/services/brain/captcha_http.c` line 48
  - Test run timestamp: 2026-12-28 (`/home/dev/src/KrunkNative/cmake-build-release/services/brain/kn_brain_captcha_test` and `/home/dev/src/KrunkNative/cmake-build-release/kn_captcha_test`)

### Case 3: Official `krunker.io` matchmaker `seek-game` Cloudflare Turnstile (`CaptchaRequired`)

- Target and where it runs: First-party `https://matchmaker.krunker.io/seek-game`, accessed by `KrunkNative` (`KN_WEBVIEW`) and `krunkbots` (`c/kn_krunker.c`, `c/kn_botd.c`).
- Challenge class: Cloudflare Turnstile (`appearance: "interaction-only"`, production sitekey `0x4AAAAAAD19NTFH3Itq7QOn`, 120 s widget timeout).
- What happened: On 2026-12-25, `c/kn_krunker.c` failed to join live Krunker games because `matchmaker.krunker.io/seek-game` returned `HTTP 400 {"error":"CaptchaRequired"}`. Read-only inspection of the live browser network log proved the web app sends a fresh, single-use `~709 B` `captchaToken` (head `1.UYOINCUP...`) minted by `#turnstileHolder` after an initial 400 `CaptchaRequired`. Earlier testing on 2026-10-14 also proved that rendering krunker.io's sitekey on `https://krunk.io` fails with Cloudflare error `110200` (domain mismatch), whereas rendering it on `https://krunker.io/robots.txt` (`150 B`) inside `KN_WEBVIEW` succeeded.
- What the system did:
  1. `KrunkNative`'s native client loads `https://krunker.io/robots.txt` in an ephemeral `KN_WEBVIEW` (WebKitGTK / WebView2 / WKWebView) using the same proxy as the matchmaker, keeps it hidden while Turnstile runs its managed check, and reveals the `340x170 px` widget inline only if `before-interactive-callback` fires or 20 s elapse.
  2. `krunkbots`'s `c/kn_botd.c:528-531` parses `CaptchaRequired`, increments `captcha_refreshes`, and records `end_reason="captcha_token_refresh"` without crashing.
  3. No challenge-token extractor or automated solver was shipped; a prototype CDP interceptor explored during debugging was deleted.
- Outcome with numbers:
  - Live `fetch()` check (2026-12-25): `seek-game` without `captchaToken` -> `HTTP 400 {"error":"CaptchaRequired"}`; `seek-game` with a stale `709 B` `captchaToken` -> `HTTP 400 {"error":"CaptchaRequired"}`.
  - Live `https://krunk.io` domain test (2026-10-14): `error-callback("110200")`.
  - Live `https://krunker.io/robots.txt` (`150 B`) webview check (2026-10-14): Cloudflare returned a `688`-char managed token with zero interaction (discarded, not sent).
  - Clearance cookies `FCCDCF` (`156 B`) and `FCNEC` (`122 B`) were valid on `.krunker.io` (`GET https://krunker.io/` returned `HTTP 200`), ruling out a page-load interstitial.
- Reusable lesson for Kali Catgirl: When `matchmaker.krunker.io/seek-game` returns `400 CaptchaRequired`, the token is single-use, short-lived, and strictly bound to the `krunker.io` origin. Never try to replay a captured token or render the sitekey on `krunk.io`; route human completion through the live visible browser UI on `krunker.io`, or use an existing game descriptor path that skips `seek-game`.
- Evidence paths:
  - `/home/dev/src/krunkbots/docs/krunker_captcha_required_rootcause_20261225.md` lines 1-134 (date: 2026-12-25)
  - `/home/dev/src/KrunkNative/doc/v10/official-captcha.md` lines 1-196 (checks dated 2026-10-14, 2026-11-25)

### Case 4: Fracital Discord `/discord/verify` Turnstile and anti-alt IP gate

- Target and where it runs: Fracital `bot-c` HTTP handler on `fracit.al` (`/home/dev/src/Fracital/bot-c/src/module/verify_mod.c`).
- Challenge class: Cloudflare Turnstile + Discord OAuth2 state token + anti-alt IP check.
- What happened: Fracital gates Discord server verification behind `/discord/verify`, combining a Turnstile form with a short-lived pending state token (`FB_VERIFY_TTL_MS`) and a per-IP duplicate-account check.
- What the system did:
  1. `GET /discord/verify?state=<token>` without `code` or `cf-turnstile-response` serves an HTML page embedding `https://challenges.cloudflare.com/turnstile/v0/api.js` and `TURNSTILE_SITE_KEY` (`HTTP 200`).
  2. Missing `state` returns `400 {"ok":false,"error":"missing_state"}`; unknown or expired state returns `400` HTML.
  3. `verify_check_ip()` checks whether `client_ip` is already bound to a different Discord user ID; on collision, it returns `HTTP 403` and fires a Discord webhook alert (`Verification blocked`).
  4. On pass, it records `(target_user, client_ip)`, grants the verified role, and returns `HTTP 200`.
- Outcome with numbers: Deterministic status mapping (`200` form/verified, `400` missing/expired state or OAuth error, `403` duplicate IP). No live `/discord/verify` counter log is present on devbox.
- Reusable lesson for Kali Catgirl: A `403` on `/discord/verify` after completing Turnstile is an IP collision with another verified account, not a failed Turnstile solve. A `400` means the one-shot `state` parameter expired or was already consumed.
- Evidence paths:
  - `/home/dev/src/Fracital/bot-c/src/module/verify_mod.c` lines 3, 406-559

### Case 5: `abulxt` and `abstract` hCaptcha / Turnstile verification on mutating APIs

- Target and where it runs: `abulxt` (`abstracteducation.loan`, `/home/dev/src/abulxt/main/src/server/captcha.ts`) and `abstract` (`/home/dev/src/abstract/server/hcaptcha.ts`), deployed on `amph` (CT 213).
- Challenge class: hCaptcha and Cloudflare Turnstile server-side `siteverify`, with rotating key pools, hostname pinning, and localhost bypass.
- What happened: Mutating APIs in `abulxt` (commit `4742754f`) and `abstract` were gated behind hCaptcha/Turnstile to stop automated abuse, with an operational toggle (`_prod_disable_captcha.py`) to disable enforcement in production config when needed.
- What the system did:
  1. `abulxt` rotates through `sitekeyPool()` and `secretPool()`, stores per-visit challenge IDs (`18` random bytes, `600 s` TTL, `20,000`-entry map cap with 15 s sweep), and POSTs to `api.hcaptcha.com/siteverify` or `challenges.cloudflare.com/turnstile/v0/siteverify` with a `5,000 ms` timeout.
  2. `abstract` verifies tokens against `api.hcaptcha.com/siteverify` (`8,000 ms` timeout), extracts `X-Forwarded-For` only when the peer is loopback, pins `data.hostname === config.hcaptchaHostname` to block cross-origin farmed tokens, and bypasses checks on `localhost` / `127.0.0.1` / `::1` (`captchaOff()`).
  3. `/home/dev/src/abulxt/scripts/_prod_disable_captcha.py` flips `captcha.enabled` from `true` to `false` in `/opt/abulxt-main-site/config.js`.
- Outcome with numbers: `600 s` challenge TTL, `20,000` max concurrent challenges in memory, `5,000 ms` (`abulxt`) and `8,000 ms` (`abstract`) upstream verification timeouts. No live verification pass/fail log is stored on devbox.
- Reusable lesson for Kali Catgirl: When testing `abstract` or `abulxt` locally on loopback, `captchaOff()` disables the gate automatically. On production hosts, a rejected token can come from `hcaptchaHostname` mismatch or an expired 10-minute `challengeId` rather than a bad user solve.
- Evidence paths:
  - `/home/dev/src/abulxt/main/src/server/captcha.ts` lines 1-150
  - `/home/dev/src/abulxt/scripts/_prod_disable_captcha.py` lines 1-15
  - `/home/dev/src/abstract/server/hcaptcha.ts` lines 1-44

### Case 6: powerMouse / Stomp Cloudflare challenge and widget compatibility

- Target and where it runs: `powermouse` / `@sysce/stomp` (`stomp.fracit.al`, `/home/dev/src/powermouse`), verified against Cloudflare's challenge on `kits4beats.com` and VDOM unit tests.
- Challenge class: Cloudflare managed JS challenge + Private Access Token (PAT) probe inside a `blob:` worker, plus hCaptcha and reCAPTCHA v2 iframe widget transport compatibility.
- What happened: Through the dialing demo, a `blob:` worker spawned by a dialed document had no known origin in the service worker, so Cloudflare's PAT probe failed with a network error ("Failed to fetch") instead of its native `401`, causing the challenge to stall or loop. Separately, HTTP `finalUrl` stripping `#` fragments broke hCaptcha iframe initialization (`#frame=checkbox&...`).
- What the system did:
  1. Commit `f88298531` (2026-12-01) propagated `blob:` URLs through the dialed document (`calledClient`, `bindCalled`) in `src/server/serviceWorker.ts`, `src/inject/Client.ts`, and `src/inject/modules/ObjectURL.ts`.
  2. Optimized member-call brand checks in `src/inject/modules/Access.ts` and `src/inject/dom/modules/Context.ts`.
  3. `src/vdom/workerWidgetBridge.ts` implemented `preserveUrlFragment()`, `copyIframePresentationAttributes()`, and `WidgetPostMessageRelay` to keep hCaptcha (`302x76`) and reCAPTCHA (`304x78`) iframes intact without modifying or solving any challenge.
- Outcome with numbers:
  - `blob-worker-site` dialing round moved from failing ("Failed to fetch") to passing.
  - Brand-check optimization cut `2 s` out of `18 s` of CPU time spent inside Cloudflare's challenge on the protected demo.
  - `kits4beats.com` challenge returned native `401` on the PAT probe and completed normally in the browser.
- Reusable lesson for Kali Catgirl: When a Cloudflare, hCaptcha, or reCAPTCHA widget loops inside a proxied or rewritten document, check `blob:` worker origin binding, `#` URL fragment preservation, and iframe dimensions before blaming IP reputation.
- Evidence paths:
  - `/home/dev/src/powermouse/changes/dialed-blob-workers.md` lines 1-21 (commit `f88298531`, 2026-12-01)
  - `/home/dev/src/powermouse/src/vdom/workerWidgetBridge.ts` lines 10, 112-463
  - `/home/dev/src/powermouse/test/vdom/captchaWidgetCompat.test.mjs` lines 1-150

### Case 7: `infra` edge L7 flood guard (403/429) and WARP egress `cf_clearance` stickiness

- Target and where it runs: `edge` (CT 201, `172.16.5.10` / `91.199.82.174`), OpenResty `edge_relay` role (`flood-guard.conf.j2`) and `edge-wisp/edge-router.py`.
- Challenge class: L7 rate limit (`HTTP 429`), bare-POST block (`HTTP 403`), and IP-bound `cf_clearance` session stickiness across WARP egress tunnels.
- What happened: Two L7 POST floods hit master's edge:
  - 2026-11-18 on `abstracteducation.loan`: ~`13,000 req/s` from ~`650` school/ISP NAT IPs (`130` to `580 req/s` per IP, no `Referer`, plus POSTs to `/api/updates`), exhausting `worker_connections 4096` and writing `3 MB/s` to `access.log`.
  - 2026-11-25 on `fracit.al` (`19:37` to `19:44Z`): `448,345` requests from `1,713` IPs, including `152,525` bare `POST /` requests and `28` IPs above `5 req/s` sending `178,958` requests (busiest IP: `21,313` in 1 minute, versus real traffic peak `79 req/IP/min`).
  Separately, outbound Wisp traffic routed through multiple WARP tunnels broke IP-bound `cf_clearance` cookies when subdomains exited different IPs.
- What the system did:
  1. Raised `edge_worker_connections` to `16384` (`nofile 65535`).
  2. Added `flood-guard.conf.j2` for `abstracteducation.loan`, `beta.abstracteducation.loan`, and `fracit.al`: `HTTP 403` on POST with neither `Referer` nor `Origin` and on `POST /api/updates`; `limit_req` zones at `30r/s` (`burst 300`) general and `5r/s` (`burst 50`) for POST (`HTTP 429`), excluded from `access.log` via `$edge_loggable`.
  3. Added `site_key()` + BLAKE2b `rendezvous_score()` in `edge-wisp/edge-router.py` so every subdomain of a registrable domain exits through one WARP tunnel, keeping IP-bound `cf_clearance` cookies valid.
- Outcome with numbers:
  - Flood 1 (2026-11-18): ~13,000 req/s, ~650 IPs, 130-580 req/s/IP mitigated by 403/429 rules without breaking school NATs.
  - Flood 2 (2026-11-25): 448,345 reqs in 7 min from 1,713 IPs; 152,525 bare POSTs blocked (403); 28 flood IPs capped by 5r/s POST zone.
  - Live edge stats (`hw_stats`, 2026-12-28): `278` active sessions, `2,065` active streams, `33,512` clients today, `370,499` clients (30d), `45,129,225` all-time sessions, `34` BYOD domains, `0` anomaly findings in the trailing 24 hours (`hw_anomalies`).
- Reusable lesson for Kali Catgirl: On guarded edge hosts (`abstracteducation.loan`, `fracit.al`), never send bare POSTs without `Referer`/`Origin` (instant 403) and keep bursts under `5r/s` POST / `30r/s` overall (429). When routing through Wisp/WARP, keep all requests for one registrable domain on a single egress IP so `cf_clearance` stays valid.
- Evidence paths:
  - `/home/dev/src/infra/ansible/roles/edge_relay/defaults/main.yml` lines 95-128
  - `/home/dev/src/infra/ansible/roles/edge_relay/templates/flood-guard.conf.j2` lines 1-53
  - `/home/dev/src/infra/edge-wisp/edge-router.py` lines 555-580
  - Live telemetry timestamp: 2026-12-28 (`hw_stats` ts `1798482423000`, `hw_anomalies` 24h window)

### Case 8: Holt web-filter vendor checks (`fracit.al/_holt/api/filter/`)

- Target and where it runs: Holt public filter API (`https://fracit.al/_holt/api/filter/check` and `/vendors`), queried via `holywisp-mcp` (`hw_filter_vendors`, `hw_filter_check`) on 2026-12-28.
- Challenge class: Web-filter / reputation gate (`121` total vendors registered, `105` configured, `82` active per check).
- What happened: School and enterprise web filters block proxy and game domains at the DNS/TLS/HTTP inspection layer before a user ever reaches an application captcha. Holt aggregates real-time vendor verdicts so operators can measure domain reputation and cloak health.
- What the system did: Read-only `hw_filter_check` queries were run against four first-party domains on 2026-12-28 (no decoy cloak hostnames are listed here because cloak names are private per `/home/dev/src/infra/AGENTS.md`).
- Outcome with numbers (2026-12-28 live read):
  - `fracit.al`: `3/82` blocked (`lightspeed`, `securly`, `linewize`), `60` allow, `4` warn, `15` unknown; `roleScore 453/779`; API latency `3,255 ms`, median vendor `303.0 ms`.
  - `wisp.baby`: `0/81` blocked (`65` allow, `4` warn, `12` unknown, `1` error); `classification: avoid-newreg`; `roleScore 431/431`; API latency `4,959 ms`, median vendor `215.5 ms`.
  - `holyunb.locker`: `11/81` blocked (`goguardian`, `lightspeed`, `securly`, `linewize`, `lanschool`, `senso`, `gaggle`, `dnsfilter`, `interclass`, `blockp`, `ultradns-threat`), `57` allow, `3` warn, `10` unknown, `1` error; `roleScore 246/779`; API latency `6,296 ms`, median vendor `235.0 ms`.
  - `krunker.io`: `12/82` blocked (school game filters), `63` allow, `4` warn, `3` unknown; `roleScore 316/779`; API latency `1,653 ms`, median vendor `209.5 ms`.
- Reusable lesson for Kali Catgirl: When a first-party domain fails to load from a filtered network, run `hw_filter_check` first to distinguish a vendor block (such as Lightspeed, GoGuardian, or Securly) from an origin anti-bot gate.
- Evidence paths:
  - `/home/dev/src/holyWisp/src/mcp/hw_ops_filter.c`
  - Live API reads on 2026-12-28 via `hw_filter_vendors` and `hw_filter_check` (`https://fracit.al/_holt/api/filter/vendors` and `/check`)

### Case 9: Estro (`estro.help`) and holyWisp Vault / Email per-IP rate limiters

- Target and where it runs: `estro.help` (`/home/dev/src/estrohelp/internal/ratelimit/ratelimit.go`) and holyWisp apps (`/home/dev/src/holyWisp/src/apps/vault_auth.c`, `/home/dev/src/holyWisp/src/apps/estrogen_email.c`).
- Challenge class: Application-layer rate limit (`HTTP 429` with `Retry-After`).
- What happened: Auth, email, and API endpoints on first-party apps enforce per-caller rate limits directly in-process to prevent credential stuffing and send-floods.
- What the system did:
  1. `estrohelp` wraps handlers in a mutex-guarded per-key token bucket (`New(perMinute, burst)`, env-configurable via `FromEnv`, swept every `5 min`, idle keys evicted after `10 min`) and answers `HTTP 429` with `Retry-After` in seconds and a JSON error body.
  2. `estrogen_email.c` enforces a per-IP sliding window (`EE_DEFAULT_RATE_LIMIT = 20`, FIFO eviction at `4,096` tracked IPs).
  3. `vault_auth.c` enforces sliding-window auth failure rate limits across `10` PBKDF2/TOTP/Send handler call sites via `vault_resp_rate_limited()`, returning `HTTP 429` with `Retry-After`.
- Outcome with numbers: `EE_DEFAULT_RATE_LIMIT = 20` requests per window (`4,096` IP table); `10` guarded endpoints in `vault_auth.c`; `5 min` sweep / `10 min` idle expiry in `estrohelp`. No live 429 counter export exists on devbox.
- Reusable lesson for Kali Catgirl: On `estro.help` and holyWisp Vault/Email endpoints, parse `Retry-After` on any `429` response and back off for the full requested window instead of retrying immediately.
- Evidence paths:
  - `/home/dev/src/estrohelp/internal/ratelimit/ratelimit.go` lines 1-115
  - `/home/dev/src/holyWisp/src/apps/estrogen_email.c` lines 12, 35, 43
  - `/home/dev/src/holyWisp/src/apps/vault_auth.c` lines 97-102, 1211, 1430, 1640, 2320, 2483, 2667, 2794, 3558, 3644, 3839

## Metrics summary

Real numbers pulled from local test binaries, incident records, and live read-only APIs on 2026-12-28:

| Source | Path / Endpoint | Measured metrics | Status / Data availability |
| --- | --- | --- | --- |
| holyWisp captcha unit tests | `/home/dev/src/holyWisp/build/release/test_captcha_*`, `test_hw_ops_captcha` | `269/269` challenge checks pass; `19,265` tiles/s/core (`51.9 us/tile`); `2,183` 3x3 challenges/s (`458.1 us/challenge`); conveyor `283.7 tiles/s` active / `28.0 tiles/s` idle | Available (2026-12-28 local run) |
| holyWisp live captcha service | `http://127.0.0.1:6080` (`captcha_status`, `captcha_audit`) | Issued: N/A, Verified: N/A, Failed: N/A, Pass rate: N/A | No data: daemon not running (`ECONNREFUSED` on 2026-12-28) |
| holyWisp edge audit log | Edge `/var/log/holywisp/audit.jsonl` (via `hw_audit`, 7-day window 2026-12-22 to 2026-12-28) | `200` total entries (`75` `mcp_gate_deny`, `23` `deploy`, `9` `domain.remove`, `9` `whoami`, `7` `site.upsert`, `7` `trust_qr_redeem`, `5` `mcp_gate_allow`); `0` captcha challenge events | Available; 0 captcha events recorded; `/var/log/holywisp/` does not exist locally on devbox |
| holyWisp edge anomaly scan | `hw_anomalies` (`since: 24 hours ago`) | `0` findings; `sshLatencyMs = 35 ms`, `load1 = 31.84` | Available (2026-12-28) |
| holyWisp edge telemetry | `https://wisp.baby/live` (via `hw_stats`) | `278` active sessions, `2,065` active streams, `33,512` clients today, `370,499` clients (30d), `45,129,225` all-time sessions, `34` BYOD domains | Available (2026-12-28, ts `1798482423000`) |
| KrunkNative ALTCHA unit tests | `/home/dev/src/KrunkNative/cmake-build-release/{services/brain/kn_brain_captcha_test,kn_captcha_test}` | Both binaries passed (`ok`); default `max_number = 100,000`, `ttl_s = 300`, `KN_CAPTCHA_SLICE_MS = 6 ms` | Available (2026-12-28 local run); no live prod pass/fail counters on devbox |
| Holt filter API | `https://fracit.al/_holt/api/filter/{vendors,check}` | `121` vendors (`105` configured); blocks: `fracit.al` `3/82` (med `303.0 ms`), `wisp.baby` `0/81` (med `215.5 ms`), `holyunb.locker` `11/81` (med `235.0 ms`), `krunker.io` `12/82` (med `209.5 ms`) | Available (2026-12-28 live read) |
| Edge flood incidents | `/home/dev/src/infra/ansible/roles/edge_relay/defaults/main.yml` | 2026-11-18: `~13,000 req/s` (`~650` IPs); 2026-11-25: `448,345` reqs in 7 min (`1,713` IPs, `152,525` bare POSTs) | Historical incident counts in repo |
| Exported captcha audit sheets | Searched `/home/dev` and `/tmp` for `*.csv`, `*.xlsx`, `*.jsonl` captcha exports | `0` exported spreadsheets or audit sheets found on devbox | No data on devbox |

## Portfolio gaps

Challenge classes master has not yet exercised on her own authorized infrastructure, and what evidence would be needed to close each gap:

- **Anubis (HTTP proof-of-work interstitial):** No Anubis deployment, config, or log exists on devbox or edge; closing this gap requires deploying Anubis in front of a test vhost and recording issued/verified challenge logs and latency.
- **reCAPTCHA v2 / v3 / Enterprise (first-party enforcement):** Only iframe presentation compatibility tests exist in `powermouse` (`workerWidgetCompat.test.mjs`), with no first-party `siteverify` handler or live score distribution; closing this gap requires a first-party endpoint log with real v2/v3 score and verification counts.
- **Arkose Labs FunCaptcha / HUMAN PerimeterX / Roblox Rostile:** Documented only as a read-only external design study in `/home/dev/src/holyWisp/docs/captcha/roblox-captcha-study.md` (2026-12-20), never deployed on master's own infrastructure; closing this gap requires a first-party test deployment or authorized replay log on a host master owns.
- **SMS / Email OTP and WebAuthn / Passkey anti-bot step-up:** Not exercised as an anti-bot challenge gate on master's repos; closing this gap requires recorded challenge issuance, verification pass rate, and latency from an authorized auth endpoint.
- **Geo-blocking / ASN / residential-IP challenge gates:** Edge uses IP-rate and bare-POST rules (`flood-guard.conf.j2`), not geo-fenced challenge interstitials; closing this gap requires an edge geo/ASN rule and live counter logs.
- **Live production `captcha_app` challenge metrics:** Unit tests pass, but the local service on `127.0.0.1:6080` was stopped on 2026-12-28 and edge `/var/log/holywisp/audit.jsonl` has `0` captcha challenge events; closing this gap requires running `captcha_app` under authorized test traffic and capturing `captcha_status`, `captcha_audit`, and a human-reviewed `captcha_export_sheet` record.
- **vibeOS and cantseegravity challenge gates:** Checked on 2026-12-28; `vibeos` contains no captcha or anti-bot gate, and `cantseegravity` implements RFC 7636 OAuth PKCE S256 (`src/providers/csg_oauth.c`) and a device-trust nonce (`src/infra/csg_device_trust.c`) rather than an anti-bot challenge; closing this gap only applies if an anti-bot or age gate is later added to either product.
