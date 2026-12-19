import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const LIVE_JS_PATH = path.resolve("/home/dev/src/agentic-patches/patches/antigravity/live.js");
const LIVE_CSS_PATH = path.resolve("/home/dev/src/agentic-patches/patches/antigravity/live.css");

function loadAccountMetaHelpers({ latestStatus = null, latestUsage = null, latestConfig = null, isProfileActive = (p) => Boolean(p?.active) } = {}) {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const start = src.indexOf("// agy-account-meta-helpers:start");
  const end = src.indexOf("// agy-account-meta-helpers:end");
  assert.ok(start > 0 && end > start, "account meta helper markers present in live.js");
  return new Function(
    "latestStatus",
    "latestUsage",
    "latestConfig",
    "isProfileActive",
    `${src.slice(start, end)}\nreturn { getPlanBucketKey, getProfilePlanLabel, getActiveAccountPlanLabel, getProfileNickname, getProfileDisplayLabel };`
  )(latestStatus, latestUsage, latestConfig, isProfileActive);
}

function extractFunctionBody(src, name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `found function ${name}`);
  const nextFn = src.indexOf("\n  function ", start + 1);
  return nextFn > start ? src.slice(start, nextFn) : src.slice(start);
}

test("account menu CSS defines plan column grid without avatar slot and theme-safe styles", () => {
  const css = fs.readFileSync(LIVE_CSS_PATH, "utf8");
  assert.doesNotMatch(css, /\u2014|\u2013|[\u2018\u2019\u201C\u201D]/);
  assert.match(css, /#agy-account-menu\s*\{[^}]*min-width:\s*248px;[^}]*max-width:\s*290px;/s);
  assert.match(css, /\.agy-menu-item\s*\{/);
  assert.match(css, /\.agy-menu-weekly-rings\s*\{/);
  assert.match(css, /\.agy-menu-submenu\s*\{/);
  assert.match(
    css,
    /\.agy-acct-head,\s*\.agy-acct-row\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+70px\s+auto\s+34px\s+28px;/s
  );
  assert.match(css, /\.agy-acct-head-lead\s*\{[^}]*grid-column:\s*1\s*\/\s*2;/s);
  assert.match(css, /\.agy-acct-head\s*\{[^}]*position:\s*sticky;/s);
  for (const selector of [
    ".agy-acct-head-plan",
    ".agy-acct-plan",
    ".agy-menu-identity",
    ".agy-menu-plan",
    ".agy-acct-name-line",
    ".agy-acct-edit-btn",
    ".agy-acct-nick-input",
    "--agy-plan-ultra",
    "--agy-plan-pro",
    "--agy-plan-max",
    "--agy-plan-enterprise",
    "--agy-plan-standard",
  ]) {
    assert.ok(css.includes(selector), `live.css includes ${selector}`);
  }
  for (const tier of ["ultra", "pro", "max", "enterprise", "standard", "free", "unknown"]) {
    assert.ok(css.includes(`.agy-acct-plan[data-plan="${tier}"]`), `live.css styles tier ${tier}`);
  }
  assert.match(css, /html\.agy-theme-light #agy-account-menu[\s\S]*--agy-plan-ultra:/);
  assert.match(css, /html\.agy-theme-light \.agy-acct-nick-input/);
});

test("buildAccountRow omits avatar, adds Plan cell, and keeps sidebar avatar intact", () => {
  const js = fs.readFileSync(LIVE_JS_PATH, "utf8");
  assert.doesNotMatch(js, /\u2014|\u2013|[\u2018\u2019\u201C\u201D]/);

  const rowBody = extractFunctionBody(js, "buildAccountRow");
  assert.ok(!rowBody.includes("buildProfileAvatarEl"), "buildAccountRow must not append row avatars");
  const metaIdx = rowBody.indexOf("row.appendChild(meta);");
  const planIdx = rowBody.indexOf("row.appendChild(planEl);");
  const ringsIdx = rowBody.indexOf("row.appendChild(rings);");
  assert.ok(metaIdx > 0 && planIdx > metaIdx && ringsIdx > planIdx, "plan cell sits between meta and rings");
  assert.match(rowBody, /planEl\.className = "agy-acct-plan"/);
  assert.match(rowBody, /planEl\.dataset\.plan = planKey/);
  assert.match(rowBody, /planLabel \? `\\u00b7 \$\{planLabel\}` : "-"/);

  const sidebarBody = extractFunctionBody(js, "buildSidebarProfileBar");
  assert.ok(sidebarBody.includes("agy-sidebar-profile-avatar"), "sidebar profile bar keeps its avatar");
  assert.ok(sidebarBody.includes("getActiveAccountPlanLabel()"), "sidebar profile bar renders dynamic plan");

  const updateSidebarBody = extractFunctionBody(js, "updateSidebarProfileBarContent");
  assert.ok(updateSidebarBody.includes(".agy-sidebar-profile-plan"), "updateSidebarProfileBarContent updates plan element");
  assert.ok(updateSidebarBody.includes("getActiveAccountPlanLabel()"), "updateSidebarProfileBarContent uses active plan helper");
  assert.match(updateSidebarBody, /bar\.setAttribute\("aria-label",\s*`\$\{displayName\} \\u00b7 \$\{planLabel\} account menu`\)/);
});

test("buildAccountHeaderRow orders Account, Plan, rings, On, and delete columns", () => {
  const js = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const headBody = extractFunctionBody(js, "buildAccountHeaderRow");
  const leadIdx = headBody.indexOf("head.appendChild(lead);");
  const planIdx = headBody.indexOf("head.appendChild(planHead);");
  const ringsIdx = headBody.indexOf("head.appendChild(rings);");
  const tailIdx = headBody.indexOf("head.appendChild(tail);");
  const delIdx = headBody.indexOf("head.appendChild(del);");
  assert.ok(leadIdx > 0 && planIdx > leadIdx && ringsIdx > planIdx && tailIdx > ringsIdx && delIdx > tailIdx);
  assert.match(headBody, /planHead\.className = "agy-acct-head-plan"/);
  assert.match(headBody, /planHead\.textContent = "Plan"/);
});

test("account menu renders compact vertical list with Gemini weekly rings, Multi-Monitor submenu, and Settings", () => {
  const js = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const menuBody = extractFunctionBody(js, "renderMenu");
  assert.ok(menuBody.includes('menuHead.className = "agy-menu-compact-head"'));
  assert.ok(menuBody.includes('headerLabel.className = "agy-menu-title"'));
  assert.ok(menuBody.includes('planEl.className = "agy-menu-plan"'));
  assert.ok(menuBody.includes("planEl.dataset.plan = getPlanBucketKey(activePlan)"));
  assert.ok(menuBody.includes("planEl.textContent = `\\u00b7 ${activePlan}`"));
  assert.ok(menuBody.includes('c.id === "gemini-weekly"'));
  assert.ok(menuBody.includes("if (frac === null || frac <= 0) continue;"));
  assert.ok(menuBody.includes('mkSubmenuWrap("Multi-Monitor"'));
  assert.ok(menuBody.includes('mkSubmenuWrap("Tabs & Sidebar"'));
  assert.ok(menuBody.includes('mkItemBtn("Browser Tabs (Pinned)"'));
  assert.ok(menuBody.includes('mkItemBtn("Sidebar"'));
  assert.ok(menuBody.includes('mkItemBtn("Settings"'));
  assert.ok(menuBody.includes('mkItemBtn("SSH / Remote"'));
  assert.ok(menuBody.includes("openSubmenuKey"));
  assert.ok(menuBody.includes("submenuCloseTimer"));
  assert.ok(js.includes("function handleProfileTriggerClick("));
  assert.ok(js.includes("closest(`#${SIDEBAR_PROFILE_BAR_ID}, .agy-tabstrip-profile`)"));
  const css = fs.readFileSync(LIVE_CSS_PATH, "utf8");
  assert.ok(css.includes(".agy-menu-submenu::before"));
  assert.ok(css.includes(".agy-menu-submenu[data-side=\"left\"]::before"));
  assert.ok(css.includes(".agy-menu-item-wrap:focus-within > .agy-menu-submenu"));
  assert.ok(css.includes(".agy-tabstrip-profile *"));
  assert.ok(css.includes("#agy-sidebar-context-menu.agy-ctx-menu"));
});

test("editable nickname controls wire inline input with double-submit guard and bridge fallback", () => {
  const js = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const rowBody = extractFunctionBody(js, "buildAccountRow");
  assert.ok(rowBody.includes("agy-acct-name-line"));
  assert.ok(rowBody.includes("agy-acct-edit-btn"));
  assert.ok(rowBody.includes('editBtn.setAttribute("aria-label", "Edit nickname")'));
  assert.ok(rowBody.includes("agy-acct-nick-input"));
  assert.ok(rowBody.includes('input.placeholder = "Nickname (empty to reset)"'));
  assert.ok(rowBody.includes("input.maxLength = 64"));
  assert.ok(rowBody.includes('emailEl.addEventListener("dblclick"'));
  assert.ok(rowBody.includes("if (finished) return;"), "commit and cancel guard against double submit on blur");
  assert.ok(rowBody.includes('if (ev.key === "Enter")'));
  assert.ok(rowBody.includes('else if (ev.key === "Escape")'));
  assert.ok(rowBody.includes('input.addEventListener("blur"'));
  assert.ok(rowBody.includes("saveProfileNicknameFromUi(profile, next, opts)"));
  assert.ok(rowBody.includes('if (row.dataset.editing === "true") return;'), "row click skips switching while editing");

  const saveBody = extractFunctionBody(js, "saveProfileNicknameFromUi");
  const setIdx = saveBody.indexOf("bridge?.setNickname");
  const switchIdx = saveBody.indexOf("bridge?.switchProfile");
  const cfgIdx = saveBody.indexOf("bridge?.saveConfig");
  assert.ok(setIdx > 0 && switchIdx > setIdx && cfgIdx > switchIdx, "nickname persistence fallback order");
  assert.match(saveBody, /\.trim\(\)\.slice\(0,\s*64\)/);
});

test("account meta helpers resolve plans, nicknames, and display labels", () => {
  const helpers = loadAccountMetaHelpers({
    latestStatus: {
      activePlan: "Pro",
      profiles: [
        { name: "acct-1", email: "one@example.com", active: true, plan: "Ultra", nickname: "Main" },
        { name: "acct-2", email: "Two@Example.com", active: false },
        { name: "acct-3", email: "three@example.com", active: false },
        { name: "acct-4", active: false },
      ],
    },
    latestUsage: {
      accounts: [
        { name: "acct-2", plan: "Max" },
        { name: "other", email: "three@example.com", plan: "Free" },
      ],
    },
    latestConfig: {
      accountNicknames: {
        "acct-2": "Backup",
        "three@example.com": "Throwaway",
      },
    },
  });

  assert.equal(helpers.getPlanBucketKey("Ultra"), "ultra");
  assert.equal(helpers.getPlanBucketKey("Google AI Ultra"), "ultra");
  assert.equal(helpers.getPlanBucketKey("Pro"), "pro");
  assert.equal(helpers.getPlanBucketKey("Max"), "max");
  assert.equal(helpers.getPlanBucketKey("Standard"), "standard");
  assert.equal(helpers.getPlanBucketKey("Enterprise"), "enterprise");
  assert.equal(helpers.getPlanBucketKey("Free"), "free");
  assert.equal(helpers.getPlanBucketKey("MysteryTier"), "unknown");
  assert.equal(helpers.getPlanBucketKey(null), "unknown");

  assert.equal(helpers.getProfilePlanLabel({ name: "acct-1", plan: "Ultra" }), "Ultra");
  assert.equal(helpers.getProfilePlanLabel({ name: "acct-2", email: "Two@Example.com" }), "Max");
  assert.equal(helpers.getProfilePlanLabel({ name: "acct-3", email: "three@example.com" }), "Free");
  assert.equal(helpers.getProfilePlanLabel({ name: "acct-4" }), null);

  assert.equal(helpers.getActiveAccountPlanLabel(), "Pro");

  assert.equal(helpers.getProfileNickname({ name: "acct-1", email: "one@example.com", nickname: "Main" }), "Main");
  assert.equal(helpers.getProfileNickname({ name: "acct-2", email: "Two@Example.com" }), "Backup");
  assert.equal(helpers.getProfileNickname({ name: "acct-3", email: "THREE@example.com" }), "Throwaway");
  assert.equal(helpers.getProfileNickname({ name: "acct-4" }), "");

  assert.equal(helpers.getProfileDisplayLabel({ name: "acct-1", email: "one@example.com", nickname: "Main" }), "Main");
  assert.equal(helpers.getProfileDisplayLabel({ name: "acct-2", email: "Two@Example.com" }), "Backup");
  assert.equal(helpers.getProfileDisplayLabel({ name: "acct-plain", email: "plain@example.com" }), "plain@example.com");
  assert.equal(helpers.getProfileDisplayLabel({ name: "acct-only-name" }), "acct-only-name");

  const fallbackActive = loadAccountMetaHelpers({
    latestStatus: { profiles: [{ name: "acct-1", email: "one@example.com", active: true, plan: "Enterprise" }] },
  });
  assert.equal(fallbackActive.getActiveAccountPlanLabel(), "Enterprise");

  const defaultActive = loadAccountMetaHelpers({});
  assert.equal(defaultActive.getActiveAccountPlanLabel(), "Ultra");
});

test("submenu placement flips away from viewport edges and clamps vertically", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const start = src.indexOf("// agy-submenu-placement:start");
  const end = src.indexOf("// agy-submenu-placement:end");
  assert.ok(start > 0 && end > start, "submenu placement helper markers present in live.js");
  const computeSubmenuPlacement = new Function(`${src.slice(start, end)}\nreturn computeSubmenuPlacement;`)();

  // Right-edge menu (e.g. top-right profile trigger) flips left.
  const rightEdge = computeSubmenuPlacement({
    menuRect: { left: 990, right: 1268, top: 44, bottom: 260 },
    wrapRect: { top: 120 },
    subWidth: 236,
    subHeight: 200,
    viewportWidth: 1280,
    viewportHeight: 800,
  });
  assert.equal(rightEdge.side, "left");
  assert.equal(rightEdge.top, -6);

  // Left-edge menu near bottom (e.g. bottom-left sidebar trigger) opens right and shifts up.
  const bottomLeft = computeSubmenuPlacement({
    menuRect: { left: 12, right: 272, top: 520, bottom: 780 },
    wrapRect: { top: 680 },
    subWidth: 236,
    subHeight: 220,
    viewportWidth: 1280,
    viewportHeight: 800,
  });
  assert.equal(bottomLeft.side, "right");
  assert.ok(680 + bottomLeft.top + 220 <= 800 - 12);

  // Narrow viewport where neither side fully fits picks whichever side has more space.
  const narrowLeftWins = computeSubmenuPlacement({
    menuRect: { left: 180, right: 440, top: 100, bottom: 300 },
    wrapRect: { top: 150 },
    subWidth: 260,
    subHeight: 180,
    viewportWidth: 500,
    viewportHeight: 600,
  });
  assert.equal(narrowLeftWins.side, "left");

  const narrowRightWins = computeSubmenuPlacement({
    menuRect: { left: 40, right: 300, top: 100, bottom: 300 },
    wrapRect: { top: 150 },
    subWidth: 260,
    subHeight: 180,
    viewportWidth: 500,
    viewportHeight: 600,
  });
  assert.equal(narrowRightWins.side, "right");

  // live.js initializes submenu side from menu.dataset.subSide and repositions on open/click/focusin.
  assert.match(src, /sub\.dataset\.side\s*=\s*document\.getElementById\(MENU_ID\)\?\.dataset\?\.subSide\s*\|\|\s*"right"/);
  assert.match(src, /if \(!isOpen\) positionSubmenu\(wrap, sub\);/);
  assert.match(src, /wrap\.addEventListener\("focusin", \(\) => positionSubmenu\(wrap, sub\)\);/);
  const css = fs.readFileSync(LIVE_CSS_PATH, "utf8");
  assert.match(css, /\.agy-menu-submenu\s*\{[^}]*overflow-y:\s*auto;/s);
  assert.match(css, /\.agy-menu-submenu\s*\{[^}]*max-width:\s*calc\(100vw - 24px\);/s);
});

test("redundant native sidebar Settings button is hidden when profile dropdown is active and restored on cleanup", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const css = fs.readFileSync(LIVE_CSS_PATH, "utf8");
  assert.match(
    css,
    /\[data-agy-hidden-native-settings="1"\][^{]*\{[^}]*display:\s*none\s*!important;/s
  );
  assert.match(src, /function syncNativeSidebarSettingsVisibility\(/);
  assert.match(src, /dataset\.agyHiddenNativeSettings\s*=\s*"1"/);
  assert.match(src, /removeAttribute\("data-agy-hidden-native-settings"\)/);
  assert.match(src, /clickNativeSettingsButton\(\)/);
  assert.match(src, /return\s*\{\s*parent:\s*target\.parentElement,\s*settingsBtn\s*\};/);
  // clickNativeSettingsButton relies on findNativeSidebarButton with no geometry filter so hidden button stays clickable.
  const fnStart = src.indexOf("function clickNativeSettingsButton()");
  const fnEnd = src.indexOf("\n  function clickNativeSshButton()", fnStart);
  assert.ok(fnStart > 0 && fnEnd > fnStart);
  assert.doesNotMatch(src.slice(fnStart, fnEnd), /getBoundingClientRect/);
});

test("applyComposerText never calls focus() or blur() when composer is not already focused", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const start = src.indexOf("// agy-apply-composer-text:start");
  const end = src.indexOf("// agy-apply-composer-text:end");
  assert.ok(start > 0 && end > start, "applyComposerText markers present in live.js");
  const snippet = src.slice(start, end);
  assert.doesNotMatch(snippet, /\.focus\(/);
  assert.doesNotMatch(snippet, /\.blur\(/);
});

test("applyComposerText never steals or blurs focus when composer is not focused", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const start = src.indexOf("// agy-apply-composer-text:start");
  const end = src.indexOf("// agy-apply-composer-text:end");
  assert.ok(start > 0 && end > start, "applyComposerText markers present");
  const block = src.slice(start, end);
  assert.doesNotMatch(block, /\.focus\(/);
  assert.doesNotMatch(block, /\.blur\(/);
  assert.match(block, /if\s*\(wasFocusedInside\)/);
});

test("applyComposerText never calls focus() or blur() when composer is not already focused", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const start = src.indexOf("// agy-apply-composer-text:start");
  const end = src.indexOf("// agy-apply-composer-text:end");
  assert.ok(start > 0 && end > start, "applyComposerText marker present in live.js");
  const block = src.slice(start, end);
  assert.doesNotMatch(block, /\.focus\(/);
  assert.doesNotMatch(block, /\.blur\(/);
});

test("profile dropdown exposes Mods shortcut with modal fallback and Settings nav scans document", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  assert.match(src, /mkItemBtn\("Mods",\s*\{/);
  assert.match(src, /function openModsFromMenu\(\)/);
  assert.match(src, /function openModsModal\(\)/);
  assert.match(src, /function scanSettingsNavInRoots\(roots\)/);
  assert.match(src, /const modsWalker = document\.createTreeWalker\(modsBtn, NodeFilter\.SHOW_TEXT\)/);
  assert.equal((src.match(/let tabAutocompleteHandle = null;/g) || []).length, 1);
});
