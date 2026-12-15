let prettierModulePromise: Promise<{
  formatWithCursor: (
    source: string,
    options: Record<string, unknown>,
  ) => Promise<{ formatted: string; cursorOffset: number }>;
  markdownPlugin: unknown;
}> | null = null;

async function loadPrettier() {
  if (!prettierModulePromise) {
    prettierModulePromise = Promise.all([
      import("prettier/standalone"),
      import("prettier/plugins/markdown"),
    ]).then(([standalone, mdPlugin]) => ({
      formatWithCursor: standalone.formatWithCursor as (
        source: string,
        options: Record<string, unknown>,
      ) => Promise<{ formatted: string; cursorOffset: number }>,
      markdownPlugin: mdPlugin.default ?? mdPlugin,
    }));
  }
  return prettierModulePromise;
}

/**
 * Format Markdown using Prettier's browser-standalone engine while preserving cursor offset.
 */
export async function formatMarkdownWithPrettier(
  source: string,
  cursorOffset = 0,
): Promise<{ formatted: string; cursorOffset: number; changed: boolean }> {
  if (!source.trim()) {
    return { formatted: source, cursorOffset, changed: false };
  }

  const { formatWithCursor, markdownPlugin } = await loadPrettier();
  const safeCursor = Math.max(0, Math.min(cursorOffset, source.length));

  const result = await formatWithCursor(source, {
    parser: "markdown",
    plugins: [markdownPlugin],
    cursorOffset: safeCursor,
    proseWrap: "preserve",
    tabWidth: 2,
    useTabs: false,
  });

  return {
    formatted: result.formatted,
    cursorOffset: Math.max(0, Math.min(result.cursorOffset, result.formatted.length)),
    changed: result.formatted !== source,
  };
}
