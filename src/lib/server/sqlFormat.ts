const CLAUSE = /\s+\b(FROM|WHERE|GROUP BY|ORDER BY|HAVING|LIMIT|(?:LEFT |RIGHT |INNER |CROSS |FULL )?(?:OUTER )?JOIN|UNION(?: ALL)?|VALUES|SET)\b/gi;

/**
 * Breaks a statement before its main clauses, for reading only. Quoted text
 * and comments are left exactly as they are.
 */
export function formatSql(sql: string): string {
  return sql
    .split(/('(?:[^'\\]|\\.|'')*'|"(?:[^"\\]|\\.|"")*"|`[^`]*`|\/\*[\s\S]*?\*\/|--[^\n]*)/)
    .map((part, index) => (index % 2 ? part : part.replace(CLAUSE, "\n$1")))
    .join("")
    .trim();
}
