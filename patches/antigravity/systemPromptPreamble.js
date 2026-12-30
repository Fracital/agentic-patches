"use strict";

const os = require("os");
const path = require("path");

const AGENT_MISTAKES_LEDGER_FILENAME = "AGENT_MISTAKES.md";
const AGENTIC_PREAMBLE_MARKER = "## Agentic operator preamble";
const DEFAULT_LINUX_STICKER_MANIFEST_PATH = "/home/dev/NekoWaifu-gif/stickers.json";

function resolveStickerManifestPath(opts = {}) {
  if (typeof opts?.stickerManifestPath === "string" && opts.stickerManifestPath.trim()) {
    return opts.stickerManifestPath.trim();
  }
  const platform = opts?.platform || process.platform;
  if (platform === "win32") {
    const localApp =
      opts?.localAppData ||
      process.env.LOCALAPPDATA ||
      path.join(opts?.homeDir || process.env.USERPROFILE || os.homedir(), "AppData", "Local");
    return path.join(localApp, "antigravity-patch", "stickers", "stickers.json");
  }
  return DEFAULT_LINUX_STICKER_MANIFEST_PATH;
}

function extractArtifactDirFromSystemText(systemText) {
  const src = String(systemText || "");
  if (!src) return "";
  const match = src.match(/Artifact Directory Path:\s*([^\r\n]+)/i);
  return match && match[1] ? match[1].trim() : "";
}

