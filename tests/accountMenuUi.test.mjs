import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const LIVE_JS_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "patches/antigravity/live.js");
const LIVE_CSS_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "patches/antigravity/live.css");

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
  assert.match(rowBody, /planLabel \? `\\u00b7 \$\{planLabel\}` : ""/);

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

test("Settings nav excludes right-hand Overview panel and keeps Mods in Settings pane only", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  assert.doesNotMatch(src, /mkItemBtn\("Mods",\s*\{/);
  assert.doesNotMatch(src, /function openModsFromMenu\(\)/);
  assert.doesNotMatch(src, /function openModsModal\(\)/);
  assert.match(src, /SETTINGS_EXCLUSIVE_LABELS/);
  assert.match(src, /function scanSettingsNavInRoots\(roots\)/);
  assert.match(src, /applyClonedNavLabelAndIcon\(\s*modsBtn,\s*"Mods",/);
  assert.doesNotMatch(src, /function buildMinimaxAccountsCard\(\)/);
  assert.match(src, /function buildMinimaxAccountRow\(/);
  assert.match(src, /function enhanceOpenUsagePopup\(/);
  assert.match(src, /data-agy-minimax-usage/);
  assert.match(src, /Sign in with Gemini/);
  assert.match(src, /Sign in with MiniMax/);
  assert.match(src, /function enhanceOpenModelDropdown\(\)/);
  assert.match(src, /data-agy-persona-option/);
  assert.match(src, /data-agy-persona-list/);
  assert.match(src, /MINIMAX_LOGO_SVG/);
  assert.match(src, /KALI_LOGO_SVG/);
  assert.match(src, /MINIMAX_LOGO_DATA_URI/);
  assert.match(src, /model-selector-scroll-container/);
  assert.match(src, /model-quota-panel/);
  assert.match(src, /orchestrator-picker-default/);
  assert.match(src, /agy-overlay-item/);
  assert.match(src, /MODELS_PERSONA_PANEL_ID/);
  assert.match(src, /function syncModelsPersonaPanel\(/);
  assert.match(src, /function syncComposerModelTriggerLabel\(/);
  assert.match(src, /raw@minimax:/);
  assert.doesNotMatch(src, /badge\.id\s*=\s*"agy-active-persona-badge"/);
  const pickerStart = src.indexOf("function enhanceOpenModelDropdown()");
  const pickerEnd = src.indexOf("function buildPersonaModCard()");
  const pickerBody = src.slice(pickerStart, pickerEnd);
  assert.doesNotMatch(pickerBody, /createElement\("select"\)/);
  assert.doesNotMatch(pickerBody, /textContent\s*=\s*"Personas"/);
  assert.equal((src.match(/let tabAutocompleteHandle = null;/g) || []).length, 1);
});

test("isNativeSidebarSettingsButton matches icon-prefixed and aria-labeled Settings buttons without touching SSH pill", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const start = src.indexOf("function getSidebarSettingsExcludeSelector()");
  const end = src.indexOf("\n  function findMainSidebarFooterTarget()", start);
  assert.ok(start > 0 && end > start, "settings helper block present in live.js");

  class MockHTMLElement {
    constructor({ textContent = "", ariaLabel = "", title = "", testId = "", dataset = {}, childNodes = [], rect = null } = {}) {
      this.textContent = textContent;
      this.dataset = { ...dataset };
      this.childNodes = childNodes;
      this._attrs = { "aria-label": ariaLabel, title, "data-testid": testId };
      this._rect = rect || { left: 10, right: 200, top: 700, bottom: 736, width: 190, height: 36 };
    }
    getAttribute(name) {
      return this._attrs[name] || "";
    }
    closest() {
      return null;
    }
    getBoundingClientRect() {
      return this._rect;
    }
  }

  const fn = new Function(
    "HTMLElement",
    "Node",
    "window",
    "MENU_ID",
    "SIDEBAR_PROFILE_BAR_ID",
    "ACCOUNTS_VIEW_ID",
    "MODS_VIEW_ID",
    "MM_VIEW_ID",
    "APPEARANCE_PANEL_ID",
    "SETUP_BACKDROP_ID",
    "ADD_ACCOUNT_BACKDROP_ID",
    `${src.slice(start, end)}\nreturn { isNativeSidebarSettingsButton };`
  );
  const { isNativeSidebarSettingsButton } = fn(
    MockHTMLElement,
    { ELEMENT_NODE: 1, TEXT_NODE: 3 },
    { innerWidth: 1280 },
    "agy-menu",
    "agy-sidebar-profile-bar",
    "agy-accounts",
    "agy-mods",
    "agy-mm",
    "agy-appearance",
    "agy-setup",
    "agy-add-account"
  );

  // Material Symbols icon + label ("settings Settings")
  const iconBtn = new MockHTMLElement({
    textContent: "settings Settings",
    childNodes: [
      { nodeType: 1, tagName: "SPAN", className: "google-symbols", getAttribute: () => "", childNodes: [{ nodeType: 3, nodeValue: "settings" }] },
      { nodeType: 1, tagName: "SPAN", className: "", getAttribute: () => "", childNodes: [{ nodeType: 3, nodeValue: "Settings" }] },
    ],
  });
  assert.equal(isNativeSidebarSettingsButton(iconBtn), true);

  // Aria-labeled button with empty visible text
  const ariaBtn = new MockHTMLElement({ textContent: "", ariaLabel: "Open Settings" });
  assert.equal(isNativeSidebarSettingsButton(ariaBtn), true);

  // Shortcut suffix
  const shortcutBtn = new MockHTMLElement({ textContent: "Settings Ctrl+," });
  assert.equal(isNativeSidebarSettingsButton(shortcutBtn), true);

  // Right-docked sidebar Settings button with data-testid
  const rightBtn = new MockHTMLElement({
    textContent: "",
    testId: "settings-button",
    rect: { left: 1080, right: 1260, top: 700, bottom: 736, width: 180, height: 36 },
  });
  assert.equal(isNativeSidebarSettingsButton(rightBtn), true);

  // SSH: devbox pill must never match
  const sshBtn = new MockHTMLElement({ textContent: "SSH: devbox", dataset: { agyRole: "ssh-pill" } });
  assert.equal(isNativeSidebarSettingsButton(sshBtn), false);
  const sshPlainBtn = new MockHTMLElement({ textContent: "SSH: devbox" });
  assert.equal(isNativeSidebarSettingsButton(sshPlainBtn), false);

  // Button in the middle main editor area must not match
  const mainAreaBtn = new MockHTMLElement({
    textContent: "Settings",
    rect: { left: 560, right: 680, top: 20, bottom: 52, width: 120, height: 32 },
  });
  assert.equal(isNativeSidebarSettingsButton(mainAreaBtn), false);

  // Already-hidden button stays matched regardless of geometry
  const hiddenBtn = new MockHTMLElement({
    textContent: "Settings",
    dataset: { agyHiddenNativeSettings: "1" },
    rect: { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 },
  });
  assert.equal(isNativeSidebarSettingsButton(hiddenBtn), true);
});

test("sidebar keeps Darcy Reed profile bar while hiding tab-bar profile chip and redundant pinned rows", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const css = fs.readFileSync(LIVE_CSS_PATH, "utf8");

  assert.match(
    css,
    /html\[data-agy-sidebar-visible="1"\]\s+\.agy-tabstrip-profile[^{]*\{[^}]*display:\s*none\s*!important;/s
  );
  assert.match(
    css,
    /html\[data-agy-tabbar-enabled="1"\]\s+\[data-agy-hidden-sidebar-pinned="1"\][^{]*\{[^}]*display:\s*none\s*!important;/s
  );
  assert.doesNotMatch(
    css,
    /html\[data-agy-tabbar-enabled="1"\]\[data-agy-tabbar-pos="top"\]\s+#agy-sidebar-profile-bar/
  );
  assert.match(src, /function ensureSidebarProfileBar\(\)\s*\{\s*let bar = document\.getElementById\(SIDEBAR_PROFILE_BAR_ID\);\s*if\s*\(!isModEnabled\("darcyIdentity"\)\)/);
  assert.match(src, /document\.querySelector\("\[data-agy-hidden-native-settings='1'\]"\)/);
});

test("sticker styling uses descendant figure rules and strips nested card borders and filename captions", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const css = fs.readFileSync(LIVE_CSS_PATH, "utf8");

  assert.match(css, /figure:has\(img\[src\*="file_4486" i\]\)/);
  assert.match(css, /\[data-agy-sticker-wrap="1"\]\s*>\s*:not\(:has\(img\)\):not\(img\)/);
  assert.match(css, /figure:has\(img\[src\*="file_4486" i\]\)\s+figcaption/);

  const start = src.indexOf("function isStickerImg(img)");
  const end = src.indexOf("\n  // ---- Formatting & Avatar Helpers ----", start);
  assert.ok(start > 0 && end > start, "sticker helpers present in live.js");

  class MockEl {
    constructor(tag, { attrs = {}, className = "", textContent = "", children = [] } = {}) {
      this.tagName = tag.toUpperCase();
      this._attrs = { ...attrs };
      this.className = className;
      this._textContent = textContent;
      this.children = [];
      this.parentElement = null;
      this.dataset = {};
      this.style = {};
      this.draggable = true;
      for (const c of children) this.appendChild(c);
    }
    appendChild(child) {
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    get textContent() {
      return this.children.length > 0 ? this.children.map((c) => c.textContent).join(" ") : this._textContent;
    }
    getAttribute(k) {
      return this._attrs[k] ?? null;
    }
    setAttribute(k, v) {
      this._attrs[k] = String(v);
    }
    hasAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this._attrs, k);
    }
    removeAttribute(k) {
      delete this._attrs[k];
    }
    closest() {
      return null;
    }
    addEventListener() {}
    get nextElementSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return this.parentElement.children[idx + 1] || null;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
    querySelectorAll(sel) {
      const tags = new Set(sel.split(",").map((s) => s.trim().toUpperCase()));
      const out = [];
      const walk = (n) => {
        for (const c of n.children) {
          if (tags.has(c.tagName)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
  }
  class MockImg extends MockEl {
    constructor(attrs) {
      super("img", { attrs });
    }
  }

  const fn = new Function(
    "HTMLElement",
    "HTMLImageElement",
    "MENU_ID",
    "ACCOUNTS_VIEW_ID",
    `${src.slice(start, end)}\nreturn { isStickerCaptionText, styleSticker };`
  );
  const { isStickerCaptionText, styleSticker } = fn(MockEl, MockImg, "agy-menu", "agy-accounts");

  assert.equal(isStickerCaptionText("Sticker 2", "sticker 2"), true);
  assert.equal(isStickerCaptionText("file_4486136.gif", "sticker 2"), true);
  assert.equal(isStickerCaptionText("Normal prose sentence", "sticker 2"), false);

  const img1 = new MockImg({ alt: "Sticker 2", src: "/brain/file_4486136.gif" });
  const innerDiv = new MockEl("div", { className: "border rounded", children: [img1] });
  const capDiv = new MockEl("div", { textContent: "Sticker 2" });
  const card = new MockEl("div", { className: "border bg-card", children: [innerDiv, capDiv] });
  const proseMsg = new MockEl("div", {
    className: "prose",
    children: [new MockEl("p", { textContent: "Hello master!" }), card],
  });
  styleSticker(img1);
  assert.equal(innerDiv.getAttribute("data-agy-sticker-wrap"), "1");
  assert.equal(card.getAttribute("data-agy-sticker-wrap"), "1");
  assert.equal(card.style.border, "0");
  assert.equal(card.style.background, "transparent");
  assert.equal(capDiv.getAttribute("data-agy-sticker-caption"), "1");
  assert.equal(proseMsg.getAttribute("data-agy-sticker-wrap"), null);

  const img2 = new MockImg({ alt: "Sticker 5", src: "/brain/file_4486135.gif" });
  const figInner = new MockEl("div", { children: [img2] });
  const figCap = new MockEl("figcaption", { textContent: "file_4486135.gif" });
  const fig = new MockEl("figure", { children: [figInner, figCap] });
  styleSticker(img2);
  assert.equal(figInner.getAttribute("data-agy-sticker-wrap"), "1");
  assert.equal(fig.getAttribute("data-agy-sticker-wrap"), "1");
  assert.equal(figCap.getAttribute("data-agy-sticker-caption"), "1");
});

test("live.js executes cleanly on initial load and hot-reload without ReferenceError or TypeError", async () => {
  const vm = await import("node:vm");
  const code = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const mkEl = (tag) => ({
    tagName: String(tag || "DIV").toUpperCase(),
    dataset: {},
    style: { setProperty() {}, removeProperty() {} },
    classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
    children: [],
    childNodes: [],
    appendChild(c) {
      this.children.push(c);
      c.parentElement = this;
      c.parentNode = this;
      return c;
    },
    prepend(c) {
      this.children.unshift(c);
      c.parentElement = this;
      c.parentNode = this;
    },
    insertBefore(c) {
      this.children.push(c);
      c.parentElement = this;
      c.parentNode = this;
      return c;
    },
    remove() {},
    setAttribute() {},
    getAttribute: () => "",
    hasAttribute: () => false,
    removeAttribute() {},
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    closest: () => null,
    getBoundingClientRect: () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }),
    matches: () => false,
    getContext: () => null,
  });
  const doc = {
    documentElement: mkEl("HTML"),
    body: mkEl("BODY"),
    head: mkEl("HEAD"),
    hidden: false,
    readyState: "complete",
    contains: () => true,
    createElement: mkEl,
    createElementNS: (_ns, t) => mkEl(t),
    createDocumentFragment: () => mkEl("FRAG"),
    createTreeWalker: () => ({ nextNode: () => null }),
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  const sandbox = {
    console: { log() {}, warn() {}, error() {}, info() {} },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
    setTimeout: () => 1,
    clearTimeout() {},
    setInterval: () => 1,
    clearInterval() {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    requestIdleCallback: () => 1,
    cancelIdleCallback() {},
    URL,
    URLSearchParams,
    CustomEvent: function () {},
    Map,
    Set,
    WeakMap,
    WeakSet,
    Promise,
    Date,
    Math,
    JSON,
    RegExp,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Error,
    TypeError,
    ReferenceError,
    HTMLElement: function () {},
    HTMLImageElement: function () {},
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
    NodeFilter: { SHOW_TEXT: 4 },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
    BroadcastChannel: class {
      postMessage() {}
      close() {}
    },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    getComputedStyle: () => ({
      display: "block",
      flexDirection: "column",
      backgroundColor: "rgba(0,0,0,0)",
      getPropertyValue: () => "",
    }),
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    location: {
      pathname: "/",
      search: "",
      hash: "",
      origin: "http://127.0.0.1:40221",
      href: "http://127.0.0.1:40221/",
    },
    history: { pushState() {}, replaceState() {} },
    navigator: { userAgent: "Mozilla/5.0" },
    innerWidth: 1280,
    innerHeight: 800,
    document: doc,
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  assert.doesNotThrow(() => vm.runInContext(code, ctx, { filename: "live.js" }));
  assert.equal(typeof sandbox.__agyPatchCleanup, "function");
  assert.doesNotThrow(() => vm.runInContext(code, ctx, { filename: "live.js" }));
});

test("Settings nav helper extracts clean label without google-symbols ligature text and falls back to modal", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  assert.match(src, /function getCleanNavButtonLabel\(/);
  assert.match(src, /settings-nav-item-/);
  assert.match(src, /google-symbols/);
  assert.match(src, /\[data-testid='settings-sidebar'\]/);
  assert.match(src, /function applyClonedNavLabelAndIcon\(/);
  assert.doesNotMatch(src, /openModsModal\(\)/);
  assert.doesNotMatch(src, /mkItemBtn\("Mods"/);

  const fnStart = src.indexOf("const ICON_SPAN_SELECTOR =");
  const fnEnd = src.indexOf("function scanSettingsNavInRoots(");
  const snippet = src.slice(fnStart, fnEnd);

  class FakeEl {
    constructor(tag, attrs = {}, children = [], text = "") {
      this.tagName = tag.toUpperCase();
      this.attrs = { ...attrs };
      this.children = children;
      this.textContent = text || children.map((c) => c.textContent).join("");
      this.classList = {
        contains: (cls) => String(this.attrs.class || "").split(/\s+/).includes(cls),
      };
      this.style = {};
      for (const c of children) c.parentElement = this;
    }
    getAttribute(k) { return this.attrs[k] ?? null; }
    removeAttribute(k) { delete this.attrs[k]; }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (sel.includes(".google-symbols") && cur.classList.contains("google-symbols")) return cur;
        if (sel.includes("[aria-hidden='true']") && cur.attrs["aria-hidden"] === "true") return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(tag) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children || []) {
          if (c.tagName === tag.toUpperCase()) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) {
      if (sel.includes("google-symbols")) {
        return this.querySelectorAll("span").find((s) => s.classList.contains("google-symbols")) || null;
      }
      if (sel === "svg") return this.querySelectorAll("svg")[0] || null;
      return null;
    }
  }

  const fakeGlyph = new FakeEl("span", { class: "google-symbols", "aria-hidden": "true" }, [], "tune");
  let replacedWith = null;
  fakeGlyph.replaceWith = (node) => { replacedWith = node; };
  const fakeLabel = new FakeEl("span", {}, [], "General");
  const fakeBtn = new FakeEl(
    "button",
    { "data-testid": "settings-nav-item-General" },
    [fakeGlyph, fakeLabel]
  );

  const ctx = vm.createContext({
    HTMLElement: FakeEl,
    NodeFilter: { SHOW_TEXT: 4 },
    document: {
      createTreeWalker: () => ({ nextNode: () => null }),
      createElementNS: (_ns, tag) => ({
        tagName: tag.toUpperCase(),
        style: {},
        attrs: {},
        setAttribute(k, v) { this.attrs[k] = v; },
      }),
    },
  });
  vm.runInContext(snippet, ctx);
  assert.equal(ctx.getCleanNavButtonLabel(fakeBtn), "general");

  ctx.applyClonedNavLabelAndIcon(fakeBtn, "Mods", "<circle cx='12' cy='12' r='4'/>");
  assert.equal(fakeBtn.getAttribute("data-testid"), null);
  assert.equal(fakeLabel.textContent, "Mods");
  assert.equal(replacedWith?.tagName, "SVG");
});

test("thinking-level selector, unified usage rows, tokenmaxxing mod, and UI cleanup helpers", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const css = fs.readFileSync(LIVE_CSS_PATH, "utf8");

  // No stale MiniMax 2.0 copy
  assert.doesNotMatch(src, /MiniMax 2\.0/);

  // Unique gradient ID helper present and used
  assert.match(src, /function uniqueLogoSvg\(/);
  assert.match(src, /uniqueLogoSvg\(logoSvg\)/);
  assert.match(src, /uniqueLogoSvg\(KALI_LOGO_SVG\)/);

  // Fallback catalog in populateBaseModelSelect has no duplicate IDs
  const popBody = extractFunctionBody(src, "populateBaseModelSelect");
  const fallbackIds = [...popBody.matchAll(/\{\s*id:\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.equal(fallbackIds.length, new Set(fallbackIds).size, "fallback catalog IDs must be unique");

  // tokenmaxxing mod toggle + Add Account modal sign-in button + always-enabled Close button
  assert.match(src, /tokenmaxxing:\s*true/);
  assert.match(src, /id:\s*"tokenmaxxing"/);
  assert.match(src, /CLAUDE_LOGO_SVG/);
  assert.match(src, /AISTUDIO_LOGO_SVG/);
  assert.match(src, /OPENCODE_LOGO_SVG/);
  assert.match(src, /CLAUDE_LOGO_DATA_URI/);
  assert.match(src, /AISTUDIO_LOGO_DATA_URI/);
  assert.match(src, /OPENCODE_LOGO_DATA_URI/);
  assert.match(src, /Sign in with OpenCode/);
  assert.match(src, /OpenCode Free Models/);
  assert.match(src, /data-agy-opencode-usage/);
  assert.match(src, /\/_agy\/providers\/opencode\/free-models/);
  assert.match(css, /\.agy-acct-plan\[data-plan="opencode"\]/);
  assert.match(src, /function buildProviderAccountRow\(/);
  for (const rowFn of ["buildMinimaxAccountRow", "buildProviderAccountRow", "buildTokenmaxxingAccountRow"]) {
    const start = src.indexOf(`function ${rowFn}(`);
    const end = src.indexOf("\n    return row;\n  }", start);
    const body = src.slice(start, end);
    assert.doesNotMatch(body, /iconWrap/, `${rowFn} must not inject iconWrap`);
    assert.doesNotMatch(body, /_LOGO_SVG/, `${rowFn} must not inject provider SVGs`);
  }
  for (const rowFn of ["buildAccountRow", "buildMinimaxAccountRow", "buildProviderAccountRow", "buildTokenmaxxingAccountRow"]) {
    const start = src.indexOf(`function ${rowFn}(`);
    const end = src.indexOf("\n    return row;\n  }", start);
    const body = src.slice(start, end);
    assert.doesNotMatch(body, /agy-acct-badge--active/, `${rowFn} must not render redundant Active pill`);
    assert.doesNotMatch(body, /textContent = "--"/, `${rowFn} must not render stray -- placeholder`);
  }
  assert.match(src, /function ensureProvidersStateLoaded\(/);
  assert.match(src, /Sign in to Gemini, Claude, AI Studio, OpenCode, MiniMax, or Tokenmaxxing\./);
  assert.match(src, /Sign in with Claude/);
  assert.match(src, /Sign in with AI Studio/);
  assert.match(src, /\/_agy\/providers\/state/);
  assert.match(src, /Import ~\/\.claude\/\.credentials\.json/);
  assert.match(css, /\.agy-acct-plan\[data-plan="claude"\]/);
  assert.match(css, /\.agy-acct-plan\[data-plan="aistudio"\]/);
  assert.match(src, /Sign in with Tokenmaxxing/);
  assert.match(src, /\/_agy\/tokenmaxxing\/login\/start/);
  assert.match(src, /\/_agy\/tokenmaxxing\/login\/status/);
  assert.match(src, /\/_agy\/tokenmaxxing\/login\/cancel/);
  assert.match(src, /\/_agy\/tokenmaxxing\/state/);
  assert.match(src, /\/_agy\/tokenmaxxing\/sync/);
  assert.match(src, /function formatTokenmaxxingStatusSummary\(/);
  assert.match(src, /function buildTokenmaxxingAccountRow\(/);
  assert.match(src, /function ensureTokenmaxxingStateLoaded\(/);
  assert.match(src, /\/_agy\/tokenmaxxing\/accounts\/active/);
  assert.match(src, /\/_agy\/tokenmaxxing\/accounts\/remove/);
  assert.doesNotMatch(src, /agy-btn-pill/);
  assert.doesNotMatch(src, /agy-mod-sub-bar/);
  assert.match(css, /\.agy-acct-plan\[data-plan="tokenmaxxing"\]/);
  assert.match(css, /\[data-agy-persona-option="1"\]\[aria-expanded="true"\]/);
  assert.doesNotMatch(css, /\.agy-btn-pill\s*\{/);
  assert.doesNotMatch(css, /\.agy-mod-sub-bar\s*\{/);
  assert.match(src, /closeBtn\.setAttribute\("aria-label", "Close Add Account dialog"\)/);

  // Native effortGroup rows: no inline pill box, inline muted effort label + right-side submenu flyout
  assert.doesNotMatch(src, /agy-model-selector-picker-effort-box/);
  assert.doesNotMatch(src, /agy-model-selector-picker-effort-pill/);
  assert.match(src, /agy-model-selector-effort-flyout/);
  assert.match(src, /agy-model-selector-effort-flyout-item/);
  assert.match(src, /agy-model-selector-effort-header/);
  assert.match(src, /agy-model-selector-effort-info/);
  assert.match(src, /INFO_ICON_SVG/);
  assert.match(src, /agy-model-selector-effort-option/);
  assert.match(src, /data-agy-effort-inline-label/);
  assert.match(src, /data-agy-effort-chevron/);
  assert.match(src, /RIGHT_CHEVRON_SVG/);
  assert.match(src, /activeVariantId:\s*targetId,\s*thinkingLevel:\s*lvl/);
  assert.match(src, /function positionEffortFlyout\(/);
  assert.match(src, /closeActiveEffortFlyout\(\)/);
  assert.doesNotMatch(css, /\.agy-effort-box\s*\{/);
  assert.doesNotMatch(css, /\.agy-effort-pill\s*\{/);
  assert.match(css, /\.agy-effort-flyout\s*\{/);
  assert.match(css, /\.agy-effort-flyout::before\s*\{/);
  assert.match(css, /\.agy-effort-flyout\[data-starting-style\]/);
  assert.match(css, /@keyframes agy-dialog-in/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(src, /data-starting-style/);
  assert.match(css, /\.agy-effort-row-chevron\s*\{/);

  // Unified native usage popup rows (no split border-t box or horizontal 4px bar)
  const usageBody = extractFunctionBody(src, "enhanceOpenUsagePopup");
  assert.doesNotMatch(usageBody, /border-t border-border/);
  assert.match(usageBody, /grid grid-cols-\[minmax\(0,1fr\)_auto\] items-center gap-x-3 px-2 py-1 rounded-md text-sm/);
  assert.match(usageBody, /viewBox="0 0 32 32"/);
  assert.match(usageBody, /tabular-nums/);
  assert.match(css, /\.agy-acct-plan\[data-plan="minimax"\]/);
  assert.match(src, /activeAddAccountStopPoll/);
  assert.match(usageBody, /font-medium text-warning/);

  // Composer trigger label update stays strictly React-safe (no DOM insertion/removal, no fake bullet)
  const triggerBody = extractFunctionBody(src, "syncComposerModelTriggerLabel");
  assert.doesNotMatch(triggerBody, /\.appendChild\(/);
  assert.doesNotMatch(triggerBody, /\.insertBefore\(/);
  assert.doesNotMatch(triggerBody, /\.removeChild\(/);
  assert.doesNotMatch(triggerBody, /Orchestrator \\u00b7/);
  assert.doesNotMatch(triggerBody, /agyOrigModelText = attrLabel/);
  assert.match(src, /const isOrchestratorSelected =/);
  assert.match(src, /function getActiveConversationId\(/);
  assert.match(src, /conversationId=/);
  assert.match(src, /Last routed:/);
  assert.match(src, /popstate/);
  assert.match(src, /hashchange/);
  assert.match(css, /model-selector-effort-group-row"\]:not\(\[data-agy-persona-option="1"\]\) > span\.ml-auto/);
  assert.match(src, /const highlightPersonaRows = isOrchestratorSubmenu \|\| !isOrchestratorSelected;/);
  assert.match(triggerBody, /agyLastInjectedText/);
  assert.match(triggerBody, /agyLastInjectedSpanText/);
  assert.match(triggerBody, /agyLastInjectedOrchSubText/);
  assert.match(triggerBody, /agyHiddenForPersona/);
  assert.match(triggerBody, /agyOrigSpanText/);
  assert.match(triggerBody, /agyOrigAriaLabel/);
  assert.match(src, /viewBox="0 -960 960 960" width="18" height="18"/);
  assert.doesNotMatch(src, /<span class="google-symbols shrink-0 opacity-50"[^>]*>chevron_right<\/span>/);

  // Document-level capture click listener clears persona when picking a native model/effort option
  assert.match(src, /const onNativeModelOptionClick =/);
  assert.match(src, /document\.addEventListener\("click", onNativeModelOptionClick, true\)/);
  assert.match(src, /document\.removeEventListener\("click", onNativeModelOptionClick, true\)/);
  assert.match(src, /data-agy-persona-active/);
  assert.match(src, /orchestrator-picker-row/);
  assert.match(src, /orchestrator-picker-effort/);
  assert.match(src, /function clickOrchestratorSelectFallback\(/);
  assert.match(src, /if \(!isOrchestratorSubmenu\) \{[\s\S]*data-agy-new-badge/);
  assert.match(src, /NEW_BADGE_INFO_SVG/);
  assert.match(src, /viewBox="0 -960 960 960" width="12" height="12"/);
  assert.doesNotMatch(src, /newBadgeInfo\.className = "google-symbols/);
  assert.match(src, /data-agy-new-badge/);
  assert.match(css, /\[data-agy-new-badge="1"\]/);
  assert.match(css, /var\(--text-sm,\s*12px\)/);
  assert.match(css, /var\(--text-compact,\s*13px\)/);
  assert.match(css, /var\(--text-xs,\s*11px\)/);
  assert.match(src, /useMinimaxCodePrompt/);
  assert.match(src, /useMinimaxCodeToolDefs/);
  assert.match(src, /MiniMax Code system prompt/);
  assert.match(src, /MiniMax Code tool conventions/);
  assert.match(src, /data-agy-minimax-code-toggle/);
  assert.match(css, /\.agy-persona-mod-toggle-meta\s*\{/);
  assert.match(src, /const onPinnedTabShortcutKeyDown =/);
  assert.match(src, /document\.addEventListener\("keydown", onPinnedTabShortcutKeyDown, true\)/);
  assert.match(src, /document\.removeEventListener\("keydown", onPinnedTabShortcutKeyDown, true\)/);
  assert.match(src, /agy-tabstrip-pinned \.agy-tab/);
  assert.match(css, /\[data-agy-persona-active="1"\][\s\S]*\[data-testid="menu-item-check"\]/);

  // Test getAvailableThinkingLevels / getActiveThinkingLevel / resolvePersonaDisplayInfo logic
  const helperStart = src.indexOf("const THINKING_LEVEL_LABELS =");
  const helperEnd = src.indexOf("\n  function findFirstTextNode(", helperStart);
  assert.ok(helperStart > 0 && helperEnd > helperStart);
  const helpers = new Function(
    "getPersonaBaseLabel",
    "MINIMAX_LOGO_SVG",
    "KALI_LOGO_SVG",
    "CLAUDE_LOGO_SVG",
    "AISTUDIO_LOGO_SVG",
    "OPENCODE_LOGO_SVG",
    "MINIMAX_LOGO_DATA_URI",
    "KALI_LOGO_DATA_URI",
    "CLAUDE_LOGO_DATA_URI",
    "AISTUDIO_LOGO_DATA_URI",
    "OPENCODE_LOGO_DATA_URI",
    `${src.slice(helperStart, helperEnd)}\nreturn { isMinimaxAdaptiveOnlyModel, getAvailableThinkingLevels, getActiveThinkingLevel, resolvePersonaDisplayInfo };`
  )(
    (_s, b) => (b === "native" ? "Native Agent" : b.replace(/^(?:minimax|claude|aistudio|opencode):/, "")),
    "<svg/>",
    "<svg/>",
    "<svg/>",
    "<svg/>",
    "<svg/>",
    "data:mm",
    "data:kali",
    "data:claude",
    "data:ais",
    "data:oc"
  );

  const state = {
    thinkingLevel: "high",
    personas: [
      { id: "kali-gamma", name: "Kali Gamma", levels: ["low", "high", "max"], thinking_off: true },
      { id: "kali-epsilon", name: "Kali Epsilon", levels: ["low", "high", "max"], thinking_off: false },
    ],
  };
  assert.deepEqual(helpers.getAvailableThinkingLevels(state, "raw@minimax:MiniMax-M4"), ["low", "medium", "high", "max"]);
  assert.deepEqual(helpers.getAvailableThinkingLevels(state, "raw@minimax:MiniMax-M3.1-Flash"), ["low", "medium", "high", "max"]);
  assert.deepEqual(helpers.getAvailableThinkingLevels(state, "raw@minimax:MiniMax-M3"), ["off", "low", "medium", "high", "max"]);
  assert.deepEqual(helpers.getAvailableThinkingLevels(state, "raw@minimax:MiniMax-M2.7"), ["off", "low", "medium", "high", "max"]);
  assert.deepEqual(helpers.getAvailableThinkingLevels(state, "raw@minimax:MiniMax-M2.5"), ["off", "low", "medium", "high", "max"]);
  assert.deepEqual(helpers.getAvailableThinkingLevels(state, "kali-gamma@minimax:MiniMax-M4"), ["low", "high", "max"]);
  assert.deepEqual(helpers.getAvailableThinkingLevels(state, "kali-gamma@minimax:MiniMax-M3.1-Flash"), ["low", "high", "max"]);
  assert.deepEqual(helpers.getAvailableThinkingLevels(state, "kali-gamma@minimax:MiniMax-M2.5"), ["off", "low", "high", "max"]);
  assert.deepEqual(helpers.getAvailableThinkingLevels(state, "kali-epsilon@minimax:MiniMax-M2.5"), ["low", "high", "max"]);
  assert.equal(helpers.getActiveThinkingLevel({ thinkingLevel: "off", personas: state.personas }, "raw@minimax:MiniMax-M4"), "medium");
  assert.equal(helpers.getActiveThinkingLevel({ thinkingLevel: "off", personas: state.personas }, "raw@minimax:MiniMax-M3.1-Flash"), "medium");
  assert.equal(helpers.getActiveThinkingLevel({ thinkingLevel: "", personas: state.personas }, "raw@minimax:MiniMax-M4"), "medium");
  assert.equal(helpers.getActiveThinkingLevel({ thinkingLevel: "", personas: state.personas }, "kali-gamma@minimax:MiniMax-M4"), "high");
  assert.doesNotMatch(src, /agy-model-selector-kali-model/);
  assert.doesNotMatch(src, /agy-model-selector-kali-flyout/);
  assert.doesNotMatch(src, /data-testid", "agy-model-selector-kali"/);
  assert.match(src, /buildOptionRow\(targetId, persona\.name, isActive, KALI_LOGO_SVG, isOrchestratorSubmenu, pop, baseLabel(?:, true)?\)/);
  assert.match(src, /function closeAllModelFlyouts\(/);
  const tabStripSrc = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "patches/antigravity/tabStrip.js"), "utf8");
  const bgSrc = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "patches/antigravity/backgrounds.js"), "utf8");
  assert.match(tabStripSrc, /function applyActiveTabOptimistic\(/);
  assert.match(tabStripSrc, /function onDocumentSidebarClick\(/);
  assert.match(tabStripSrc, /let tabDragActive = false;/);
  assert.match(tabStripSrc, /if \(tabDragActive \|\| inlineRenameConvId\)\s*\{\s*scheduleRefresh\(\);\s*return;\s*\}/);
  const cssSrc = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "patches/antigravity/live.css"), "utf8");
  assert.match(tabStripSrc, /addEventListener\("dragstart", \(ev\) => ev\.preventDefault\(\)\)/);
  assert.match(tabStripSrc, /window\.addEventListener\("pointermove", onPointerMove, true\)/);
  assert.match(tabStripSrc, /Math\.abs\(rects\[1\]\.top - rects\[0\]\.top\) > Math\.abs\(rects\[1\]\.left - rects\[0\]\.left\)/);
  assert.match(tabStripSrc, /translate3d\(0,/);
  assert.match(tabStripSrc, /shiftDist/);
  assert.doesNotMatch(cssSrc, /\.agy-menu-plan\[data-plan="/);
  assert.match(cssSrc, /-webkit-user-drag:\s*none;/);
  assert.match(cssSrc, /#agy-browser-tabstrip\.agy-tabstrip--top \.agy-tab \*,/);
  assert.doesNotMatch(cssSrc, /\.agy-tab--dragging\s*\{[^}]*pointer-events:\s*none;/);
  assert.doesNotMatch(src, /Tokenmaxxing \\u00b7 Daemon/);
  assert.doesNotMatch(src, /daemonActive \? "\\u00b7 Daemon"/);
  assert.match(src, /planEl\.textContent = hasLbRank \? `#\$\{lbRank\}` : "";/);
  assert.match(src, /addBadge\("agy-acct-badge--muted", "MiniMax"\);/);
  assert.match(src, /addBadge\("agy-acct-badge--muted", providerName\);/);
  assert.match(tabStripSrc, /const pulledOut =/);
  assert.match(tabStripSrc, /updateSplitDropOverlay\(zone\);/);
  assert.match(tabStripSrc, /callbacks\.onDropSplitPane\(st\.id, splitZone\)/);
  assert.doesNotMatch(src, /titleEl\.textContent = provider\.label;/);
  assert.doesNotMatch(src, /if \(lastClickedSettingsTab === "models"\) return true;/);
  assert.match(src, /data-agy-hidden-conflict/);
  assert.match(tabStripSrc, /applyActiveTabOptimistic,\s*\n\s*setMultiMonitorInfo:/);
  assert.match(tabStripSrc, /suppressNextClickUntil/);
  assert.match(tabStripSrc, /setAttribute\("draggable", "false"\)/);
  assert.match(bgSrc, /function pauseFor\(/);
  assert.match(bgSrc, /if \(target <= pauseUntil && pauseForTimer\) return;/);
  assert.match(bgSrc, /if \(pauseForTimer\)\s*\{\s*clearTimeout\(pauseForTimer\);\s*pauseForTimer = null;\s*\}\s*pauseUntil = 0;/);
  assert.match(bgSrc, /pauseFor,/);
  assert.match(src, /function initOrchestratorModelRolesPatch\(/);
  assert.match(src, /orchestratorModelRolesPatch\.cleanup\(\);/);
  assert.match(src, /GetUserStatus/);
  assert.match(src, /GetMendelFlags/);
  assert.match(src, /orchestrator-model-roles/);
  assert.match(src, /window\.__agyTabStrip\?\.applyActiveTabOptimistic/);
  assert.match(src, /extraPatch && typeof extraPatch === "object"/);
  assert.match(src, /orchRowEl\.querySelector\?\.\(":scope > span\.ml-auto"\)/);
  assert.equal(helpers.resolvePersonaDisplayInfo(state, "raw@minimax:MiniMax-M4").label, "MiniMax-M4 High");
  assert.equal(helpers.resolvePersonaDisplayInfo(state, "kali-gamma@minimax:MiniMax-M4").label, "Kali Gamma MiniMax-M4 High");
});

test("bindTabDragHandlers drags horizontally and reorders tabOrder even when state.position is left", () => {
  const tabStripSrc = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "patches/antigravity/tabStrip.js"), "utf8");
  const start = tabStripSrc.indexOf("function bindTabDragHandlers(tabEl, tab)");
  const end = tabStripSrc.indexOf("\n    function createTabElement(", start);
  assert.ok(start > 0 && end > start);

  const winListeners = new Map();
  const docListeners = new Map();
  const makeEl = (id, left, width) => {
    const listeners = new Map();
    const classes = new Set(["agy-tab"]);
    return {
      dataset: { convId: id, pinned: "0" },
      style: { transform: "", transition: "" },
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c),
      },
      addEventListener: (type, fn) => listeners.set(type, fn),
      getBoundingClientRect: () => ({ left, right: left + width, top: 0, bottom: 32, width, height: 32 }),
      emit: (type, ev) => listeners.get(type)?.(ev),
    };
  };

  const tabA = makeEl("a", 0, 100);
  const tabB = makeEl("b", 104, 100);
  const tabC = makeEl("c", 208, 100);
  const parent = {
    children: [tabA, tabB, tabC],
    getBoundingClientRect: () => ({ left: 0, right: 320, top: 0, bottom: 32, width: 320, height: 32 }),
  };
  for (const el of parent.children) el.parentElement = parent;

  let committed = null;
  let syncedOrder = null;
  let tabDragActive = false;
  let suppressNextClickUntil = 0;
  const mockState = { position: "left", tabBarEnabled: true, tabBarPosition: "top", pinnedIds: [], tabOrder: ["a", "b", "c"] };
  const bindTabDragHandlers = new Function(
    "window",
    "document",
    "state",
    "rootEl",
    "callbacks",
    "sanitizeTabStripState",
    "getCurrentNonPinnedTabIds",
    "commitState",
    "syncNativeSidebarPinnedOrder",
    "removeSplitDropOverlay",
    "computeSplitDropZone",
    "updateSplitDropOverlay",
    "setTabDragActive",
    "setSuppressUntil",
    `${tabStripSrc
      .slice(start, end)
      .replace(/tabDragActive = (true|false);/g, "setTabDragActive($1);")
      .replace(/suppressNextClickUntil = ([^;]+);/g, "setSuppressUntil($1);")}\nreturn bindTabDragHandlers;`
  )(
    {
      addEventListener: (type, fn) => winListeners.set(type, fn),
      removeEventListener: (type) => winListeners.delete(type),
    },
    {
      addEventListener: (type, fn) => docListeners.set(type, fn),
      removeEventListener: (type) => docListeners.delete(type),
    },
    mockState,
    null,
    {},
    (s) => ({ ...s, pinnedIds: [...s.pinnedIds], tabOrder: [...s.tabOrder] }),
    () => ["a", "b", "c"],
    (next) => { committed = next; },
    (order) => { syncedOrder = order; },
    () => {},
    () => "left",
    () => {},
    (v) => { tabDragActive = v; },
    (v) => { suppressNextClickUntil = v; }
  );

  bindTabDragHandlers(tabA, { id: "a" });
  tabA.emit("pointerdown", { button: 0, pointerId: 1, clientX: 50, clientY: 16, target: tabA, preventDefault() {} });
  winListeners.get("pointermove")?.({ pointerId: 1, clientX: 180, clientY: 16 });
  assert.equal(tabDragActive, true);
  assert.match(tabA.style.transform, /^translate3d\(130px, 0, 0\)$/);
  assert.equal(tabB.style.transform, "translate3d(-104px, 0, 0)");

  winListeners.get("pointerup")?.({ pointerId: 1 });
  assert.equal(tabDragActive, false);
  assert.ok(suppressNextClickUntil > 0);
  assert.deepEqual(committed?.tabOrder, ["b", "a", "c"]);
  assert.deepEqual(syncedOrder, ["b", "a", "c"]);
});

test("live.js conflict pill climbs up to 6 levels and unhides reused non-conflict alert slots", () => {
  const liveSrc = fs.readFileSync(new URL("../patches/antigravity/live.js", import.meta.url), "utf8");
  assert.match(liveSrc, /for \(let depth = 0; depth < 6; depth \+= 1\)/);
  assert.match(liveSrc, /!rawText\.toLowerCase\(\)\.includes\(CONFLICT_PHRASE\)/);
  assert.match(liveSrc, /hiddenEl\.style\.removeProperty\("display"\)/);
  assert.match(liveSrc, /hiddenEl\.removeAttribute\("data-agy-hidden-conflict"\)/);
  assert.match(liveSrc, /AbortSignal\.timeout\(8000\)/);
});

test("live.js syncComposerModelTriggerLabel resolves active convId before reading cache and preserves newer proxy state", () => {
  const liveSrc = fs.readFileSync(new URL("../patches/antigravity/live.js", import.meta.url), "utf8");
  assert.match(liveSrc, /let personaStateInFlightConvId = null;/);
  assert.match(liveSrc, /if \(tv && hostTs > stTs\)/);
  assert.match(liveSrc, /button\[aria-label\*='queue' i\]/);
  const fnStart = liveSrc.indexOf("function syncComposerModelTriggerLabel()");
  assert.ok(fnStart >= 0);
  const fnSlice = liveSrc.slice(fnStart, fnStart + 4000);
  assert.ok(
    fnSlice.indexOf("getActiveConversationId(modelBtn)") >= 0 &&
      fnSlice.indexOf("getActiveConversationId(modelBtn)") < fnSlice.indexOf("cachedPersonaState?.activeVariantId"),
    "curConvId must be resolved before reading cachedPersonaState?.activeVariantId"
  );
});

test("live.css prevents squished shader picker cards in .agy-bg-grid-compact", () => {
  const css = fs.readFileSync(new URL("../patches/antigravity/live.css", import.meta.url), "utf8");
  assert.match(css, /\.agy-bg-grid-compact\s*\{[^}]*grid-auto-rows:\s*max-content\s*!important;/s);
  assert.match(css, /\.agy-bg-grid-compact\s*\{[^}]*align-content:\s*start\s*!important;/s);
  assert.match(css, /\.agy-bg-grid-compact\s+\.agy-bg-card[^{]*\{[^}]*min-height:\s*62px\s*!important;/s);
});

test("live.js guards stale persona GETs with personaMutationSeq and defines COS standard/extended effort labels", () => {
  const liveSrc = fs.readFileSync(new URL("../patches/antigravity/live.js", import.meta.url), "utf8");
  assert.match(liveSrc, /let personaMutationSeq = 0;/);
  assert.match(liveSrc, /if \(personaMutationSeq !== startSeq\)/);
  assert.match(liveSrc, /if \(mySeq !== personaMutationSeq \|\| getActiveConversationId\(\) !== savedConvId\)/);
  assert.match(liveSrc, /standard:\s*"Standard"/);
  assert.match(liveSrc, /extended:\s*"Extended"/);
});

test("zero-flash sticker CSS, humanized persona fallback, and tabStrip active/rename hardening", () => {
  const css = fs.readFileSync(new URL("../patches/antigravity/live.css", import.meta.url), "utf8");
  const liveSrc = fs.readFileSync(new URL("../patches/antigravity/live.js", import.meta.url), "utf8");
  const tabSrc = fs.readFileSync(new URL("../patches/antigravity/tabStrip.js", import.meta.url), "utf8");

  assert.match(css, /img\[alt\^="sticker" i\]/);
  assert.match(css, /:is\(figure, div, button, a, p\):has\(> img\[/);
  assert.match(css, /#agy-sidebar-context-menu\.agy-ctx-menu/);
  assert.match(liveSrc, /window\.cancelAnimationFrame\(rafCallbackId\)/);
  assert.match(liveSrc, /activeVariantId:\s*"",\s*thinkingLevel:\s*"",\s*updatedAtMs:/);
  assert.match(tabSrc, /Boolean\(src\.active\)/);
  assert.doesNotMatch(tabSrc, /Boolean\(src\.active \|\| src\.enabled\)/);
  assert.match(tabSrc, /agy-ctx-inline-slot/);
  assert.match(tabSrc, /UpdateConversationAnnotations/);
});

test("tabStrip persists knownPinnedTabs, renders them before ListConversations resolves, and retries on boot failure", () => {
  const tabSrc = fs.readFileSync(new URL("../patches/antigravity/tabStrip.js", import.meta.url), "utf8");
  assert.match(tabSrc, /const PINNED_CACHE_KEY = "agy\.tabStrip\.pinnedCache\.v1";/);
  assert.match(tabSrc, /function loadKnownPinnedTabs\(/);
  assert.match(tabSrc, /function persistKnownPinnedTabs\(/);
  assert.match(tabSrc, /nativeRows\.length === 0 \|\| lsConversations\.length === 0/);
  assert.match(tabSrc, /lastRenderedTabs\.length > 0 && !isInsideNativeSidebar\(target\)/);
  assert.match(tabSrc, /let lsBootRetryTimer = null;/);
});

test("hot-reload destroys previous tabStrip/multiMonitorUi controllers, self-heals tab bar, and serializes applyLivePatch", () => {
  const tabSrc = fs.readFileSync(new URL("../patches/antigravity/tabStrip.js", import.meta.url), "utf8");
  const mmSrc = fs.readFileSync(new URL("../patches/antigravity/multiMonitorUi.js", import.meta.url), "utf8");
  const liveSrc = fs.readFileSync(new URL("../patches/antigravity/live.js", import.meta.url), "utf8");
  const customSrc = fs.readFileSync(new URL("../patches/antigravity/customPatches.js", import.meta.url), "utf8");

  assert.match(tabSrc, /window\.__agyTabStrip\?\.destroy\?\.\(\)/);
  assert.match(tabSrc, /function ensureBodyObserver\(/);
  assert.match(tabSrc, /!rootEl\.isConnected/);
  assert.match(mmSrc, /window\.__agyMultiMonitorUi\?\.destroy\?\.\(\)/);
  assert.match(liveSrc, /const existingBar = document\.getElementById\("agy-browser-tabstrip"\);/);
  assert.match(customSrc, /entry\.applyChain = /);
});

test("tabStrip resolves LS CSRF token, sends cascadeIds proto payload, matches native menu styling, and snaps edge drags", () => {
  const tabSrc = fs.readFileSync(new URL("../patches/antigravity/tabStrip.js", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../patches/antigravity/live.css", import.meta.url), "utf8");

  assert.match(tabSrc, /function getLsCsrfToken\(/);
  assert.match(tabSrc, /agy_session_csrf_token/);
  assert.match(tabSrc, /csrfToken=/);
  assert.match(tabSrc, /cascadeIds:\s*\[body\.conversationId\]/);
  assert.match(tabSrc, /mergeAnnotations:\s*true/);
  assert.match(tabSrc, /agy-overlay surface-glass/);
  assert.match(tabSrc, /dragCenterRaw/);
  assert.match(tabSrc, /targetIndex = st\.siblings\.length - 1/);
  assert.match(tabSrc, /targetIndex = 0/);
  assert.match(css, /#agy-sidebar-context-menu\.agy-ctx-menu[\s\S]*?border-radius:\s*10px/);
  assert.match(css, /#agy-sidebar-context-menu\.agy-ctx-menu[\s\S]*?var\(--card/);
  assert.match(css, /\.agy-tabstrip-actions:empty/);
  assert.match(css, /\.agy-tabstrip-actions:has\(> \.agy-tabstrip-wincontrols:first-child\)/);
});

test("tabStrip uses in-place inline tab rename, clean tab context menu with icons, and keyboard navigation", () => {
  const tabSrc = fs.readFileSync(new URL("../patches/antigravity/tabStrip.js", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../patches/antigravity/live.css", import.meta.url), "utf8");

  assert.match(tabSrc, /function startInlineTabRename\(/);
  assert.match(tabSrc, /agy-tab-rename-input/);
  assert.match(tabSrc, /inlineRenameConvId/);
  assert.match(tabSrc, /const CTX_ICONS = \{/);
  assert.match(tabSrc, /if \(kind === "bar"\)/);
  assert.match(tabSrc, /ev\.key === "ArrowDown" \|\| ev\.key === "ArrowUp"/);
  assert.match(css, /\.agy-tab-rename-input\s*\{/);
});

test("sticker observer styles added sticker imgs synchronously before prose ignore and disables border transitions", () => {
  const liveSrc = fs.readFileSync(new URL("../patches/antigravity/live.js", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../patches/antigravity/live.css", import.meta.url), "utf8");

  assert.match(liveSrc, /function scanStickersInNode\(/);
  const obsIdx = liveSrc.indexOf("const observer = new MutationObserver");
  const syncScanIdx = liveSrc.indexOf("scanStickersInNode(n);", obsIdx);
  const ignoreTargetIdx = liveSrc.indexOf("if (isIgnoredMutationNode(m.target)) continue;", obsIdx);
  assert.ok(obsIdx > 0 && syncScanIdx > obsIdx && syncScanIdx < ignoreTargetIdx);
  assert.match(css, /transition:\s*none\s*!important;/);
  assert.match(css, /:is\(button, a\):has\(> img\[alt\^="sticker" i\]\) \+ :is\(figcaption, span, p, div, small\)/);
});

test("tabStrip repairs hidden rootEl on render, aborts drag on window blur, clears stale rename lock, and retries failed live injection", () => {
  const tabSrc = fs.readFileSync(new URL("../patches/antigravity/tabStrip.js", import.meta.url), "utf8");
  const liveSrc = fs.readFileSync(new URL("../patches/antigravity/live.js", import.meta.url), "utf8");
  const customSrc = fs.readFileSync(new URL("../patches/antigravity/customPatches.js", import.meta.url), "utf8");

  assert.match(tabSrc, /rootEl\.hidden === !state\.tabBarEnabled/);
  assert.match(tabSrc, /function onWindowBlur\(\)[\s\S]*?tabDragActive = false;/);
  assert.match(tabSrc, /const renameInput = rootEl\?\.querySelector\?\.\("\.agy-tab-rename-input"\);/);
  assert.match(tabSrc, /function mount\(container\)[\s\S]*?lastRenderSignature = "";/);
  assert.match(liveSrc, /barMissingOrStale/);
  assert.match(customSrc, /if \(jsApplied\) \{\s*entry\.lastAppliedRev = rev;/);
});

test("draft persistence and collab sync avoid Lexical textContent clobbering and suppress post-submit re-saves", () => {
  const liveSrc = fs.readFileSync(new URL("../patches/antigravity/live.js", import.meta.url), "utf8");

  assert.match(liveSrc, /if \(!updatedViaExec && !isManagedRichEditor\)/);
  assert.match(liveSrc, /if \(ev\.type === "keyup" && ev\.key === "Enter"\) return;/);
  assert.match(liveSrc, /lastSubmitAtByThread\.set\(threadId, Date\.now\(\)\)/);
  assert.match(liveSrc, /lastSubmitAtByConv\.set\(conversationId, Date\.now\(\)\)/);
  assert.match(liveSrc, /button\[aria-label\*='queue' i\], button\[aria-label\*='submit' i\]/);
});
