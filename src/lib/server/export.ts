/** CSV and JSON text for files the user asks DBX to save. */
export type Cell = string | number | boolean | null;

function csvCell(value: Cell): string {
  if (value === null) return "";
  let text = String(value);
  // Spreadsheets run cells that start like a formula; server text is untrusted.
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export const toCsv = (header: string[], rows: Cell[][]) => [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";

export const toJson = (header: string[], rows: Cell[][]) =>
  JSON.stringify(rows.map((row) => Object.fromEntries(header.map((name, index) => [name, row[index] ?? null]))), null, 2) + "\n";