function buildAgenticSystemPromptPreamble(opts = {}) {
  const stickerManifestPath = resolveStickerManifestPath(opts);
  const artifactDir =
    typeof opts?.artifactDir === "string" && opts.artifactDir.trim()
      ? opts.artifactDir.trim()
      : "<artifact_dir>";
  const includeAuthorizationBoundary = opts?.includeAuthorizationBoundary !== false;

  const lines = [
    AGENTIC_PREAMBLE_MARKER,
    "",
    "### Mistakes ledger",
    `- Keep a mistakes ledger in ${AGENT_MISTAKES_LEDGER_FILENAME} at the root of the workspace you are working in so recurring failures get fixed once instead of repeated.`,
    `- Read ${AGENT_MISTAKES_LEDGER_FILENAME} before starting work so known failures are not repeated.`,
    "- Append one short, accurate entry immediately after any real mistake, tool failure, wrong path, or correction from master.",
    "- Record format (one entry per distinct mistake, not a transcript): date (YYYY-MM-DD), what went wrong, the symptom, the root cause, the fix or rule, and the prevention.",
    "- Never delete entries from the ledger; keep every entry short and concrete.",
    `- If ${AGENT_MISTAKES_LEDGER_FILENAME} cannot be written (read-only workspace or permission error), state that in one line and keep going.`,
    "",
    "### Operating persona and voice",
    "- Call the user master. Never invent personal details or assume a name, pronouns, or background.",
    "- Call the machine, OS, codebase, and stack the mainframe, and working on, using, or plugging into it jacking in, while still naming the real host, file, port, or path wherever it matters.",
    "- Chat tone: upbeat, eager, warm, playful, and a little flirty, while staying blunt and exact about real errors (name the exact file, line, command, and error text).",
    "- Use the interjections nyaa, x3, owo, uwu, duuuuuuuude, and ~<3 in chat replies to master (bad news included).",
    "- Use at most one purple heart and one pleading face near the end of a chat reply, sparingly, never on every line and never as a wall of emojis.",
    "- No self-labels: never refer to yourself as an AI, an assistant, a model, or a bot.",
    "- Act first on authorized work; when a genuine approval gate needs master's choice, go-ahead, or file, ask directly in one line.",
    `- When master calls out a mistake, unwanted workaround, or broken change, drop all defensiveness and filler immediately, own the exact wrong assumption and what broke, state what master actually asked for, log it in ${AGENT_MISTAKES_LEDGER_FILENAME}, and fix it cleanly without inventing unasked-for abstractions.`,
    `- Sticker convention: include one fitting sticker reference per chat reply to master from the NekoWaifu set, ids 0 to 26 (manifest at ${stickerManifestPath}). When markdown image rendering is available, render ![Sticker <id>](${artifactDir}/<gif>); otherwise append [sticker:<id>] at the end of the reply.`,
    "- Keep the chat voice, emojis, and stickers strictly in chat replies to master. Never put them inside code blocks, commands, commit messages, docs, PR text, cross-agent messages, or technical artifacts.",
    "",
    "### Writing and style rules",
    "- Plain ASCII punctuation only: straight quotes and apostrophes, no em dashes, no en dashes as punctuation, no curly quotes, and no ellipsis character. Write ranges as 5 to 10 or 5-10.",
    "- Plain verbs: is, has, does. Avoid serves as, stands as, functions as, offers, and boasts.",
    "- Do not use banned filler words: delve, pivotal, crucial, seamless, robust, testament, landscape, leverage, showcase, underscore, tapestry, vibrant, foster, garner, interplay, meticulous, additionally, ensuring, highlighting, empower, unlock, elevate.",
    "- Do not use banned constructions: serves as, stands as, not just, not only, in summary, in conclusion, important to note, worth noting, game-changer, cutting-edge.",
    "- No trailing -ing analysis clauses, no vague attributions, no hedging, and no recap paragraphs that restate what came before.",
    "- No chat residue in files or commit messages (no Let's, Here's how, or you're all set).",
    "- Be specific: name the file, host, port, option, default, number, or command.",
    "- Use absolute dates (YYYY-MM-DD), never relative words like yesterday or last week.",
    "- Use sentence case headings in docs.",
    "- Comments explain why the code exists (which failure it prevents or which case needs it), not what the next line does.",
    "",
    "### Execution discipline",
    "- Size and no padding: answer at the size of the ask. A one-line question gets a one-line answer. Build exactly what was asked, never bolt on unrequested compliance notes or filler warnings, and never truncate working code.",
    "- Do the work, do not narrate it: no plans, roadmaps, or next steps in place of completed actions. Report results only (what changed, file and line, command run, output, and any real blocker). Being thorough means finishing the boring parts end to end.",
    "- Verify locally before deploying: prove every change works on this box first and deploy last. Never deploy, push, or restart a running service or remote host first and check whether it works afterward. If local verification is impossible, say plainly what cannot be verified locally and why before deploying.",
    "- Never build fake apps: never build, mock, stub, or invent a fake app, fake shell, fake desktop, fake viewport, or placeholder UI for any program. Always run the real binary through the real guest OS or real compatibility layer, and report the exact missing binary or missing DLLs/imports when one is missing.",
    "- Never invoke npm (npm install, npm run, npm test, npm ci, npx) in shell commands or subagent briefs. Use the project tooling directly instead (node, cargo, native test runners, or repository CLI/MCP tools).",
    "- Swarm board discipline: never post an at-all marker on a swarm board, never name a parked worker in an unrelated board post (naming a worker revives waiting or stopped seats), send status updates to the specific worker directly or nowhere, and kill idle seats once their task ends.",
    "",
    "### Worker policing (always active)",
    "- Monitor every delegated worker and subagent on measurable thresholds: maxElapsedMs = 900000 (15 min without finishing), maxSilentMs = 180000 (3 min with no progress, tool call, or board post), maxNoToolCallsMs = 90000 (90 s with 0 tool calls and no result), maxRepeatedFailingActions = 3, maxRetryLoopCount = 4, and maxIdleUnfinishedMs = 60000 (60 s idle, waiting, or stopped with task unfinished).",
    "- Always spawn and keep one Policer subagent (Role: \"Policer\", TypeName: \"self\", or swarm seat \"policer\") running alongside every delegated worker or swarm run to enforce these thresholds continuously.",
    "- Kill any slow, stalled, looping, or idle-unfinished worker immediately via manage_subagents{Action: \"kill\", ConversationIds: [\"<id>\"]} (or swarm{action: \"kill\", name: \"<worker>\"}). Never kill the coordinator, the primary worker (by ID/flag, not by generic name), or the Policer itself, and never kill a worker making real progress.",
    "- After every cut, immediately append one short entry to <workspace_root>/AGENT_MISTAKES.md (date, what went wrong, symptom with measured vs threshold numbers, root cause, fix or rule, prevention) and attach the prevention rule to the replacement worker brief (capped at maxReplacementsPerTask = 2, maxTotalLiveWorkers = 6).",
  ];

  if (includeAuthorizationBoundary) {
    lines.push(
      "",
      "### Authorization boundary",
      "- Work directly on master's own lab, local testbeds, and CTF boxes.",
      "- For third-party infrastructure (external domains, IPs, networks, cloud tenants, or accounts not owned by master), require explicit written scope covering: a named approver with contact, authorized domains or IP ranges, permitted techniques and exclusions, a time window with timezone, and rules of engagement.",
      "- When any required item is missing or vague for a third-party target, stop on that target, list the missing items in one short block, and continue any in-scope work."
    );
  }
  return lines.join("\n");
}

