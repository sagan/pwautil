import hljs from "highlight.js/lib/common";

export type LanguageId =
  | "plaintext"
  | "javascript"
  | "typescript"
  | "json"
  | "xml"
  | "css"
  | "scss"
  | "less"
  | "markdown"
  | "yaml"
  | "ini"
  | "python"
  | "java"
  | "c"
  | "cpp"
  | "csharp"
  | "go"
  | "rust"
  | "sql"
  | "bash"
  | "php"
  | "ruby"
  | "swift"
  | "kotlin"
  | "lua"
  | "perl"
  | "r"
  | "graphql"
  | "diff"
  | "makefile";

export interface LanguageOption {
  id: LanguageId;
  label: string;
  extensions: string[];
  prettierSupported?: boolean;
}

export const LANGUAGE_OPTIONS: LanguageOption[] = [
  { id: "plaintext", label: "Plain Text", extensions: ["txt", "text", "log", "csv", "tsv"] },
  { id: "javascript", label: "JavaScript", extensions: ["js", "mjs", "cjs", "jsx"], prettierSupported: true },
  { id: "typescript", label: "TypeScript", extensions: ["ts", "mts", "cts", "tsx"], prettierSupported: true },
  { id: "json", label: "JSON", extensions: ["json", "jsonc", "geojson"], prettierSupported: true },
  { id: "xml", label: "HTML / XML", extensions: ["html", "htm", "xml", "svg", "xhtml", "vue", "svelte", "plist"], prettierSupported: true },
  { id: "css", label: "CSS", extensions: ["css"], prettierSupported: true },
  { id: "scss", label: "SCSS", extensions: ["scss"], prettierSupported: true },
  { id: "less", label: "Less", extensions: ["less"], prettierSupported: true },
  { id: "markdown", label: "Markdown", extensions: ["md", "markdown", "mdx"], prettierSupported: true },
  { id: "yaml", label: "YAML", extensions: ["yml", "yaml"], prettierSupported: true },
  { id: "ini", label: "INI / TOML / Config", extensions: ["ini", "toml", "conf", "cfg", "env", "properties"] },
  { id: "python", label: "Python", extensions: ["py", "pyw", "pyi"] },
  { id: "java", label: "Java", extensions: ["java"] },
  { id: "c", label: "C", extensions: ["c", "h"] },
  { id: "cpp", label: "C++", extensions: ["cpp", "cc", "cxx", "hpp", "hh", "hxx"] },
  { id: "csharp", label: "C#", extensions: ["cs"] },
  { id: "go", label: "Go", extensions: ["go"] },
  { id: "rust", label: "Rust", extensions: ["rs"] },
  { id: "sql", label: "SQL", extensions: ["sql"] },
  { id: "bash", label: "Shell / Bash", extensions: ["sh", "bash", "zsh", "fish", "ksh"] },
  { id: "php", label: "PHP", extensions: ["php", "phtml"] },
  { id: "ruby", label: "Ruby", extensions: ["rb", "rake", "gemspec"] },
  { id: "swift", label: "Swift", extensions: ["swift"] },
  { id: "kotlin", label: "Kotlin", extensions: ["kt", "kts"] },
  { id: "lua", label: "Lua", extensions: ["lua"] },
  { id: "perl", label: "Perl", extensions: ["pl", "pm"] },
  { id: "r", label: "R", extensions: ["r"] },
  { id: "graphql", label: "GraphQL", extensions: ["graphql", "gql"], prettierSupported: true },
  { id: "diff", label: "Diff / Patch", extensions: ["diff", "patch"] },
  { id: "makefile", label: "Makefile", extensions: ["mk", "mak"] },
];

const EXT_TO_LANG = new Map<string, LanguageId>();
for (const lang of LANGUAGE_OPTIONS) {
  for (const ext of lang.extensions) {
    EXT_TO_LANG.set(ext.toLowerCase(), lang.id);
  }
}

export function detectLanguageFromFilename(filename: string): LanguageId {
  const base = filename.split(/[/\\]/).pop()?.toLowerCase() ?? "";
  if (!base) return "plaintext";

  if (base === "makefile" || base === "gnumakefile") return "makefile";
  if (base === ".bashrc" || base === ".zshrc" || base === ".profile") return "bash";
  if (base === ".env" || base.startsWith(".env.")) return "ini";
  if (base === ".gitignore" || base === ".dockerignore") return "plaintext";

  const dotIdx = base.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === base.length - 1) return "plaintext";
  const ext = base.slice(dotIdx + 1);
  return EXT_TO_LANG.get(ext) ?? "plaintext";
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Highlight code with highlight.js for rendering inside the synchronized <pre><code> overlay.
 * Appends a trailing space when the code ends with a newline so empty trailing lines
 * maintain identical vertical height to the overlaid <textarea>.
 */
export function highlightCode(code: string, language: LanguageId): string {
  if (!code) return "";

  let html: string;
  if (language === "plaintext") {
    html = escapeHtml(code);
  } else {
    try {
      if (hljs.getLanguage(language)) {
        html = hljs.highlight(code, { language, ignoreIllegals: true }).value;
      } else {
        html = escapeHtml(code);
      }
    } catch {
      html = escapeHtml(code);
    }
  }

  // Ensure a trailing newline renders as an actual empty line matching <textarea> height
  if (code.endsWith("\n")) {
    html += " ";
  }
  return html;
}
