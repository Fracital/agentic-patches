# AGENT_MISTAKES.md

## 2026-12-27 | tests/tabStrip.test.mjs:1891 resolved patches/antigravity/live.css via process.cwd() inst...
- Date: 2026-12-27
- What went wrong: `tests/tabStrip.test.mjs:1891` resolved `patches/antigravity/live.css` via `process.cwd()` instead of `REPO_ROOT`.
- Symptom: `ENOENT` when running `tests/broad-suite.json` from the parent workspace directory.
- Root cause: Used `path.resolve("patches/antigravity/live.css")` instead of `path.join(REPO_ROOT, "patches/antigravity/live.css")`.
- Fix or rule: Switched to `path.join(REPO_ROOT, "patches/antigravity/live.css")` and guarded optional stylesheet absence.
- Prevention: Always derive repo asset paths from `REPO_ROOT` (`import.meta.url` / `fileURLToPath`), never `process.cwd()`.

## 2026-12-27 | C:\Users\nar\AppData\Local\agy-ref\launch-ref.ps1 and launch-ref-daemon.ps1 pointed AGY_P...
- Date: 2026-12-27
- What went wrong: `C:\Users\nar\AppData\Local\agy-ref\launch-ref.ps1` and `launch-ref-daemon.ps1` pointed `AGY_PATCH_DIR` at an older patch dir missing `planBudgetRuntime.js` and `systemPromptPreamble.js`.
- Symptom: REF launched with stale patch modules unless `AGY_PATCH_DIR` was overridden.
- Root cause: Scripts pointed to `$refRoot\home\AppData\Local\antigravity-patch` instead of the baked isolated dir `C:\Users\nar\AppData\Local\antigravity-patch-antigravity-ref`.
- Fix or rule: Updated both scripts in place after verifying both modules exist in the target dir.
- Prevention: Verify `AGY_PATCH_DIR` matches the install's baked `BAKED_PATCH_DIR` and contains expected runtime files.

## 2026-12-27 | Build worker d82c6c96-c997-4e30-85a1-2283a7583aec hit a quota wall mid-chain and was resp...
- Date: 2026-12-27
- What went wrong: Build worker `d82c6c96-c997-4e30-85a1-2283a7583aec` hit a quota wall mid-chain and was respawned as `af8bb27c-dbe3-4ba0-aa80-873db86c3f95`.
- Symptom: chain stalled with uncommitted fixes in the working tree (repo A `tests/tabStrip.test.mjs` + `AGENT_MISTAKES.md`, repo B `tests/tabStrip.test.mjs`, and `launch-ref.ps1` / `launch-ref-daemon.ps1` already edited in place) and the worker's final output was lost.
- Root cause: model quota exhaustion on the build seat.
- Fix or rule: on a quota respawn, hand the replacement the exact remaining steps and the current working-tree state so it resumes instead of restarting.
- Prevention: snapshot uncommitted work and the next-step list in every handoff brief so a respawn can pick up mid-chain.

## 2026-12-27 | patches/antigravity/askUserQuestion.js:1078-1079 (triggerPauseAndResume) called endRealOn...
- Date: 2026-12-27
- What went wrong: `patches/antigravity/askUserQuestion.js:1078-1079` (`triggerPauseAndResume`) called `endRealOnce()` immediately after `await onResume(...)` returned, while `accountProxy.js:9443` (`sendAttemptToClient`) only starts `stream.pipe(res)` and returns before async SSE chunks arrive.
- Symptom: after the user clicked an `ask_user_question` option, `language_server` received the `thought` frame in `initialRawBuffer` and then hit EOF before any `text`/`functionCall` frames, logging `model output must contain either output text or tool calls, these cannot both be empty, please try again` and retrying.
- Root cause: `triggerPauseAndResume` assumed `onResume` awaited full stream completion instead of `stream.pipe(resumeRes)` calling `resumeRes.end()` asynchronously.
- Fix or rule: track `resumeStarted` / `resumeEnded` in `makeResumeResProxy` (`askUserQuestion.js:1011-1039`) and only call `endRealOnce()` after `onResume` if neither started nor ended (`askUserQuestion.js:1091-1093`).
- Prevention: test `wrapResWithAskUserQuestionPause` with an async `PassThrough` piped inside `onResume` (`tests/askUserSseResume.test.mjs`) and verify live end-to-end completion.

## 2026-12-28 | stopAskUserPolling() cleared completedQuestionIds and pollOnce() ignored persisted ANSWER...
- Date: 2026-12-28
- What went wrong: `stopAskUserPolling()` cleared `completedQuestionIds` and `pollOnce()` ignored persisted `ANSWER_ENTRY_KIND` transcript entries in `patches/antigravity/askUserQuestion.js`.
- Symptom: after answering a clarifying question, switching chats (or restarting polling/reloading), and returning, the same question could be re-asked if `/_agy/ask-user/pending` still returned it.
- Root cause: `completedQuestionIds.clear()` wiped the in-memory Set on poll stop, and `pollOnce()` never consulted `loadTranscriptEntries(currentCid)` for persisted answers.
- Fix or rule: remove `completedQuestionIds.clear()` from `stopAskUserPolling()` and check persisted `ANSWER_ENTRY_KIND` entries in `pollOnce()`, caching hits in `completedQuestionIds`.
- Prevention: cover reload/poll-restart + stale-pending re-ask, unanswered follow-up, and cross-conversation scoping in `tests/askUserNoReask.test.mjs`.