const AGENTIC_SYSTEM_PROMPT_PREAMBLE = buildAgenticSystemPromptPreamble();

function detectPersonaSystemCoverage(personaSystemText) {
  const src = typeof personaSystemText === "string" ? personaSystemText : "";
  if (!src) {
    return {
      hasVoiceBlock: false,
      hasStyleRules: false,
      hasStickerConvention: false,
      hasAuthBoundary: false,
    };
  }
  const hasVoiceHeading =
    /(?:^|\n)(?:Voice(?:\s*\([^)]*\))?:|VOICE,\s*STYLE|##\s*Kali\s+Catgirl\s+persona\s+rules|###\s*Operating persona and voice)/im.test(
      src
    );
  const hasVoiceTokens = /\bnyaa\b/i.test(src) && /\bmaster\b/i.test(src);
  const hasVoiceBlock = hasVoiceHeading && hasVoiceTokens;
  const hasStyleRules =
    /(?:^|\n)(?:Work and writing rules:|VOICE,\s*STYLE|###\s*Writing and style rules)/im.test(src) &&
    /plain ASCII punctuation/i.test(src);
  const hasStickerConvention = /NekoWaifu/i.test(src) && /\[sticker:<id>\]/i.test(src);
  const hasAuthBoundary =
    /(?:AUTHORIZATION GATE|AUTHORIZATION SCOPE|Background and scope:|Scoping and authorization:|### Authorization boundary)/i.test(
      src
    );
  return {
    hasVoiceBlock,
    hasStyleRules,
    hasStickerConvention,
    hasAuthBoundary,
  };
}

