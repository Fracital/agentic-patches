---
trigger: always_on
description: Mandatory quality, performance, viewport alignment, chrome parity, and verification gates for vibeOS, vibeDOS, and vibeBox changes.
---
# vibeOS quality gates

These rules apply whenever working in `/home/dev/src/vibeos` or modifying vibeDOS, vibeBox, `vibe-dev`, `vibe-cpu`, `vibe-box`, `src/dom/vibebox`, or Windows snapshots.

## 1. Exact 1:1 launch window-to-guest viewport alignment

- Never guess window chrome heights or borders (no hardcoded `30 + 24 + 24` style math when DOM elements exist). Measure actual rendered chrome dimensions (`getBoundingClientRect()`) before sizing the outer VM window.
- Never hardcode a universal initial resolution (such as `1280x720`) for presets that cannot attain it. Planar VGA guests (`win203`, `win30`) are capped at `MAX_PLANAR_WIDTH = 1008` and `MAX_PLANAR_BYTES = 64_512`; fixed-resolution guests (`win101`, `win95`, `win98`, `winme`, `winnt31`, `winnt35`) open at their exact native snapshot resolution.
- Pre-reveal resize gate: keep the boot/resume cover active until the initial display resize finishes (or reaches a tight timeout) so the user never sees a stretched, letterboxed, or unaligned framebuffer flash before the first mode switch lands.
- When `computeGuestCanvasFit` snaps to 1:1 pixels, preserve exact aspect ratio and do not stretch dynamic guests beyond the documented alignment slack (`<= 8` px width, `<= 4` px height).

## 2. Per-edition pixel-parity window chrome

- Cross-era chrome leakage is prohibited. Any host-rendered overlay window inside a VM viewport (such as `src/dom/vibebox/inVmAppHost.ts`) must read the VM edition/preset (`data-era`) and apply that edition's authentic borders, titlebar height, active/inactive colors, caption button glyphs, font family, corner radii, and icon presence/absence.
- Never render Win95 beveled `#c0c0c0` frames or `[x]` close glyphs inside Windows 1.01, 2.03, 3.0, 3.1, XP, 7, 8.1, 10, or 11.
- Reuse exact numeric constants from `rust/crates/vibe-box/src/win_exact_metrics.rs` (`SystemNonClientMetrics::for_edition`) rather than inventing new sizes.
- Activate the `vibeos-pixel-parity` skill before changing window chrome, overlays, taskbars, or caption controls.

## 3. Performance budgets

- Native `--interp` resize stall must stay under 100 ms on XP, NT 4.0, Win 9x, and Win 3.x presets. If a resize exceeds budget, fix execution pacing or mode-table resolution before shipping.
- Do not add uncached full-RAM scans to idle, frame-present, cursor-move, or resize hot paths. Any necessary physical address discovery must run at most once and be cached (with validation) or moved to a snapshot sidecar/guest driver.
- Keep active resize execution bounded; never leave a guest in a multi-second wedged `in_flight` state. Restore all patched bytes and traps cleanly on timeout or error.

## 4. Zero silent failures and mandatory verification

- Zero silent crashes, GPFs, BSODs, or dropped `#GP(0)` port writes. Co-exec launchers (port `0x051B`) must never silently fail without logging and surfacing diagnostics.
- Do not declare a visual, resize, cursor, or app-launch fix complete based solely on compilation or unit tests. Before reporting done:
  1. Confirm which `vibebox` binary is executed (prefer `/home/dev/.cache/vibeos-cargo-target/release/vibebox` when newer than `/home/dev/.local/bin/vibebox` or `/usr/local/bin/vibebox`).
  2. Run `node tooling/vibebox-audit-matrix.mjs` across the affected presets (and at least one sibling preset from the same era).
  3. Inspect the resulting PNG screenshots visually for exact chrome era match, PNG dimensions, absence of blank/black/BSOD frames, and absence of duplicate/phantom cursors.
  4. When snapshots are rebaked or modified, run with `--check-games-group` to verify no duplicate `VGAMES.GRP` alongside `GAMES.GRP` and that SkiFree is present where expected.
  5. Clean up ephemeral PNGs and scratch files under `~/.cache/vibebox/snapshots/ephemeral/` after verification.
- Never commit, push, or edit `README.md` without explicit authorization from the maintainer.

## 5. Zero native browser context menu leakage

- Every OS surface, VM viewport, overlay window, titlebar, taskbar, and desktop must call `ev.preventDefault()` on `contextmenu` and show only era-authentic system or context menus.
- Never call `ev.stopPropagation()` on `contextmenu` without `ev.preventDefault()`. (Regression caught 2026-12-18: right-clicking an overlay titlebar over DOOM popped up the browser context menu because `inVmAppHost.ts` `stopGuestEventBleed()` only stopped propagation.)

## 6. Input isolation and focus ownership

- Whenever an overlay or hosted app window opens inside a VM, capture-phase VM keyboard, paste, and pointer listeners must yield while an overlay window is active (`isInsideInVmOverlay` / `hasActiveInVmOverlay`).
- Overlay wrappers must not call `stopPropagation()` on `keydown`, `keyup`, `pointermove`, `pointerup`, `mousemove`, or `mouseup`, which breaks `window`/`document`-level app input handlers.
- `focusWindow()` must focus the app's interactive surface (`canvas[tabindex]`, `iframe`, `input`, `textarea`) and must not steal focus onto the wrapper `root` during `pointerdown` inside `contentEl`.
- Clicking back on the VM desktop canvas must deactivate active overlays and return keyboard focus to the guest VM.

## 7. Never build fake apps

- Never build, mock, stub, or invent a fake app, fake shell, fake desktop, fake viewport, or placeholder UI for any program (Roblox Player, Roblox Studio, Windows apps, IDEs, browsers, or anything else).
- Always run the real binary through the real guest OS or real compatibility layer (`vibe-win` / `vibe-kernel` / `vibebox` PE execution).
- If a real binary is not staged or fails on missing DLLs/imports/APIs, report the exact missing binary or exact missing DLLs/imports instead of faking a substitute.