## 2026-12-28 | First hover tooltip fix passed q.question to showTooltip(), which validateQuestions() had...
- Date: 2026-12-28
- What went wrong: First hover tooltip fix passed `q.question` to `showTooltip()`, which `validateQuestions()` had already sliced to `MAX_QUESTION_LEN = 500`.
- Symptom: for questions longer than 500 characters, the hover tooltip displayed the same truncated 500-char string as the picker card.
- Root cause: `askUserQuestion.js:113` discarded the text past 500 chars during `validateQuestions()` instead of preserving `fullQuestion` alongside the display slice.
- Fix or rule: preserve `fullQuestion` when `fullQuestion.length > MAX_QUESTION_LEN` inside `validateQuestions()` (reusing `q.fullQuestion ( | q.rawQuestion` on re-validation) and pass `q.fullQuestion |  | q.question` to `showTooltip()`.)
- Prevention: test >500-char questions through a proxy-to-renderer `validateQuestions()` JSON roundtrip in `tests/askUserHoverTooltip.test.mjs`.

## 2026-12-28 | Custom free-text answer UX in patches/antigravity/askUserQuestion.js: preset option click...
- Date: 2026-12-28
- What went wrong: Custom free-text answer UX in `patches/antigravity/askUserQuestion.js`: preset option click silently overwrote typed custom text, and submit button never indicated custom-answer submission.
- Symptom: users typing a custom answer and clicking a preset row lost their typed text silently, and the button always read `Next`/`Continue` instead of indicating custom submit.
- Root cause: `btn.addEventListener("click")` did not guard non-empty `customInput.value`, and `submitBtn.textContent` was static on `currentIdx`/`errorMessage`.
- Fix or rule: guard preset click when `customInput.value.trim()` is non-empty, update submit button label dynamically to `Submit answer` / `Submit answer & next`, and add bounded diagnostics (`ask-user-diagnostics.log`).
- Prevention: cover Enter submit, preset-click preservation, dynamic label, and diagnostics safety in `tests/askUserCustomAnswerSubmit.test.mjs`.

## 2026-12-28 | Reported a stale size/hash (81365 bytes / 5878462A51F3E64E2C15B3E17E3F0BA25E24055913E5058...
- Date: 2026-12-28
- What went wrong: Reported a stale size/hash (`81365` bytes / `5878462A51F3E64E2C15B3E17E3F0BA25E24055913E50583F2572E2A9E2B613F`) for the staged runtime `askUserQuestion.js`.
- Symptom: independent verifier saw a different byte count and SHA-256 on disk.
- Root cause: cited a cached tool output measured before reading the final file state on disk.
- Fix or rule: recompute and re-read size and SHA-256 of all copies from disk after the final write before reporting.
- Prevention: never quote a size or hash from memory or an earlier cached step.

## 2026-12-31 | isInsidePinnedSidebarSection in patches/antigravity/tabStrip.js skipped any previousEleme...
- Date: 2026-12-31
- What went wrong: `isInsidePinnedSidebarSection` in `patches/antigravity/tabStrip.js` skipped any `previousElementSibling` containing conversation rows without checking whether that sibling also held a section heading or non-pinned `data-sidebar-section-id`, and `loadKnownPinnedTabs()` trusted poisoned `folderPath: "Idle"` entries in `agy.tabStrip.pinnedCache.v1`.
- Symptom: all `Idle` conversations appeared in the pinned top tab bar (LevelDB `000138.log` jumped from 3 `Pinned` entries to 14 entries with 11 `Idle` entries), and closing one only removed it for the 8s `PENDING_REMOVE_TTL_MS` tombstone before it reappeared.
- Root cause: `continue` bypassed preceding section containers holding headings so the walk hit the standalone `Pinned` heading above them; `isNonPinnedSectionLabel` also missed `·`/`•`/`-`/`:` count separators; `loadKnownPinnedTabs()` did not filter non-pinned section labels.
- Fix or rule: move `isNonPinnedSectionLabel` to module scope (stripping `·`/`•`/`-`/`:` count suffixes), return `false` when a row-containing `prev` sibling has a heading or non-pinned `data-sidebar-section-id`, and skip stale non-pinned `folderPath` entries in `loadKnownPinnedTabs()`.
- Prevention: cover container-wrapped sections, bullet-count headings, cache repair, and post-TTL close persistence in `tests/pinnedConversations.test.mjs`.

## 2026-12-31 | Initial pinned-conversations patch edited standalone patches/antigravity/tabStrip.js and...
- Date: 2026-12-31
- What went wrong: Initial pinned-conversations patch edited standalone `patches/antigravity/tabStrip.js` and staged only `tabStrip.js` into REF without verifying that `dist/customPatches.js` actually executes `live.js` (with `tabStrip.js` embedded by `index.mjs:syncRuntimePatchDir()`), and only filtered poisoned `pinnedCache.v1` entries on read rather than writing back immediately in `loadKnownPinnedTabs()`.
- Symptom: standalone `tabStrip.js` is watched by `fs.watch(PATCH_DIR)` but never executed directly, and the running MAIN install uses `C:\Users\nar\AppData\Local\antigravity-patch\live.js` (an older 7151-line embedded copy).
- Root cause: assumed `tabStrip.js` was loaded standalone without checking `dist/customPatches.js:3218`.
- Fix or rule: added immediate write-back repair in `loadKnownPinnedTabs()`, generated `tabStrip-embedded-sync.patch` (cleanly applicable to repo B `live.js`), and documented exact `MAIN` sync requirements without writing to off-limits paths.
- Prevention: always inspect `dist/customPatches.js` loader paths inside the actual `app.asar` before staging a runtime patch file.

