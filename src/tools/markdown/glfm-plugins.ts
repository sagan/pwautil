import type MarkdownIt from "markdown-it";
import katex from "katex";

type MarkdownItInstance = InstanceType<typeof MarkdownIt>;

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Render LaTeX math expression to HTML via KaTeX.
 */
export function renderKatex(tex: string, displayMode: boolean): string {
  const trimmed = tex.trim();
  if (!trimmed) return "";
  try {
    const html = katex.renderToString(trimmed, {
      displayMode,
      throwOnError: false,
      strict: "ignore",
      trust: false,
    });
    return displayMode ? `<div class="math-block">${html}</div>` : `<span class="math-inline">${html}</span>`;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return displayMode
      ? `<div class="math-block math-error" title="${escapeHtml(msg)}"><code>${escapeHtml(trimmed)}</code></div>`
      : `<span class="math-inline math-error" title="${escapeHtml(msg)}"><code>${escapeHtml(trimmed)}</code></span>`;
  }
}

/**
 * KaTeX LaTeX Math Plugin for markdown-it (GitHub & GitLab GLFM compatible):
 * - Block math: `$$ ... $$` (multi-line or single-line)
 * - GitLab/GitHub backtick inline math: `` $`...`$ ``
 * - GitHub inline math: `$...$` (currency-safe: ignores `$100` / `$ 5`)
 */
export function katexMathPlugin(md: MarkdownItInstance) {
  // 1. Block math rule: $$ ... $$
  md.block.ruler.after("blockquote", "math_block", (state, startLine, endLine, silent) => {
    const startPos = state.bMarks[startLine] + state.tShift[startLine];
    const maxPos = state.eMarks[startLine];

    if (startPos + 2 > maxPos) return false;
    if (state.src.slice(startPos, startPos + 2) !== "$$") return false;

    const firstLineRest = state.src.slice(startPos + 2, maxPos);

    // Single-line display math: $$ E = mc^2 $$
    const closeInFirst = firstLineRest.indexOf("$$");
    if (closeInFirst !== -1 && firstLineRest.slice(closeInFirst + 2).trim() === "") {
      if (silent) return true;
      const content = firstLineRest.slice(0, closeInFirst).trim();
      const token = state.push("math_block", "div", 0);
      token.block = true;
      token.content = content;
      token.map = [startLine, startLine + 1];
      token.markup = "$$";
      state.line = startLine + 1;
      return true;
    }

    // Multi-line display math
    let nextLine = startLine;
    let foundClose = false;
    let lastLineContent = "";

    while (++nextLine < endLine) {
      const lineStart = state.bMarks[nextLine] + state.tShift[nextLine];
      const lineMax = state.eMarks[nextLine];
      const lineText = state.src.slice(lineStart, lineMax);
      const trimmed = lineText.trim();
      if (trimmed.endsWith("$$")) {
        lastLineContent = trimmed.slice(0, -2).trim();
        foundClose = true;
        break;
      }
    }

    if (!foundClose) return false;
    if (silent) return true;

    const middleLines: string[] = [];
    if (firstLineRest.trim()) middleLines.push(firstLineRest.trim());
    for (let l = startLine + 1; l < nextLine; l++) {
      middleLines.push(state.src.slice(state.bMarks[l], state.eMarks[l]));
    }
    if (lastLineContent) middleLines.push(lastLineContent);

    const token = state.push("math_block", "div", 0);
    token.block = true;
    token.content = middleLines.join("\n").trim();
    token.map = [startLine, nextLine + 1];
    token.markup = "$$";
    state.line = nextLine + 1;
    return true;
  });

  // 2. Inline math rule: $`...`$ (GLFM/GitHub) and $...$ (GitHub)
  md.inline.ruler.before("escape", "math_inline", (state, silent) => {
    const start = state.pos;
    const src = state.src;
    const max = state.posMax;

    if (src.charCodeAt(start) !== 0x24 /* $ */) return false;
    // Ignore escaped \$
    if (start > 0 && src.charCodeAt(start - 1) === 0x5c /* \ */) return false;

    // Case A: $`...`$ (GitLab & GitHub backtick inline math)
    if (start + 2 < max && src.charCodeAt(start + 1) === 0x60 /* ` */) {
      const closeIdx = src.indexOf("`$", start + 2);
      if (closeIdx !== -1 && closeIdx > start + 2) {
        if (!silent) {
          const token = state.push("math_inline", "span", 0);
          token.markup = "$`";
          token.content = src.slice(start + 2, closeIdx);
        }
        state.pos = closeIdx + 2;
        return true;
      }
    }

    // Ignore $$ in inline position (handled by block rule or literal)
    if (start + 1 < max && src.charCodeAt(start + 1) === 0x24 /* $ */) return false;

    // Case B: $...$ (GitHub inline math)
    // Opening $ must not be followed by whitespace
    if (start + 1 >= max || /\s/.test(src[start + 1])) return false;

    let pos = start + 1;
    let found = -1;
    while (pos < max) {
      const ch = src.charCodeAt(pos);
      if (ch === 0x5c /* \ */) {
        pos += 2;
        continue;
      }
      if (ch === 0x24 /* $ */) {
        // Closing $ must not be preceded by whitespace, and must not be followed by a digit (currency guard)
        const prevChar = src[pos - 1];
        const nextChar = pos + 1 < max ? src[pos + 1] : "";
        if (!/\s/.test(prevChar) && !/[0-9]/.test(nextChar)) {
          found = pos;
          break;
        }
      }
      pos++;
    }

    if (found === -1 || found === start + 1) return false;
    const content = src.slice(start + 1, found);
    if (!content.trim()) return false;

    if (!silent) {
      const token = state.push("math_inline", "span", 0);
      token.markup = "$";
      token.content = content;
    }
    state.pos = found + 1;
    return true;
  });

  md.renderer.rules.math_block = (tokens, idx) => {
    const token = tokens[idx];
    const rendered = renderKatex(token.content, true);
    const lineAttr = token.map ? ` data-line="${token.map[0]}"` : "";
    return lineAttr ? rendered.replace("<div class=\"math-block\"", `<div class="math-block"${lineAttr}`) + "\n" : rendered + "\n";
  };

  md.renderer.rules.math_inline = (tokens, idx) => renderKatex(tokens[idx].content, false);
}

