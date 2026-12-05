import type { Dialect } from "./types";

/**
 * Masks literals and comments in SQL shown on screen. This protects against
 * shoulder surfing and screenshots; it is a display filter, not a security
 * boundary.
 */
const NUMBER = String.raw`(?<number>(?:0[xX][0-9a-fA-F]+|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?))`;
const BLOCK_COMMENT = String.raw`\/\*[\s\S]*?(?:\*\/|$)`;
const WORD = String.raw`[A-Za-z_\u0080-\uFFFF][A-Za-z0-9_$\u0080-\uFFFF]*`;

/** Unterminated (truncated) literals are masked to the end of the text. */
const PATTERNS: Record<Dialect, RegExp> = {
  postgres: new RegExp(
    [
      String.raw`(?<comment>--[^\n]*|${BLOCK_COMMENT})`,
      // E'' strings honour backslash escapes.
      String.raw`(?<estring>(?<![A-Za-z0-9_$])[eE]'(?:\\[\s\S]|''|[^'\\])*(?:'|\\?$))`,
      String.raw`(?<string>'(?:''|[^'])*(?:'|$))`,
      String.raw`(?<identifier>"(?:""|[^"])*(?:"|$)|${WORD})`,
      String.raw`(?<param>\$\d+)`,
      String.raw`(?<dollar>\$(?<tag>[A-Za-z_]\w*|)\$[\s\S]*?(?:\$\k<tag>\$|$))`,
      NUMBER,
    ].join("|"),
    "g",
  ),
  // MySQL and MariaDB: both quote characters delimit strings and honour
  // backslash escapes; backticks delimit identifiers; # also starts a comment.
  mysql: new RegExp(
    [
      String.raw`(?<comment>(?:--(?=\s|$)|#)[^\n]*|${BLOCK_COMMENT})`,
      String.raw`(?<string>'(?:\\[\s\S]|''|[^'\\])*(?:'|\\?$)|"(?:\\[\s\S]|""|[^"\\])*(?:"|\\?$))`,
      String.raw`(?<identifier>\x60(?:\x60\x60|[^\x60])*(?:\x60|$)|${WORD})`,
      NUMBER,
    ].join("|"),
    "g",
  ),
  clickhouse: new RegExp(
    [
      String.raw`(?<comment>(?:--|#[ !])[^\n]*|${BLOCK_COMMENT})`,
      String.raw`(?<string>'(?:\\[\s\S]|''|[^'\\])*(?:'|\\?$))`,
      String.raw`(?<identifier>"(?:\\[\s\S]|""|[^"\\])*(?:"|$)|\x60(?:\\[\s\S]|\x60\x60|[^\x60\\])*(?:\x60|$)|${WORD})`,
      // Heredoc strings.
      String.raw`(?<dollar>\$(?<tag>[A-Za-z_]\w*|)\$[\s\S]*?(?:\$\k<tag>\$|$))`,
      NUMBER,
    ].join("|"),
    "g",
  ),
  sqlserver: new RegExp(
    [
      String.raw`(?<comment>--[^\n]*|${BLOCK_COMMENT})`,
      String.raw`(?<string>(?:(?<![A-Za-z0-9_$])[nN])?'(?:''|[^'])*(?:'|$))`,
      String.raw`(?<identifier>"(?:""|[^"])*(?:"|$)|\[(?:\]\]|[^\]])*(?:\]|$)|@{0,2}${WORD})`,
      NUMBER,
    ].join("|"),
    "g",
  ),
  oracle: new RegExp(
    [
      String.raw`(?<comment>--[^\n]*|${BLOCK_COMMENT})`,
      // q'[...]' quoting, with its paired and single-character delimiters.
      String.raw`(?<estring>(?<![A-Za-z0-9_$])[nN]?[qQ]'(?:\[[\s\S]*?(?:\]'|$)|\([\s\S]*?(?:\)'|$)|\{[\s\S]*?(?:\}'|$)|<[\s\S]*?(?:>'|$)|(?<q>[^\s\[({<])[\s\S]*?(?:\k<q>'|$)))`,
      String.raw`(?<string>'(?:''|[^'])*(?:'|$))`,
      String.raw`(?<identifier>"[^"]*(?:"|$)|:?${WORD}|:\d+)`,
      NUMBER,
    ].join("|"),
    "g",
  ),
  sqlite: new RegExp(
    [
      String.raw`(?<comment>--[^\n]*|${BLOCK_COMMENT})`,
      String.raw`(?<string>'(?:''|[^'])*(?:'|$))`,
      String.raw`(?<identifier>"(?:""|[^"])*(?:"|$)|\x60[^\x60]*(?:\x60|$)|\[[^\]]*(?:\]|$)|\?\d+|${WORD})`,
      NUMBER,
    ].join("|"),
    "g",
  ),
  // Backslashes escape inside quotes, $$ delimits strings, // also comments.
  snowflake: new RegExp(
    [
      String.raw`(?<comment>(?:--|\/\/)[^\n]*|${BLOCK_COMMENT})`,
      String.raw`(?<string>'(?:\\[\s\S]|''|[^'\\])*(?:'|\\?$))`,
      String.raw`(?<dollar>\$\$[\s\S]*?(?:\$\$|$))`,
      String.raw`(?<identifier>"(?:""|[^"])*(?:"|$)|:?${WORD}|:\d+|\$\d+)`,
      NUMBER,
    ].join("|"),
    "g",
  ),
  // DuckDB follows PostgreSQL's lexical rules.
  duckdb: /(?:)/g,
};
PATTERNS.duckdb = PATTERNS.postgres;

export function redactSql(sql: string, dialect: Dialect = "postgres"): string {
  return sql.replace(PATTERNS[dialect], (match: string, ...args: unknown[]) => {
    const groups = args[args.length - 1] as Record<string, string | undefined>;
    if (groups.comment !== undefined) return match.startsWith("/*") ? "/*…*/" : match.startsWith("#") ? "#…" : "--…";
    if (groups.estring !== undefined || groups.string !== undefined || groups.dollar !== undefined) return "'?'";
    if (groups.number !== undefined) return "?";
    return match;
  });
}
