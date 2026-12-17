/** Small JSONC editor for the global OpenCode plugin array.
 *
 * Scans strings and comments as tokens so edits never match a quoted value in
 * an unrelated setting. It preserves the original file, comments and order.
 */
export function scanJsonc(source) {
  if (typeof source !== "string") throw new TypeError("Expected JSONC text");
  const tokens = [];
  const stringRanges = [];
  let sanitized = "";
  for (let i = 0; i < source.length;) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '"') {
      const start = i++;
      while (i < source.length) {
        if (source[i] === "\\") { i += 2; continue; }
        if (source[i++] === '"') break;
      }
      if (source[i - 1] !== '"') throw new Error("Unterminated JSONC string");
      const literal = source.slice(start, i);
      tokens.push({ type: "string", value: JSON.parse(literal), start, end: i });
      stringRanges.push([start, i]);
      sanitized += literal;
      continue;
    }
    if (ch === "/" && next === "/") {
      const start = i;
      i += 2;
      while (i < source.length && source[i] !== "\n") i++;
      sanitized += " ".repeat(i - start);
      continue;
    }
    if (ch === "/" && next === "*") {
      const start = i;
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) i++;
      if (i === source.length) throw new Error("Unterminated JSONC comment");
      i += 2;
      sanitized += source.slice(start, i).replace(/[^\r\n]/g, " ");
      continue;
    }
    if ("{}[]:,".includes(ch)) {
      tokens.push({ type: ch, start: i, end: i + 1 });
    }
    sanitized += ch;
    i++;
  }
  let cleaned = "";
  let stringRangeIndex = 0;
  for (let i = 0; i < sanitized.length; i++) {
    while (stringRangeIndex < stringRanges.length && i >= stringRanges[stringRangeIndex][1]) stringRangeIndex++;
    const inString = stringRangeIndex < stringRanges.length && i >= stringRanges[stringRangeIndex][0];
    if (!inString && sanitized[i] === ",") {
      let j = i + 1;
      while (/\s/.test(sanitized[j] || "") && j < sanitized.length) j++;
      if (sanitized[j] === "]" || sanitized[j] === "}") {
        cleaned += " ";
        continue;
      }
    }
    cleaned += sanitized[i];
  }
  const value = JSON.parse(cleaned);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("OpenCode global config must be a JSON object");
  }
  return { tokens, value };
}

function location(source) {
  const { tokens, value } = scanJsonc(source);
  let depth = 0;
  let plugins = null;
  let rootClose = null;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.type === "{" || tok.type === "[") { depth++; continue; }
    if (tok.type === "}" || tok.type === "]") {
      if (depth === 1 && tok.type === "}") rootClose = i;
      depth--;
      continue;
    }
    if (depth === 1 && tok.type === "string" && tokens[i + 1]?.type === ":" && tok.value === "plugins") {
      if (plugins !== null) throw new Error("Duplicate top-level OpenCode plugins field");
      if (tokens[i + 2]?.type !== "[") throw new Error("OpenCode plugins setting must be an array");
      const open = i + 2;
      let level = 0;
      let close = -1;
      for (let j = open; j < tokens.length; j++) {
        if (tokens[j].type === "[") level++;
        else if (tokens[j].type === "]" && --level === 0) { close = j; break; }
      }
      if (close < 0) throw new Error("Malformed OpenCode plugins array");
      plugins = { key: i, open, close };
    }
  }
  if (rootClose === null || tokens[0]?.type !== "{" || depth !== 0) {
    throw new Error("Malformed OpenCode global config object");
  }
  if (plugins && (!Array.isArray(value.plugins) || value.plugins.some((p) => typeof p !== "string" && !p?.package))) {
    throw new Error("Unsupported OpenCode plugins configuration");
  }
  return { tokens, value, plugins, rootClose };
}

function assertEditedJsonc(content) {
  scanJsonc(content);
  return content;
}

export function addPluginToJsonc(source, pluginPath) {
  const { tokens, value, plugins, rootClose } = location(source);
  if (value.plugins?.includes(pluginPath)) return { text: source, changed: false };
  const literal = JSON.stringify(pluginPath);
  if (plugins) {
    const closing = tokens[plugins.close].start;
    const hasItems = value.plugins.length > 0;
    const trailing = tokens[plugins.close - 1]?.type === ",";
    const separator = hasItems && !trailing ? "," : "";
    const newText = source.slice(0, closing) + separator + "\n    " + literal + "\n  " + source.slice(closing);
    return { text: assertEditedJsonc(newText), changed: true };
  }
  const closing = tokens[rootClose].start;
  const hasKeys = Object.keys(value).length > 0;
  const trailing = tokens[rootClose - 1]?.type === ",";
  const prefix = hasKeys && !trailing ? "," : "";
  const newText = source.slice(0, closing) + prefix + "\n  \"plugins\": [" + literal + "]\n" + source.slice(closing);
  return { text: assertEditedJsonc(newText), changed: true };
}

export function removePluginFromJsonc(source, pluginPath) {
  let text = source;
  let changed = false;
  while (true) {
    const { tokens, plugins } = location(text);
    if (!plugins) break;
    let target = -1;
    let depth = 0;
    for (let i = plugins.open; i <= plugins.close; i++) {
      const token = tokens[i];
      if (token.type === "[" || token.type === "{") { depth++; continue; }
      if (token.type === "]" || token.type === "}") { depth--; continue; }
      if (depth === 1 && token.type === "string" && token.value === pluginPath) {
        target = i;
        break;
      }
    }
    if (target < 0) break;
    const prev = tokens[target - 1];
    const next = tokens[target + 1];
    const start = prev?.type === "," ? prev.start : tokens[target].start;
    const end = prev?.type === "," ? tokens[target].end : next?.type === "," ? next.end : tokens[target].end;
    text = assertEditedJsonc(text.slice(0, start) + text.slice(end));
    changed = true;
  }
  return { text, changed };
}