/**
 * GFM & GLFM Footnotes Plugin:
 * - Definitions: `[^id]: Footnote body` (with optional indented continuation lines)
 * - References: `[^id]`
 */
export function footnotesPlugin(md: MarkdownItInstance) {
  interface FootnoteDef {
    id: string;
    content: string;
    index?: number;
  }

  interface FootnoteEnv {
    __footnotes?: Map<string, FootnoteDef>;
    __footnoteOrder?: FootnoteDef[];
  }

  // Block rule: capture [^id]: ... definitions
  md.block.ruler.before("reference", "footnote_def", (state, startLine, endLine, silent) => {
    const startPos = state.bMarks[startLine] + state.tShift[startLine];
    const maxPos = state.eMarks[startLine];
    const line = state.src.slice(startPos, maxPos);

    const match = line.match(/^\[\^([^\s\]]+)\]:\s*(.*)$/);
    if (!match) return false;
    if (silent) return true;

    const id = match[1];
    const bodyLines: string[] = [match[2]];

    let nextLine = startLine + 1;
    while (nextLine < endLine) {
      const nStart = state.bMarks[nextLine];
      const nMax = state.eMarks[nextLine];
      const raw = state.src.slice(nStart, nMax);
      if (/^(?: {2,}|\t)/.test(raw)) {
        bodyLines.push(raw.replace(/^(?: {2,4}|\t)/, ""));
        nextLine++;
      } else if (raw.trim() === "") {
        // Peek ahead: include blank line only if followed by another indented continuation line
        if (nextLine + 1 < endLine) {
          const afterRaw = state.src.slice(state.bMarks[nextLine + 1], state.eMarks[nextLine + 1]);
          if (/^(?: {2,}|\t)/.test(afterRaw)) {
            bodyLines.push("");
            nextLine++;
            continue;
          }
        }
        break;
      } else {
        break;
      }
    }

    const env = state.env as FootnoteEnv;
    if (!env.__footnotes) env.__footnotes = new Map();
    env.__footnotes.set(id, { id, content: bodyLines.join("\n").trim() });

    state.line = nextLine;
    return true;
  });

  // Inline rule: [^id] references
  md.inline.ruler.after("image", "footnote_ref", (state, silent) => {
    const start = state.pos;
    const src = state.src;
    if (src.charCodeAt(start) !== 0x5b /* [ */ || src.charCodeAt(start + 1) !== 0x5e /* ^ */) {
      return false;
    }

    const closeIdx = src.indexOf("]", start + 2);
    if (closeIdx === -1) return false;

    const id = src.slice(start + 2, closeIdx);
    if (!id || /\s/.test(id)) return false;

    const env = state.env as FootnoteEnv;
    const def = env.__footnotes?.get(id);
    if (!def) return false;

    if (!silent) {
      if (!env.__footnoteOrder) env.__footnoteOrder = [];
      if (def.index === undefined) {
        def.index = env.__footnoteOrder.length + 1;
        env.__footnoteOrder.push(def);
      }
      const token = state.push("footnote_ref", "", 0);
      token.meta = { id: def.id, index: def.index };
    }

    state.pos = closeIdx + 1;
    return true;
  });

  md.renderer.rules.footnote_ref = (tokens, idx) => {
    const { index } = tokens[idx].meta as { id: string; index: number };
    return `<sup class="footnote-ref"><a href="#fn-${index}" id="fnref-${index}">[${index}]</a></sup>`;
  };

  // Core rule: append <section class="footnotes"> at document end when any footnote was referenced
  md.core.ruler.after("inline", "footnote_tail", (state) => {
    const env = state.env as FootnoteEnv;
    const list = env.__footnoteOrder;
    if (!list || list.length === 0) return;

    const htmlParts: string[] = [
      `<section class="footnotes" data-footnotes><hr class="footnotes-sep" /><ol class="footnotes-list">`,
    ];

    for (const def of list) {
      const idx = def.index ?? 0;
      const renderedBody = md.renderInline(def.content);
      htmlParts.push(
        `<li id="fn-${idx}" class="footnote-item"><p>${renderedBody} <a href="#fnref-${idx}" class="footnote-backref" aria-label="Back to reference">↩</a></p></li>`,
      );
    }

    htmlParts.push(`</ol></section>`);

    const token = new state.Token("html_block", "", 0);
    token.content = htmlParts.join("");
    state.tokens.push(token);
  });
}

