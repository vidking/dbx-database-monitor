/** Side-by-side variables or status values of comparable servers. */
export interface Column<T> {
  connectionId: string;
  server: string;
  items: Map<string, T>;
}

export interface ComparisonRow<T> {
  name: string;
  cells: (T | null)[];
  differs: boolean;
}

/**
 * `value` is what is compared. A name a server does not report counts as a
 * difference only when another server does report it.
 */
export function compare<T>(columns: Column<T>[], value: (item: T) => string | null): ComparisonRow<T>[] {
  const names = [...new Set(columns.flatMap((column) => [...column.items.keys()]))].sort((a, b) => a.localeCompare(b));
  return names.map((name) => {
    const cells = columns.map((column) => column.items.get(name) ?? null);
    const seen = new Set(cells.map((item) => (item === null ? "\u0000missing" : (value(item) ?? "\u0000null"))));
    return { name, cells, differs: seen.size > 1 };
  });
}
