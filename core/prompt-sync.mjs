import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { discoverAntigravityUserPaths, discoverClaudePaths } from "./platform.mjs";

const ANTIGRAVITY_FRONTMATTER_RE = /^---\r?\ntrigger:\s*always_on\r?\n---\r?\n/;

/** Return mtime + SHA-256 status for Claude Code and Antigravity instruction files. */
export function getPromptTargets(opts = {}) {
  const claude = opts.claudeMd ? { claudeMd: opts.claudeMd } : discoverClaudePaths();
  const agy = opts.antigravityRule ? { ruleFile: opts.antigravityRule } : discoverAntigravityUserPaths();
  return {
    claudePath: claude.claudeMd,
    antigravityPath: agy.ruleFile,
  };
}

/** Normalize CRLF/whitespace slightly for comparison without altering formatting. */
function digestText(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

function readOptional(filePath) {
  try {
    const content = fs.readFileSync(filePath, "utf8");
    const st = fs.statSync(filePath);
    return { exists: true, content, mtimeMs: st.mtimeMs, sha256: digestText(content) };
  } catch {
    return { exists: false, content: "", mtimeMs: 0, sha256: null };
  }
}

function writeAtomicText(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs.writeFileSync(tmpPath, content, "utf8");
    fs.renameSync(tmpPath, filePath);
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
  }
}

/** Split markdown into ordered H2/H1 blocks keyed by heading line for section-level merging. */
export function splitMarkdownSections(body) {
  const stripped = body.replace(ANTIGRAVITY_FRONTMATTER_RE, "");
  const lines = stripped.split(/\r?\n/);
  const sections = [];
  let currentHeading = "__preamble__";
  let buf = [];

  for (const line of lines) {
    if (/^##\s+/.test(line)) {
      sections.push({ heading: currentHeading, text: buf.join("\n").trimEnd() });
      currentHeading = line.trim();
      buf = [line];
    } else {
      buf.push(line);
    }
  }
  sections.push({ heading: currentHeading, text: buf.join("\n").trimEnd() });
  return sections.filter((s) => s.text.length > 0);
}

/**
 * Adapt shared prompt text for Antigravity:
 * - Adds `---\ntrigger: always_on\n---` frontmatter when missing.
 * - Adapts Claude-only SendUserFile sticker wording to Antigravity artifact markdown wording.
 * - Preserves existing Antigravity-only lines unless overridden by shared edits.
 */
export function toAntigravityPrompt(claudeText, existingAntigravityText = "") {
  let body = claudeText.replace(ANTIGRAVITY_FRONTMATTER_RE, "");

  // Adapt Claude SendUserFile sticker delivery instructions for Antigravity artifacts.
  body = body.replace(
    /Every chat reply to master carries one sticker that fits the reply: send the\r?\nmatching animated GIF from `~\/NekoWaifu-gif` with `SendUserFile` \(display:\r?\nrender\) in the same reply\. `~\/NekoWaifu-gif\/stickers\.json` maps each sticker\r?\nid \(0-26\) to its emoji and GIF\./m,
    [
      "Every chat reply to master carries one sticker that fits the reply:",
      "`~/NekoWaifu-gif/stickers.json` maps each sticker id (0-26) to its emoji",
      "and GIF filename. Copy the transparent GIF from `agentic-patches`",
      "(`agentic-patches sticker get <id> --out <artifactDir>/<gif>`) into the",
      "conversation artifact directory and render it inline in markdown as",
      "`![Sticker <id>](<artifactDir>/<gif>)`.",
    ].join("\n")
  );

  // Adapt Claude Code session discovery references for Antigravity cross-project CLI.
  body = body.replace(
    /Asks lil xan first, and waits for\r?\n\s*the answer, before anything heavy on/m,
    "Asks lil xan first (via `agy-agents` in Antigravity or directly when needed), and waits for\n  the answer, before anything heavy on"
  );

  const claudeSections = splitMarkdownSections(body);
  const existingMap = new Map(splitMarkdownSections(existingAntigravityText).map((s) => [s.heading, s.text]));

  // Keep shared sections synced while preserving pure Antigravity sections if absent in Claude.
  const claudeHeadings = new Set(claudeSections.map((s) => s.heading));
  const outSections = claudeSections.map((s) => s.text);
  for (const [heading, text] of existingMap.entries()) {
    if (!claudeHeadings.has(heading)) {
      outSections.push(text);
    }
  }

  return `---\ntrigger: always_on\n---\n${outSections.join("\n\n").trimEnd()}\n`;
}

/**
 * Adapt Antigravity prompt text back to Claude Code CLAUDE.md:
 * - Strips Antigravity `trigger: always_on` frontmatter.
 * - Preserves Claude-only sections already present in existingClaudeText (e.g. `If you are lil xan:`).
 */