/**
 * GLFM Definition Lists Plugin:
 *   Term
 *   : Definition 1
 *   : Definition 2
 */
export function definitionListPlugin(md: MarkdownItInstance) {
  md.block.ruler.before("paragraph", "deflist", (state, startLine, endLine, silent) => {
    if (startLine + 1 >= endLine) return false;

    const termStart = state.bMarks[startLine] + state.tShift[startLine];
    const termMax = state.eMarks[startLine];
    const termText = state.src.slice(termStart, termMax).trim();
    if (!termText || termText.startsWith(":") || termText.startsWith("#") || termText.startsWith(">")) {
      return false;
    }

    const nextStart = state.bMarks[startLine + 1] + state.tShift[startLine + 1];
    const nextMax = state.eMarks[startLine + 1];
    const nextText = state.src.slice(nextStart, nextMax);
    if (!/^:\s+/.test(nextText)) return false;

    if (silent) return true;

    const dlOpen = state.push("dl_open", "dl", 1);
    dlOpen.map = [startLine, startLine + 2];

    let line = startLine;
    while (line < endLine) {
      const tStart = state.bMarks[line] + state.tShift[line];
      const tMax = state.eMarks[line];
      const tText = state.src.slice(tStart, tMax).trim();
      if (!tText || tText.startsWith(":")) break;

      if (line + 1 >= endLine) break;
      const dCheckStart = state.bMarks[line + 1] + state.tShift[line + 1];
      const dCheckMax = state.eMarks[line + 1];
      if (!/^:\s+/.test(state.src.slice(dCheckStart, dCheckMax))) break;

      const dtOpen = state.push("dt_open", "dt", 1);
      dtOpen.map = [line, line + 1];
      const dtInline = state.push("inline", "", 0);
      dtInline.content = tText;
      dtInline.children = [];
      state.push("dt_close", "dt", -1);

      line++;
      while (line < endLine) {
        const dStart = state.bMarks[line] + state.tShift[line];
        const dMax = state.eMarks[line];
        const dLine = state.src.slice(dStart, dMax);
        const dMatch = dLine.match(/^:\s+(.*)$/);
        if (!dMatch) break;

        const ddOpen = state.push("dd_open", "dd", 1);
        ddOpen.map = [line, line + 1];
        const ddInline = state.push("inline", "", 0);
        ddInline.content = dMatch[1].trim();
        ddInline.children = [];
        state.push("dd_close", "dd", -1);
        line++;
      }

      // Skip single blank line between terms in the same definition list
      if (line < endLine && state.isEmpty(line)) {
        if (line + 2 < endLine) {
          const afterBlankStart = state.bMarks[line + 2] + state.tShift[line + 2];
          const afterBlankMax = state.eMarks[line + 2];
          if (/^:\s+/.test(state.src.slice(afterBlankStart, afterBlankMax))) {
            line++;
            continue;
          }
        }
        break;
      }
    }

    state.push("dl_close", "dl", -1);
    dlOpen.map = [startLine, line];
    state.line = line;
    return true;
  });
}

