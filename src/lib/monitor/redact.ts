/**
 * Masks literals and comments in SQL shown on screen. This protects against
 * shoulder surfing and screenshots; it is a display filter, not a security
 * boundary.
 */
const TOKEN = new RegExp(
  [
    String.raw`(?<comment>--[^\n]*|\/\*[\s\S]*?(?:\*\/|$))`,
    // E'' strings honour backslash escapes. Unterminated (truncated) literals
    // are masked to the end of the text.
    String.raw`(?<estring>(?<![A-Za-z0-9_$])[eE]'(?:\\[\s\S]|''|[^'\\])*(?:'|\\?$))`,
    String.raw`(?<string>'(?:''|[^'])*(?:'|$))`,
    String.raw`(?<identifier>"(?:""|[^"])*(?:"|$)|[A-Za-z_\u0080-￿][A-Za-z0-9_$\u0080-￿]*)`,
    String.raw`(?<param>\$\d+)`,
    String.raw`(?<dollar>\$(?<tag>[A-Za-z_]\w*|)\$[\s\S]*?(?:\$\k<tag>\$|$))`,
    String.raw`(?<number>(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)`,
  ].join("|"),
  "g",
);

export function redactSql(sql: string): string {
  return sql.replace(TOKEN, (match: string, ...args: unknown[]) => {
    const groups = args[args.length - 1] as Record<string, string | undefined>;
    if (groups.comment !== undefined) return match.startsWith("--") ? "--…" : "/*…*/";
    if (groups.estring !== undefined || groups.string !== undefined || groups.dollar !== undefined) return "'?'";
    if (groups.number !== undefined) return "?";
    return match;
  });
}