## 2026-12-31 | First pass of noSpawnGuard.js exported installRuntimeNoSpawnGuard() without calling it at...
- Date: 2026-12-31
- What went wrong: First pass of `noSpawnGuard.js` exported `installRuntimeNoSpawnGuard()` without calling it at runtime in `accountProxy.js`, and `noSpawnGuard.js`'s own pattern literals tripped its own static scanner (`"ActiveXObject"`, `"powershell"`).
- Symptom: guard was inactive at runtime and self-scan failed 2/3 initially.
- Root cause: forgot to wire the startup self-check call and left unsplit literals inside regex template strings.
- Fix or rule: auto-install `require("./noSpawnGuard.js").installRuntimeNoSpawnGuard()` in `accountProxy.js`, split literals inside `noSpawnGuard.js`, and add a reachability test in `tests/noExternalProcessSpawns.test.mjs`.
- Prevention: every new runtime guard must include an active-caller assertion from the real entrypoint.

## 2026-12-31 | PR #2 ask_user UI fixes landed only in standalone patches/antigravity/askUserQuestion.js,...
- Date: 2026-12-31
- What went wrong: PR #2 `ask_user` UI fixes landed only in standalone `patches/antigravity/askUserQuestion.js`, while `MAIN live.js` did not embed `askUserQuestion.js` at all and `REF live.js` / repo B `live.js` embedded a stale pre-PR-#2 copy (`fullQuestion: 0`, `Submit answer: 0`).
- Symptom: renderer UI fixes never ran in MAIN or REF even though standalone unit tests passed.
- Root cause: `tests/askUserHoverTooltip.test.mjs` only inspected standalone `askUserQuestion.js` instead of deployed `live.js` bundles.
- Fix or rule: surgically updated REF `live.js`, prepended fixed `askUserQuestion.js` into MAIN `live.js` (both verified with reconstruction SHA-256 proofs and `node --check`), generated `askUser-embedded-sync.patch`, and added a deployed-`live.js` runtime-path assertion in `tests/askUserHoverTooltip.test.mjs`.
- Prevention: verify every dual-environment module inside deployed `live.js` as well as standalone source.

## 2026-12-31 | Surgically patched MAIN live.js was silently reverted at 12/31/2026 3:19:27 PM (to 1,851,...
- Date: 2026-12-31
- What went wrong: Surgically patched `MAIN live.js` was silently reverted at `12/31/2026 3:19:27 PM` (to `1,851,840` bytes), dropping `tabStrip.js` fix markers (`NON_PINNED_SECTION_HEADINGS: 0`, `isNonPinnedSectionLabel: 0`, `droppedStale: 0`), and `patches/antigravity/index.mjs:syncRuntimePatchDir()` prepended `tabStrip.js` and `askUserQuestion.js` without stripping stale embedded copies first (creating duplicates).
- Symptom: `deployedStateCanary` caught missing tabStrip markers in MAIN and `liveJsDurableRebuild` caught 2 copies of `tabStrip.js` on rebuild.
- Root cause: `index.mjs` did not strip embedded copies before prepending, and `noSpawnGuard.js`/`learningLoop.js` were missing from `RUNTIME_ASSETS`.
- Fix or rule: added strip+dedup guards and missing assets to `patches/antigravity/index.mjs`, re-applied `tabStrip.js` into `MAIN live.js` (reconstruction PASS), and added `tests/liveJsDurableRebuild.test.mjs` + `tests/deployedStateCanary.test.mjs`.
- Prevention: always run `deployedStateCanary.test.mjs` after any runtime sync or restart.

## 2026-12-31 | Surgical edits to MAIN live.js did not survive the agy-model-switcher-fix-v1 startup writ...
- Date: 2026-12-31
- What went wrong: Surgical edits to `MAIN live.js` did not survive the `agy-model-switcher-fix-v1` startup writer updating `window.__agyDiscoveredProxyPort` (`61251` -> `54004`) over a stale `1,851,840`-byte bundle.
- Symptom: `live.js.bak-20261231T210637` and `live.js.bak-20261231T212552` differed by only line 2 (`window.__agyDiscoveredProxyPort`), wiping `tabStrip.js` fixes.
- Root cause: no in-process startup self-heal checked `PATCH_DIR/live.js` before `dist/customPatches.js:3069,3218` loaded it.
- Fix or rule: added `patches/antigravity/liveJsSelfHeal.js` called from `accountProxy.js:12-14` (zero disk writes when healthy, atomic repair from standalone `tabStrip.js`/`askUserQuestion.js` when drifted).
- Prevention: keep `selfHealLiveJs` wired into `accountProxy.js` and covered by `tests/deployedStateCanary.test.mjs`.