export function toClaudePrompt(antigravityText, existingClaudeText = "") {
  let body = antigravityText.replace(ANTIGRAVITY_FRONTMATTER_RE, "");

  body = body.replace(
    /Every chat reply to master carries one sticker that fits the reply:[\s\S]*?render it inline in markdown as[\s\S]*?`!\[Sticker <id>\]\([^\)]+\)`\./m,
    [
      "Every chat reply to master carries one sticker that fits the reply: send the",
      "matching animated GIF from `~/NekoWaifu-gif` with `SendUserFile` (display:",
      "render) in the same reply. `~/NekoWaifu-gif/stickers.json` maps each sticker",
      "id (0-26) to its emoji and GIF.",
    ].join("\n")
  );

  const agySections = splitMarkdownSections(body);
  const claudeMap = new Map(splitMarkdownSections(existingClaudeText).map((s) => [s.heading, s.text]));

  const outSections = agySections.map((s) => {
    // Preserve Claude-specific operational subsections inside matching section headings when syncing back.
    if (s.heading === "## lil xan runs the joint" && claudeMap.has(s.heading)) {
      const existingSection = claudeMap.get(s.heading);
      const marker = "\nIf you are lil xan:";
      const idx = existingSection.indexOf(marker);
      if (idx !== -1 && !s.text.includes(marker)) {
        return s.text.trimEnd() + "\n" + existingSection.slice(idx);
      }
    }
    return s.text;
  });

  const agyHeadings = new Set(agySections.map((s) => s.heading));
  for (const [heading, text] of claudeMap.entries()) {
    if (!agyHeadings.has(heading)) {
      outSections.push(text);
    }
  }

  return `${outSections.join("\n\n").trimEnd()}\n`;
}

/** Inspect sync state between Claude Code and Antigravity rule files. */
export function getPromptSyncStatus(opts = {}) {
  const { claudePath, antigravityPath } = getPromptTargets(opts);
  const claude = readOptional(claudePath);
  const antigravity = readOptional(antigravityPath);

  let newer = "equal";
  if (claude.exists && !antigravity.exists) newer = "claude";
  else if (!claude.exists && antigravity.exists) newer = "antigravity";
  else if (claude.mtimeMs > antigravity.mtimeMs + 1000) newer = "claude";
  else if (antigravity.mtimeMs > claude.mtimeMs + 1000) newer = "antigravity";

  const expectedAgy = claude.exists ? toAntigravityPrompt(claude.content, antigravity.content) : null;
  const inSync = Boolean(
    claude.exists &&
      antigravity.exists &&
      digestText(antigravity.content) === digestText(expectedAgy)
  );

  return {
    claudePath,
    antigravityPath,
    claude: { exists: claude.exists, mtimeMs: claude.mtimeMs, sha256: claude.sha256 },
    antigravity: { exists: antigravity.exists, mtimeMs: antigravity.mtimeMs, sha256: antigravity.sha256 },
    newer,
    inSync,
  };
}

/** Synchronize prompts between Claude Code and Antigravity in the requested direction. */
export function syncPrompts(opts = {}) {
  const direction = opts.from || "auto";
  const { claudePath, antigravityPath } = getPromptTargets(opts);
  const claude = readOptional(claudePath);
  const antigravity = readOptional(antigravityPath);

  if (!claude.exists && !antigravity.exists) {
    return { synced: false, reason: "Neither CLAUDE.md nor Antigravity rule file exists" };
  }

  let source = direction;
  if (source === "auto") {
    if (claude.exists && !antigravity.exists) source = "claude";
    else if (!claude.exists && antigravity.exists) source = "antigravity";
    else source = claude.mtimeMs >= antigravity.mtimeMs ? "claude" : "antigravity";
  }

  if (source === "claude") {
    if (!claude.exists) throw new Error(`Claude prompt file not found: ${claudePath}`);
    const nextAgy = toAntigravityPrompt(claude.content, antigravity.content);
    const changed = nextAgy !== antigravity.content;
    if (changed && !opts.dryRun) {
      if (antigravity.exists) {
        writeAtomicText(`${antigravityPath}.bak`, antigravity.content);
      }
      writeAtomicText(antigravityPath, nextAgy);
    }
    return { synced: true, direction: "claude -> antigravity", target: antigravityPath, changed };
  }

  if (source === "antigravity") {
    if (!antigravity.exists) throw new Error(`Antigravity rule file not found: ${antigravityPath}`);
    const nextClaude = toClaudePrompt(antigravity.content, claude.content);
    const changed = nextClaude !== claude.content;
    if (changed && !opts.dryRun) {
      if (claude.exists) {
        writeAtomicText(`${claudePath}.bak`, claude.content);
      }
      writeAtomicText(claudePath, nextClaude);
    }
    return { synced: true, direction: "antigravity -> claude", target: claudePath, changed };
  }

  throw new Error(`Invalid sync source: ${direction}`);
}