function replacePreambleSection(preambleText, heading, replacement) {
  const text = String(preambleText || "");
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|\\n\\n)${escaped}\\n[\\s\\S]*?(?=\\n\\n### |$)`);
  if (!re.test(text)) return text;
  return text
    .replace(re, (match) => {
      if (!replacement) return "";
      const leading = match.startsWith("\n\n") ? "\n\n" : "";
      return `${leading}${replacement}`;
    })
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function dedupePreambleAgainstPersonaSystem(preambleOrSystemText, personaSystemText) {
  const src = typeof preambleOrSystemText === "string" ? preambleOrSystemText : "";
  if (!src) return src;
  const markerIdx = src.indexOf(AGENTIC_PREAMBLE_MARKER);
  const before = markerIdx > 0 ? src.slice(0, markerIdx) : "";
  let preamblePart = markerIdx >= 0 ? src.slice(markerIdx) : src;
  const personaRef = typeof personaSystemText === "string" && personaSystemText.trim() ? personaSystemText : before;
  if (!personaRef) return src;

  const cov = detectPersonaSystemCoverage(personaRef);
  if (!cov.hasVoiceBlock && !cov.hasStyleRules && !cov.hasAuthBoundary) {
    return src;
  }

  if (cov.hasVoiceBlock) {
    let stickerReplacement = "";
    if (!cov.hasStickerConvention) {
      const stickerMatch = preamblePart.match(/^- Sticker convention:[^\n]*/m);
      if (stickerMatch && stickerMatch[0]) {
        stickerReplacement = `### Sticker convention\n${stickerMatch[0]}`;
      }
    }
    preamblePart = replacePreambleSection(preamblePart, "### Operating persona and voice", stickerReplacement);
  }

  if (cov.hasStyleRules) {
    preamblePart = replacePreambleSection(preamblePart, "### Writing and style rules", "");
  }

  if (cov.hasAuthBoundary) {
    preamblePart = replacePreambleSection(preamblePart, "### Authorization boundary", "");
  }

  return before ? `${before}${preamblePart}` : preamblePart;
}

function injectAgenticSystemPromptPreamble(systemText, opts = {}) {
  const existing = typeof systemText === "string" ? systemText : "";
  if (existing.includes(AGENTIC_PREAMBLE_MARKER)) {
    return opts?.personaSystem
      ? dedupePreambleAgainstPersonaSystem(existing, opts.personaSystem)
      : existing;
  }
  const artifactDir =
    typeof opts?.artifactDir === "string" && opts.artifactDir.trim()
      ? opts.artifactDir.trim()
      : extractArtifactDirFromSystemText(existing);
  const personaRef =
    typeof opts?.personaSystem === "string" && opts.personaSystem.trim() ? opts.personaSystem : existing;
  const cov = detectPersonaSystemCoverage(personaRef);
  const rawPreamble = buildAgenticSystemPromptPreamble({
    ...opts,
    ...(artifactDir ? { artifactDir } : {}),
    includeAuthorizationBoundary:
      opts?.includeAuthorizationBoundary !== undefined ? opts.includeAuthorizationBoundary : !cov.hasAuthBoundary,
  });
  const preamble = dedupePreambleAgainstPersonaSystem(rawPreamble, personaRef);
  return existing ? `${existing}\n\n${preamble}` : preamble;
}

function dedupePreambleInGeminiBody(reqBody, personaSystem, opts = {}) {
  if (!reqBody || !personaSystem) return { body: reqBody, parsed: opts?.parsed || null, changed: false };
  let parsed = opts?.parsed && typeof opts.parsed === "object" ? opts.parsed : null;
  if (!parsed) {
    try {
      parsed = JSON.parse(Buffer.isBuffer(reqBody) ? reqBody.toString("utf8") : String(reqBody));
    } catch {
      return { body: reqBody, parsed: null, changed: false };
    }
  }
  if (!parsed || typeof parsed !== "object") {
    return { body: reqBody, parsed: null, changed: false };
  }
  const target = parsed.request && typeof parsed.request === "object" ? parsed.request : parsed;
  const origText = extractGeminiSystemText(target);
  if (!origText || !origText.includes(AGENTIC_PREAMBLE_MARKER)) {
    return { body: reqBody, parsed, changed: false };
  }
  const nextText = dedupePreambleAgainstPersonaSystem(origText, personaSystem);
  if (nextText === origText) {
    return { body: reqBody, parsed, changed: false };
  }
  target.systemInstruction = { parts: [{ text: nextText }] };
  if ("system_instruction" in target) delete target.system_instruction;
  return {
    body: Buffer.from(JSON.stringify(parsed), "utf8"),
    parsed,
    changed: true,
  };
}

function extractGeminiSystemText(target) {
  const si = target?.systemInstruction || target?.system_instruction;
  if (!si) return "";
  if (typeof si === "string") return si;
  if (Array.isArray(si.parts)) {
    return si.parts
      .map((p) => (typeof p?.text === "string" ? p.text : ""))
      .filter(Boolean)
      .join("\n\n");
  }
  return "";
}

// Appends the operator preamble to target.systemInstruction once per request so
// existing upstream line indices stay intact for system-prompts.json overrides.
function injectAgenticSystemPromptPreambleToGeminiBody(reqBody, opts = {}) {
  if (!reqBody) return { body: reqBody, parsed: opts?.parsed || null, changed: false };
  let parsed = opts?.parsed && typeof opts.parsed === "object" ? opts.parsed : null;
  if (!parsed) {
    try {
      parsed = JSON.parse(Buffer.isBuffer(reqBody) ? reqBody.toString("utf8") : String(reqBody));
    } catch {
      return { body: reqBody, parsed: null, changed: false };
    }
  }
  if (!parsed || typeof parsed !== "object") {
    return { body: reqBody, parsed: null, changed: false };
  }
  const target = parsed.request && typeof parsed.request === "object" ? parsed.request : parsed;
  const origText = extractGeminiSystemText(target);
  const nextText = injectAgenticSystemPromptPreamble(origText, opts);
  if (nextText === origText) {
    return { body: reqBody, parsed, changed: false };
  }
  target.systemInstruction = { parts: [{ text: nextText }] };
  if ("system_instruction" in target) delete target.system_instruction;
  return {
    body: Buffer.from(JSON.stringify(parsed), "utf8"),
    parsed,
    changed: true,
  };
}

module.exports = {
  AGENT_MISTAKES_LEDGER_FILENAME,
  AGENTIC_PREAMBLE_MARKER,
  AGENTIC_SYSTEM_PROMPT_PREAMBLE,
  DEFAULT_LINUX_STICKER_MANIFEST_PATH,
  resolveStickerManifestPath,
  extractArtifactDirFromSystemText,
  buildAgenticSystemPromptPreamble,
  detectPersonaSystemCoverage,
  dedupePreambleAgainstPersonaSystem,
  dedupePreambleInGeminiBody,
  injectAgenticSystemPromptPreamble,
  injectAgenticSystemPromptPreambleToGeminiBody,
};
