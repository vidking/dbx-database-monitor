export const UNAVAILABLE = "—";

export function formatNumber(value: number | null, digits = 0): string {
  return value === null ? UNAVAILABLE : value.toLocaleString(undefined, { maximumFractionDigits: digits });
}

export function formatPercent(ratio: number | null): string {
  return ratio === null ? UNAVAILABLE : `${(ratio * 100).toFixed(1)}%`;
}

export function formatBytes(value: number | null): string {
  if (value === null) return UNAVAILABLE;
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size.toLocaleString(undefined, { maximumFractionDigits: unit === 0 ? 0 : 1 })} ${units[unit]}`;
}

export function formatMetric(value: number | null, spec: { unit?: "percent" | "bytes"; digits?: number }): string {
  return spec.unit === "percent" ? formatPercent(value) : spec.unit === "bytes" ? formatBytes(value) : formatNumber(value, spec.digits ?? 0);
}

export function formatDuration(seconds: number | null): string {
  if (seconds === null) return UNAVAILABLE;
  const value = Math.max(0, seconds);
  if (value < 1) return `${Math.round(value * 1000)} ms`;
  if (value < 60) return `${value.toFixed(1)} s`;
  const total = Math.floor(value);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m ${total % 60}s`;
}