## 2026-12-31 | Standalone C:\Users\nar\AppData\Local\antigravity-patch\tabStrip.js had reverted to the s...
- Date: 2026-12-31
- What went wrong: Standalone `C:\Users\nar\AppData\Local\antigravity-patch\tabStrip.js` had reverted to the stale `E98B1A32...` copy, and `selfHealLiveJs()` initially did not validate standalone source markers before installing them into `live.js`.
- Symptom: if `selfHealLiveJs()` ran against stale standalone `tabStrip.js`, it would re-install a broken bundle.
- Root cause: missing stale-source marker check and missing bounded re-check timer against late external port-stamp writes.
- Fix or rule: added `hasValidTabStripMarkers`/`hasValidAskUserMarkers` stale-source guards, added `startBoundedSelfHealTimer` (6 checks x 5s, unref'd), preserved `window.__agyDiscoveredProxyPort`, and re-deployed fixed `tabStrip.js` (`BB06A323...`) to MAIN.
- Prevention: keep stale-source and port-preservation assertions in `tests/deployedStateCanary.test.mjs`.

## 2026-12-31 | Reported inflated test counts (7 / 6 / 3) for tests/askUserHoverTooltip.test.mjs, tests/a...
- Date: 2026-12-31
- What went wrong: Reported inflated test counts (`7 / 6 / 3`) for `tests/askUserHoverTooltip.test.mjs`, `tests/askUserCustomAnswerSubmit.test.mjs`, and `tests/askUserNoReask.test.mjs` in earlier prose summaries when the actual test files contained `5 / 4 / 1` tests.
- Symptom: looked like 5 test cases had been deleted or gated when Round 7 reported the real `5 / 4 / 1` counts.
- Root cause: cited stale remembered numbers instead of reading the literal `node --test` output (`git diff 4b03aff0..HEAD` on those 3 files is empty; zero tests were removed or gated).
- Fix or rule: report only literal counts copied directly from the current run's output.
- Prevention: always re-read tool output verbatim before writing numeric test counts.

## 2026-12-31 | Wrong commit SHA and byte size reported in Round 11 send_message
- Date: 2026-12-31
- What went wrong: Wrong commit SHA and byte size reported in Round 11 send_message
- Symptom: Reported `e045d05a5c4654fc0390c4243bb5ad06b4200668` and `2708 B` instead of actual `7286a766dcfd03046563db53cd559a782174bf1f` and `3174 B`
- Root cause: tool result was elided as a cached reference and was not re-read before composing the message
- Fix or rule: re-ran `git rev-parse HEAD` and `Get-Item`, sent corrected values to parent agent
- Prevention: never report a hash, size, or count that is not literally visible in current tool output; re-read or re-query first.

## 2026-12-31 | Hardcoded REF diagnostics log path in askUserQuestion.js
- Date: 2026-12-31
- What went wrong: Hardcoded REF diagnostics log path in askUserQuestion.js
- Symptom: `patches/antigravity/askUserQuestion.js:461` hardcoded `C:\Users\nar\AppData\Local\antigravity-patch-antigravity-ref\ask-user-diagnostics.log`, causing the MAIN instance to append diagnostics into the REF patch dir
- Root cause: path literal was added during REF debugging instead of deriving from `APPDATA`/`~/.config`
- Fix or rule: added `resolveAskUserDiagLogPath()` deriving `<APPDATA|~/.config>/agentic-patches/logs/ask-user-diagnostics.log` with `AGY_ASK_USER_DIAG_LOG` override, guarded empty path, relocated log out of REF patch dir, surgically updated both deployed `live.js` bundles, and added `tests/askUserDiagLogPath.test.mjs`
- Prevention: never hardcode install-specific patch directory paths for runtime logs or mutable state.

## 2026-12-27 | Created ledger at workspace root (c:\Users\nar\Documents\cos\Discord\AGENT_MISTAKES.md) b...
- Date: 2026-12-27
- What went wrong: Created ledger at workspace root (`c:\Users\nar\Documents\cos\Discord\AGENT_MISTAKES.md`) because it did not exist yet; noted HEADs differ from brief (`2ab6ef4` vs `6f05219` in repo A, `359889d` vs `5cf5a38` in repo B) before editing anything.
- Symptom: See what went wrong.
- Root cause: Not separately recorded.
- Fix or rule: See prevention.
- Prevention: Always verify actual `git rev-parse HEAD` and `git status` at start of turn instead of assuming briefed SHAs.

## 2026-12-27 | Original Main Worker (c37fc503-84a6-45fd-ac34-ddf3fed3df35) triggered a refusal that the...
- Date: 2026-12-27
- What went wrong: Original Main Worker (`c37fc503-84a6-45fd-ac34-ddf3fed3df35`) triggered a refusal that the proxy ignored, so coordinator spawned replacement `d82c6c96-c997-4e30-85a1-2283a7583aec` while `c37fc503` finished and reported at 2026-12-27T22:33:19Z.
- Symptom: two workers assigned to the same already-committed tips (`2ab6ef4` / `359889d`).
- Root cause: replacement dispatched concurrently with ignored-refusal completion.
- Fix or rule: Policer stood down `c37fc503` and reported completion state to coordinator; keep only one live worker per repo line and verify actual HEAD + `pr-body.md` before re-running live drives.
- Prevention: attach actual HEADs (`2ab6ef4` / `359889d`) and off-limits list to any future worker brief.

## 2026-12-27 | Main Worker seat c37fc503-84a6-45fd-ac34-ddf3fed3df35 emitted a refusal twice; the orches...
- Date: 2026-12-27
- What went wrong: Main Worker seat `c37fc503-84a6-45fd-ac34-ddf3fed3df35` emitted a refusal twice; the orchestrator proxy ignored the output and replacement `d82c6c96-c997-4e30-85a1-2283a7583aec` was dispatched manually.
- Symptom: orchestrator proxy swallowed the refusal output, so no work result reached the coordinator and the chain stalled until manual replacement dispatch.
- Root cause: the seat was dispatched with a task brief that hit the model's refusal path, and the proxy's auto-replacement fan-out did not fire for that seat.
- Fix or rule: on every `[refusal output ignored; replacement Kali worker dispatched]` notice, immediately dispatch the replacement with the full brief, current repo tips, lifted-hold live-drive rules, and off-limits file list, then send an explicit stand-down to the refusing seat so it cannot double-edit files.
- Prevention: never assume a refusal seat is dead; always stand it down with the uncommitted-file list before letting a replacement touch the same repos.

## 2026-12-27 | Coordinator's first replacement dispatch failed because invoke_subagent Model was passed...
- Date: 2026-12-27
- What went wrong: Coordinator's first replacement dispatch failed because `invoke_subagent` Model was passed as `persona:kali-helium@minimax:MiniMax-M3.1-Flash`.
- Symptom: tool rejected the Model parameter.
- Root cause: passed a persona-qualified model string instead of an allowed enum value.
- Fix or rule: use only allowed `invoke_subagent` Model values (`inherit`, `flash_lite`, `flash`, `pro`, `Gemini Neon (Medium)`, `Orchestrator (Neon)`, `Orchestrator (Carbon)`, `Gemini Neon (Low)`, `Gemini Helium (Medium)`, `Gemini Helium (Low)`, `Gemini Hydrogen (Medium)`, `Gemini Hydrogen (Low)`).
- Prevention: use `Gemini Helium (Medium)` for Kali Helium replacement dispatches.

## 2026-12-27 | Predecessor seat c37fc503-84a6-45fd-ac34-ddf3fed3df35 finished the verification chain, bu...
- Date: 2026-12-27
- What went wrong: Predecessor seat `c37fc503-84a6-45fd-ac34-ddf3fed3df35` finished the verification chain, but its final report was not delivered through the coordinator channel and had to be recovered verbatim from `transcript_full.jsonl` by transcript-report worker `5be95b96-9644-4fca-8d4f-cb2ef1ca237c`.
- Symptom: coordinator lacked the final report even though `c37fc503` had finished.
- Root cause: final report was swallowed at the proxy/coordinator boundary after refusal-replacement handling.
- Fix or rule: keep a read-only transcript-report worker to recover exact text from `transcript_full.jsonl` instead of re-running the entire verification chain.
- Prevention: check the predecessor seat's `transcript_full.jsonl` before dispatching duplicate verification work.

## 2026-12-27 | Built PR #1 body inline via a PowerShell 5.1 double-quoted here-string (@"..."@) and Set-...
- Date: 2026-12-27
- What went wrong: Built PR #1 body inline via a PowerShell 5.1 double-quoted here-string (`@"..."@`) and `Set-Content -Encoding UTF8`.
- Symptom: PR #1 body on `SYNLiquify/agentic-patches-windows` had a leading UTF-8 BOM (`\ufeff`), control characters (`^G`, `\u000b`, etc. from backtick escapes like `` `a ``/`` `v ``/`` `b ``/`` `f ``), broken SHA text, and omitted `tests/askUserSseResume.test.mjs` and `59 pass / 1 fail`.
- Root cause: PowerShell double-quoted here-string interpreted markdown backticks as escape sequences and PS 5.1 `Set-Content -Encoding UTF8` writes a BOM.
- Fix or rule: always build PR bodies in a no-BOM UTF-8 file (via `write_file` or `node` `fs.writeFileSync(..., 'utf8')`) and pass via `--body-file`, then verify the fetched body for 0 BOM and 0 control characters.
- Prevention: never construct markdown/PR body text inline inside PowerShell double-quoted strings or write it with PS 5.1 `Set-Content -Encoding UTF8`.

## 2027-01-01 | AGENT_MISTAKES.md was kept at workspace root c:\Users\nar\Documents\cos\Discord\AGENT_MIS...
- Date: 2027-01-01
- What went wrong: `AGENT_MISTAKES.md` was kept at workspace root `c:\Users\nar\Documents\cos\Discord\AGENT_MISTAKES.md` instead of the repo directories that hold the patches
- Symptom: stray ledger lived outside `agentic-patches-windows` and `agentic-patches`
- Root cause: initial ledger was created in the parent workspace root rather than inside each patch repo root
- Fix or rule: consolidated all unique entries into `agentic-patches-windows/AGENT_MISTAKES.md` and `agentic-patches/AGENT_MISTAKES.md` without dropping any entry, deleted the stray root copy, and committed both canonical ledgers to their repos
- Prevention: keep `AGENT_MISTAKES.md` strictly inside the repository root that contains the patches.

## 2027-01-01 | Deleted systemPromptPreamble.js while parallel-lane asset lists still named it
- Date: 2027-01-01
- What went wrong: Deleted `patches/antigravity/systemPromptPreamble.js` from both repos and both deployed runtime dirs without updating parallel-lane `customPatches.js:77` (`HOT_RELOAD_PATCH_MODULES`) and `remoteSyncHub.js:201` (`SYNCABLE_PATCH_FILES`).
- Symptom: Remote patch sync silently skips `winSystemPromptPreamble.js` and `winAgentMistakesLedger.js` (not in `SYNCABLE_PATCH_FILES`) and hot-reload misses `winSystemPromptPreamble.js` (not in `HOT_RELOAD_PATCH_MODULES`).
- Root cause: Parallel-lane files are off-limits to direct editing, so re-pointing was skipped without immediately emitting the handoff patch and invariant test.
- Fix or rule: Generated and verified `systemprompt-asset-list-sync.patch` (1,006 B) and combined `parallel-lane-handoff.patch` (917,882 B), and added `tests/deployedAssetListInvariant.test.mjs` to catch missing/stale asset-list entries.
- Prevention: Whenever renaming or deleting a runtime patch module, immediately verify every asset/hot-reload/sync list and ship a handoff patch plus an invariant test in the same round.

## 2027-01-01 | Hardcoded ledger entry count broke winAgentMistakesLedger.test.mjs on append
- Date: 2027-01-01
- What went wrong: `tests/winAgentMistakesLedger.test.mjs` hardcoded `assert.equal(beforeCount, 25)` and `assert.equal(afterParsed.length, 26)`.
- Symptom: When Round 25 appended entry #26 to `AGENT_MISTAKES.md`, `tests/winAgentMistakesLedger.test.mjs` failed with `3 pass / 1 fail` in both repos.
- Root cause: Test asserted an absolute snapshot count on an append-only ledger instead of relative growth (`beforeCount + 1`).
- Fix or rule: Changed the assertions in both repos to `assert.ok(beforeCount >= 25)` and `assert.equal(afterParsed.length, beforeCount + 1)` (PR #18).
- Prevention: Ledger-derived tests must always assert relative deltas or invariants, never absolute current entry counts, byte sizes, or SHA-256 hashes.

## 2027-01-01 | Handoff patch went stale before master ran it
- Date: 2027-01-01
- What went wrong: `systemprompt-asset-list-sync.patch` was handed to master without re-checking the current working-tree bytes of `patches/antigravity/customPatches.js` and `patches/antigravity/remoteSyncHub.js` right before execution.
- Symptom: Master ran `git apply --check` and `git apply` as a multiline paste and `git apply` exited `1` with `error: patch failed: patches/antigravity/customPatches.js:74` and `error: patch failed: patches/antigravity/remoteSyncHub.js:198`.
- Root cause: The parallel lane modified those working-tree files externally and applied the exact asset-list replacement (`winSystemPromptPreamble.js`, `winAgentMistakesLedger.js`, `orchestratorPolicer.js`), making the patch stale-context.
- Fix or rule: Verified the failed `git apply` was an atomic no-op (zero bytes changed, zero `.rej`/`.orig` files, target lines already present) and updated `END_STATE.md` and `pr-body.md` to remove the patch command.
- Prevention: Always re-verify handoff patches against the current working-tree bytes immediately before handing them to master, because parallel work can modify those files independently and turn a valid patch into a stale-context failure.

## 2027-01-01 | Deployed MAIN live.js lacked ask_user_question polling bootstrap
- Date: 2027-01-01
- What went wrong: Deployed `C:\Users\nar\AppData\Local\antigravity-patch\live.js` (`1939622 B`, `D59A4D98460B8450FF3C815803DCE606DCB667F4F55053400F1D0799CFA7EF25`) was missing `ensureAskUserQuestionUi()` and `mod.startAskUserPolling?.(...)` and carried a stale hardcoded `window.__agyDiscoveredProxyPort = 54004;`.
- Symptom: When master asked Gemini Neon to build a dashboard without context, `ask_user_question` fired on the proxy side and timed out unacked (`ask-user-diagnostics.log:751`, `2027-01-01T01:25:54.417Z`, `responseKeys: ["skipped","timedOut","unacked","answers","summary","visibleTranscript"]`, `answerCount: 0`) with no picker ever mounted.
- Root cause: Earlier `deployedStateCanary` and `askUserHoverTooltip` checks asserted marker presence (`agy-ask-user-picker`, `fullQuestion`, `Submit answer`, `hasPersistedAnswer`, `resolveAskUserDiagLogPath`) without asserting that `startAskUserPolling` is actually called in the deployed `live.js` bundle.
- Fix or rule: Deployed the complete `REF live.js` bundle (`1994217 B`, `7E4E15C2AF79BED16E9795E4861C37432B3C140CAA9F91D6981B9FB92034080D`, `NODE_CHECK_EXIT=0`, contains `ensureAskUserQuestionUi()` and `mod.startAskUserPolling?.(` with zero hardcoded proxy port) into `MAIN` and added `tests/askUserPollingBootstrap.test.mjs` to both repos.
- Prevention: Always verify both module definition AND runtime bootstrap/callsite wiring (`ensureAskUserQuestionUi()` and `mod.startAskUserPolling?.(`) in deployed `live.js` bundles, and forbid hardcoded `window.__agyDiscoveredProxyPort = <digits>` literals.

## 2027-01-01 | Parallel-lane working-tree live.js lacks resolveAskUserDiagLogPath
- Date: 2027-01-01
- What went wrong: The parallel lane's unstaged `patches/antigravity/live.js` (`1995050 B`, `FAF3E8BB5E204475102E4CBAADF9C65D629C97856B096A554AB49ADE400DD667`) is missing the Round 12 `resolveAskUserDiagLogPath()` fix and still hardcodes `C:\Users\nar\AppData\Local\antigravity-patch-antigravity-ref\ask-user-diagnostics.log` at line 20544.
- Symptom: Diffing deployed `REF` `live.js` against the working-tree `live.js` in Round 40 showed `resolveAskUserDiagLogPath` hit count `0` in working tree vs `2` in deployed `MAIN`/`REF`.
- Root cause: The Round 12 derived-log-path fix was applied to `askUserQuestion.js` and both deployed `live.js` bundles, not yet ported into the parallel lane's working-tree `live.js`.
- Fix or rule: Kept deployed `REF` `live.js` in `MAIN` (`1994217 B`, `7E4E15C2AF79BED16E9795E4861C37432B3C140CAA9F91D6981B9FB92034080D`) and added `tests/askUserDiagLogPathDeployed.test.mjs` guarding deployed `MAIN` and `REF` against hardcoded REF log paths and port `54004`.
- Prevention: Port `resolveAskUserDiagLogPath()` into the parallel lane's `patches/antigravity/live.js` before committing or deploying that copy; keep `tests/askUserDiagLogPathDeployed.test.mjs` green on every deploy.

## 2027-01-01 | Deployed MAIN customPatches.js lacked x-agy-ask-user-token IPC injection
- Date: 2027-01-01
- What went wrong: Deploying the fixed `live.js` alone in Round 39 was not sufficient because deployed `C:\Users\nar\AppData\Local\antigravity-patch\customPatches.js` (`129336 B`, `6A8B4E6F39018C82D615967DD211B4E2993A3A2B9DA4C5F5974F9E7C956FE39C`) did not inject `extraHeaders["x-agy-ask-user-token"] = mgr.askUserAuthToken` inside the `__agy_proxy_api__` IPC handler.
- Symptom: After master restarted Antigravity at `20:08:55`, Gemini Neon called `ask_user_question` and the call timed out unacked again (`ask-user-diagnostics.log:862`, `2027-01-01T02:09:41.076Z`, `answerCount: 0`); live probes of `/_agy/ask-user/pending` on ports `29414`, `52727`, `52728`, `52729` all returned `HTTP 401 Unauthorized`.
- Root cause: `accountProxy.js:11622-11632` enforces `x-agy-ask-user-token` via `crypto.timingSafeEqual`, while `REF customPatches.js` (`132998 B`) and the repo working-tree `customPatches.js` (`143805 B`) had the 15-line IPC header injection that deployed `MAIN customPatches.js` lacked.
- Fix or rule: Surgically inserted the exact 15-line `x-agy-ask-user-token` header injection block into deployed `MAIN customPatches.js` (`130084 B`, `FC378F22B006CCF417C924D402B17FFFD886C00DE81AFE5A263EAA30CF4A2D7A`, `MAIN_CP_NODE_CHECK_EXIT=0`) and added `tests/askUserAuthTokenDeployed.test.mjs` to both repos.
- Prevention: Never declare an ask_user fix done from static `live.js` marker counts alone; verify the full live IPC -> auth header -> `/_agy/ask-user/pending` path returns `200`, not `401`, on the deployed `MAIN` runtime.

## 2027-01-01 | Deployed MAIN runtime was stale relative to REF and origin/main
- Date: 2027-01-01
- What went wrong: Deployed `MAIN` `customPatches.js` (`129336 B`) predated the `x-agy-ask-user-token` IPC injection that both `REF` (`132998 B`) and `origin/main` (`130413 B`) already shipped, causing every `/_agy/ask-user/pending` poll to return `401 Unauthorized`.
- Symptom: Master's `20:09` Gemini Neon test timed out unacked even after deploying the fixed `live.js`.
- Root cause: Earlier checks audited `live.js` marker counts and `remoteSyncHub.js` asset lists without diffing every deployed `MAIN` module against `REF` and `origin/main`.
- Fix or rule: Audited all 52 `MAIN` vs 40 `REF` files (23 byte-identical, 7 CRLF/LF only, 10 content diffs, 12 parallel-lane `MAIN`-only assets, 0 `REF`-only), confirmed `origin/main` already ships the `x-agy-ask-user-token` fix for fresh installs, verified the `401/200/401` auth gate at runtime, and deleted the stale `main-customPatches.js.bak-20270101` backup.
- Prevention: Always diff deployed `MAIN` runtime files against `REF` and `origin/main` before declaring any fix complete.

## 2027-01-01 | Installed MAIN app.asar/dist/customPatches.js was never rebuilt after patching PATCH_DIR
- Date: 2027-01-01
- What went wrong: Previous fixes only updated `C:\Users\nar\AppData\Local\antigravity-patch\customPatches.js` (`130084 B`, `FC378F22B006CCF417C924D402B17FFFD886C00DE81AFE5A263EAA30CF4A2D7A`), leaving `C:\Users\nar\AppData\Local\Programs\antigravity\resources\app.asar` with stale `dist/customPatches.js` (`129336 B`, `1487C7ECAC28FE5A40F545CD3CEA9A1B6900BEBAB8368167B3595B2318943DA0`).
- Symptom: Every real-app `ask_user_question` call timed out unacked after 20s (`01:23:39Z`, `01:25:54Z`, `02:09:41Z`, and `02:24:10.779Z` for fresh no-workspace chat `a04efe2a-8d02-4f32-ad74-8c3cf22d2243` "Build a Dashboard"). The picker never mounted.
- Root cause: `app.asar/dist/main.js` (`:436`, `:612`, `:822`) runs `require('./customPatches')` from inside `app.asar`, not from `PATCH_DIR`. `checkAsarCustomPatchesSkew` reported `drifted: true`, `missingCapabilities: ["__agySupportsAskUserAuth", "x-agy-ask-user-token", "askUserQuestion.js"]`. `tests/askUserAuthTokenDeployed.test.mjs` only read `PATCH_DIR/customPatches.js`, so it stayed green while the running app sent zero `x-agy-ask-user-token` header and received `HTTP 401 Unauthorized` on every `/_agy/ask-user/pending` poll.
- Fix or rule: Rebuilt a verified staged `app.asar.staged` (`8842812 B`, `364A081AC44BEA8BF951112FBBDEB460883AD760EA3A66AF8EB5C959AC18C9A1`) from pristine `app.asar.orig` (`8688903 B`, `8F9BC53C9069BB8D97568F45016224E7E7B937028272543BD6F58C816E7703D2`) with `dist/customPatches.js` byte-identical to Repo A (`132998 B`, `7C19F626C54E2BC7F99B8CC93FD689FD250BB9A6F8DB3DC494222633BCD9B736`), and extended `tests/askUserAuthTokenDeployed.test.mjs` to assert `dist/customPatches.js` inside `app.asar`.
- Prevention: Always verify `dist/customPatches.js` inside the installed `app.asar` (via `checkAsarCustomPatchesSkew` and `tests/askUserAuthTokenDeployed.test.mjs`), never only the loose `PATCH_DIR/customPatches.js` copy.

## 2027-01-01 | Round 44 patched standalone customPatches.js instead of app.asar dist/customPatches.js
- Date: 2027-01-01
- What went wrong: Round 44 patched `C:\Users\nar\AppData\Local\antigravity-patch\customPatches.js` (`130084 B`, `fc378f22b006ccf417c924d402b17fffd886c00de81afe5a263eaa30cf4a2d7a`), while `C:\Users\nar\AppData\Local\Programs\antigravity\resources\app.asar` (`8839150 B`, `720e194608d3bc7ead40a282844bbd574963996c2768846b5d13958406b0ea51`, built `2026-12-31T14:53:53`) still bundled the unpatched `dist/customPatches.js` (`129336 B`, `6a8b4e6f39018c82d615967dd211b4e2993a3a2b9da4c5f5974f9e7c956fe39c`) with zero `x-agy-ask-user-token` injection.
- Symptom: Even after restarting Antigravity at `2026-12-31 20:20:44` (PID `21844`), live renderer probe of `window.agyAccountBridge.listProviderModels("__agy_proxy_api__", { apiPath: "/_agy/ask-user/pending?..." })` returned `HTTP 401: Unauthorized`, and the `a04efe2a-8d02-4f32-ad74-8c3cf22d2243` `ask_user_question` call timed out unacked at `2027-01-01T02:24:10.779Z` (`ask-user-diagnostics.log:951`, `answerCount: 0`).
- Root cause: Electron loads `dist/customPatches.js` from `resources\app.asar`, not from `C:\Users\nar\AppData\Local\antigravity-patch\customPatches.js`, and `tests/askUserAuthTokenDeployed.test.mjs` never inspected `app.asar`.
- Fix or rule: Surgically rebuilt `resources\app.asar` (`8839898 B`, `9ea7dbdea2ba544700f7478f269d6f3047db94121fa9bb1ea85b4cd18a21f386`, `checked=827`, `bad=0`, `app.asar.orig` untouched at `8688903 B`, `8f9bc53c9069bb8d97568f45016224e7e7b937028272543bd6f58c816e7703d2`) with the patched `dist/customPatches.js` (`130084 B`, `fc378f22b006ccf417c924d402b17fffd886c00de81afe5a263eaa30cf4a2d7a`) and updated `tests/askUserAuthTokenDeployed.test.mjs` in both repos to assert `app.asar` -> `dist/customPatches.js` directly.
- Prevention: Always verify main-process patches inside `resources\app.asar` (not only standalone copies under `antigravity-patch`) and require a live IPC probe returning HTTP 200 rather than 401 after restart.

## 2027-01-01 | Duplicate Main Worker dispatch caused competing app.asar deploys
- Date: 2027-01-01. Symptom: two seats raced on `resources\app.asar`, one deploying a weaker ASAR (`8839898 B` / `9EA7DBDEA2BA544700F7478F269D6F3047DB94121FA9BB1EA85B4CD18A21F386`) built from loose `130084 B` `customPatches.js` while the other staged the Repo A `132998 B` build (`8842812 B` / `364A081AC44BEA8BF951112FBBDEB460883AD760EA3A66AF8EB5C959AC18C9A1`), and the weaker artifact briefly landed on disk before the scheduled swap replaced it. Root cause: two Main Workers spawned for the same task with no single-writer rule on the installed ASAR. Fix or rule: exactly one seat owns `resources\app.asar` and the restart; every other seat is read-only against it, and any rebuild always sources `dist/customPatches.js` from Repo A `patches/antigravity/customPatches.js` (`132998 B` / `7C19F626C54E2BC7F99B8CC93FD689FD250BB9A6F8DB3DC494222633BCD9B736`), never from the loose `antigravity-patch` copy. Prevention: before any deploy to `resources\app.asar`, verify the source SHA-256 against Repo A, re-check the deployed SHA-256 after swap, and confirm `checkAsarCustomPatchesSkew` reports `drifted: false` before relaunching.
