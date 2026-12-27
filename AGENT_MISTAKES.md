
## 2026-12-27 | Invented .agy-ring--empty CSS style instead of fixing disabled account usage reporting
- Date: 2026-12-27
- What went wrong: Commit 96d067a added a new solid muted red `.agy-ring--empty` ring style in `patches/antigravity/live.css` and `live.js` instead of fixing the real cause of missing usage rings on disabled accounts.
- Symptom: Master called out the invented ring style and noted disabled accounts still did not report usage.
- Root cause: `accountProxy.js` `getUsageSummary()` filtered out disabled accounts with `.filter((p) => !this.isProfileDisabled(p))`, so disabled accounts never returned live quota groups.
- Fix or rule: Remove `.agy-ring--empty` and reuse existing ring classes; fetch and return live usage for disabled accounts too while excluding them only from pooled routing totals (`mergedGroups` / `mergedModels`).
- Prevention: Fix the underlying data path instead of inventing new CSS classes or visual styles when master reports missing data.

## 2026-12-27 | Voice Reload Queue Fixer hung waiting on node --test without timeout
- Date: 2026-12-27
- What went wrong: Worker 1 (`9c068921-6c0c-48a0-b0df-47930c0db6d1`) breached `maxSilentMs` waiting on a hung `node --test` background task after `multi-window tab-in` failed and left an open handle.
- Symptom: `maxSilentMs`: measured `214700 ms` >= threshold `180000 ms` (task log unchanged at `1086` bytes for `219.0 s`).
- Root cause: Failed test left an open timer/server handle and the `node --test` command had no `timeout` wrapper or `NotificationTimeoutSeconds`.
- Fix or rule: Killed Worker 1 immediately via `manage_subagents{Action: "kill"}` and fixed the test cleanup directly.
- Prevention: Always tear down servers/timers in `finally` or `t.after(...)` and run `node --test` with `timeout 60` (or `NotificationTimeoutSeconds`).