// Common GitHub & GitLab Emoji Shortcodes
const EMOJI_MAP: Record<string, string> = {
  "+1": "👍",
  thumbsup: "👍",
  "-1": "👎",
  thumbsdown: "👎",
  "100": "💯",
  smile: "😄",
  smiley: "😃",
  grinning: "😀",
  grin: "😁",
  joy: "😂",
  rofl: "🤣",
  wink: "😉",
  blush: "😊",
  heart_eyes: "😍",
  sunglasses: "😎",
  thinking: "🤔",
  neutral_face: "😐",
  sweat_smile: "😅",
  cry: "😢",
  sob: "😭",
  angry: "😠",
  rage: "😡",
  scream: "😱",
  exploding_head: "🤯",
  partying_face: "🥳",
  wave: "👋",
  clap: "👏",
  pray: "🙏",
  muscle: "💪",
  ok_hand: "👌",
  raised_hands: "🙌",
  point_right: "👉",
  point_left: "👈",
  point_up: "☝️",
  eyes: "👀",
  brain: "🧠",
  heart: "❤️",
  orange_heart: "🧡",
  yellow_heart: "💛",
  green_heart: "💚",
  blue_heart: "💙",
  purple_heart: "💜",
  broken_heart: "💔",
  fire: "🔥",
  sparkles: "✨",
  star: "⭐",
  star2: "🌟",
  zap: "⚡",
  boom: "💥",
  tada: "🎉",
  confetti_ball: "🎊",
  balloon: "🎈",
  trophy: "🏆",
  medal_sports: "🏅",
  rocket: "🚀",
  airplane: "✈️",
  hourglass: "⌛",
  stopwatch: "⏱️",
  clock1: "🕐",
  calendar: "📅",
  bulb: "💡",
  memo: "📝",
  pencil: "📝",
  pencil2: "✏️",
  book: "📖",
  books: "📚",
  bookmark: "🔖",
  link: "🔗",
  paperclip: "📎",
  pushpin: "📌",
  clipboard: "📋",
  file_folder: "📁",
  open_file_folder: "📂",
  page_facing_up: "📄",
  chart_with_upwards_trend: "📈",
  chart_with_downwards_trend: "📉",
  bar_chart: "📊",
  package: "📦",
  wrench: "🔧",
  hammer: "🔨",
  hammer_and_wrench: "🛠️",
  gear: "⚙️",
  nut_and_bolt: "🔩",
  mag: "🔍",
  lock: "🔒",
  unlock: "🔓",
  key: "🔑",
  shield: "🛡️",
  bug: "🐛",
  beetle: "🐞",
  robot: "🤖",
  computer: "💻",
  desktop_computer: "🖥️",
  keyboard: "⌨️",
  globe_with_meridians: "🌐",
  satellite: "📡",
  battery: "🔋",
  electric_plug: "🔌",
  white_check_mark: "✅",
  heavy_check_mark: "✔️",
  ballot_box_with_check: "☑️",
  x: "❌",
  heavy_multiplication_x: "✖️",
  negative_squared_cross_mark: "❎",
  warning: "⚠️",
  no_entry: "⛔",
  prohibited: "🚫",
  rotating_light: "🚨",
  construction: "🚧",
  information_source: "ℹ️",
  question: "❓",
  exclamation: "❗",
  heavy_exclamation_mark: "❗",
  red_circle: "🔴",
  orange_circle: "🟠",
  yellow_circle: "🟡",
  green_circle: "🟢",
  blue_circle: "🔵",
  purple_circle: "🟣",
  white_circle: "⚪",
  black_circle: "⚫",
  speech_balloon: "💬",
  thought_balloon: "💭",
  loudspeaker: "📢",
  mega: "📣",
  bell: "🔔",
  checkered_flag: "🏁",
  triangular_flag_on_post: "🚩",
  recycle: "♻️",
  arrow_right: "➡️",
  arrow_left: "⬅️",
  arrow_up: "⬆️",
  arrow_down: "⬇️",
  coffee: "☕",
  pizza: "🍕",
  beer: "🍺",
};

/**
 * GLFM Inline Extensions Plugin:
 * - Highlight: `==mark==` -> `<mark>mark</mark>`
 * - Superscript: `^sup^` -> `<sup>sup</sup>`
 * - Subscript: `~sub~` -> `<sub>sub</sub>` (single tilde; does not conflict with `~~strike~~`)
 * - Inline diff: `{+ins+}` / `{-del-}`
 * - Emoji shortcodes: `:rocket:`, `:+1:`, `:warning:`, etc.
 */
export function glfmInlinePlugin(md: MarkdownItInstance) {
  // ==highlight==
  md.inline.ruler.before("emphasis", "glfm_mark", (state, silent) => {
    const start = state.pos;
    const src = state.src;
    if (src.slice(start, start + 2) !== "==") return false;
    const closeIdx = src.indexOf("==", start + 2);
    if (closeIdx === -1 || closeIdx === start + 2) return false;
    const inner = src.slice(start + 2, closeIdx);
    if (inner.startsWith(" ") || inner.endsWith(" ")) return false;
    if (!silent) {
      state.push("mark_open", "mark", 1);
      const t = state.push("text", "", 0);
      t.content = inner;
      state.push("mark_close", "mark", -1);
    }
    state.pos = closeIdx + 2;
    return true;
  });

  // ^superscript^
  md.inline.ruler.after("emphasis", "glfm_sup", (state, silent) => {
    const start = state.pos;
    const src = state.src;
    if (src.charCodeAt(start) !== 0x5e /* ^ */) return false;
    const closeIdx = src.indexOf("^", start + 1);
    if (closeIdx === -1 || closeIdx === start + 1) return false;
    const inner = src.slice(start + 1, closeIdx);
    if (/\s/.test(inner)) return false;
    if (!silent) {
      state.push("sup_open", "sup", 1);
      const t = state.push("text", "", 0);
      t.content = inner;
      state.push("sup_close", "sup", -1);
    }
    state.pos = closeIdx + 1;
    return true;
  });

  // ~subscript~ (single tilde only, preserving ~~strikethrough~~)
  md.inline.ruler.after("strikethrough", "glfm_sub", (state, silent) => {
    const start = state.pos;
    const src = state.src;
    if (src.charCodeAt(start) !== 0x7e /* ~ */) return false;
    if (src.charCodeAt(start + 1) === 0x7e /* ~~ */) return false;
    const closeIdx = src.indexOf("~", start + 1);
    if (closeIdx === -1 || closeIdx === start + 1) return false;
    if (src.charCodeAt(closeIdx + 1) === 0x7e) return false;
    const inner = src.slice(start + 1, closeIdx);
    if (/\s/.test(inner)) return false;
    if (!silent) {
      state.push("sub_open", "sub", 1);
      const t = state.push("text", "", 0);
      t.content = inner;
      state.push("sub_close", "sub", -1);
    }
    state.pos = closeIdx + 1;
    return true;
  });

  // {+inserted+} and {-deleted-}
  md.inline.ruler.before("emphasis", "glfm_inline_diff", (state, silent) => {
    const start = state.pos;
    const src = state.src;
    const open = src.slice(start, start + 2);
    if (open !== "{+" && open !== "{-") return false;
    const closeMarker = open === "{+" ? "+}" : "-}";
    const closeIdx = src.indexOf(closeMarker, start + 2);
    if (closeIdx === -1 || closeIdx === start + 2) return false;
    const inner = src.slice(start + 2, closeIdx);
    if (!silent) {
      const tag = open === "{+" ? "ins" : "del";
      const cls = open === "{+" ? "glfm-ins" : "glfm-del";
      const openTok = state.push(`glfm_${tag}_open`, tag, 1);
      openTok.attrSet("class", cls);
      const t = state.push("text", "", 0);
      t.content = inner;
      state.push(`glfm_${tag}_close`, tag, -1);
    }
    state.pos = closeIdx + 2;
    return true;
  });

  // :emoji_shortcode:
  md.inline.ruler.after("emphasis", "glfm_emoji", (state, silent) => {
    const start = state.pos;
    const src = state.src;
    if (src.charCodeAt(start) !== 0x3a /* : */) return false;
    const closeIdx = src.indexOf(":", start + 1);
    if (closeIdx === -1 || closeIdx === start + 1 || closeIdx - start > 36) return false;
    const code = src.slice(start + 1, closeIdx);
    const emoji = EMOJI_MAP[code];
    if (!emoji) return false;
    if (!silent) {
      const t = state.push("text", "", 0);
      t.content = emoji;
    }
    state.pos = closeIdx + 1;
    return true;
  });
}

const CSS_COLOR_RE =
  /^(?:#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|hsla?\(\s*\d{1,3}(?:deg)?\s*,\s*\d{1,3}%\s*,\s*\d{1,3}%(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$/;

/**
 * GitHub & GitLab Color Chip enhancement for inline code: e.g. `#2563eb` or `rgb(37, 99, 235)`.
 */
export function colorChipPlugin(md: MarkdownItInstance) {
  const defaultCodeInline =
    md.renderer.rules.code_inline ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules.code_inline = (tokens, idx, options, env, self) => {
    const content = tokens[idx].content.trim();
    if (CSS_COLOR_RE.test(content)) {
      return `<code>${escapeHtml(content)}<span class="md-color-chip" style="background-color:${escapeHtml(content)}"></span></code>`;
    }
    return defaultCodeInline(tokens, idx, options, env, self);
  };
}
