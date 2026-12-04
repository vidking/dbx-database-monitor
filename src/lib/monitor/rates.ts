import type { Metrics, MetricSpec } from "./types";

export interface CounterSample {
  takenAt: number;
  values: Record<string, number | null>;
  uptimeS: number | null;
}

/** Null when either side is unknown or the counter was reset. */
export function delta(current: number | null | undefined, previous: number | null | undefined): number | null {
  if (current == null || previous == null || current < previous) return null;
  return current - previous;
}

/** A restart resets counters even when the new values happen to be higher. */
export const restarted = (previous: CounterSample, current: CounterSample) =>
  previous.uptimeS !== null && current.uptimeS !== null && current.uptimeS < previous.uptimeS;

export function computeMetrics(previous: CounterSample | null, current: CounterSample, specs: MetricSpec[]): Metrics {
  const base = previous && !restarted(previous, current) ? previous : null;
  const seconds = base ? (current.takenAt - base.takenAt) / 1000 : 0;
  const diff = (key: string) => (base && seconds > 0 ? delta(current.values[key], base.values[key]) : null);
  const gauge = (key: string) => current.values[key] ?? null;

  const compute = (spec: MetricSpec): number | null => {
    switch (spec.kind) {
      case "value":
        return gauge(spec.key);
      case "delta":
        return diff(spec.key);
      case "rate": {
        let total = 0;
        for (const key of spec.keys) {
          const value = diff(key);
          if (value === null) return null;
          total += value;
        }
        return total / seconds;
      }
      case "hitRatio": {
        const hits = diff(spec.hits);
        const misses = diff(spec.misses);
        // No access in the interval means there is no ratio to report.
        return hits === null || misses === null || hits + misses === 0 ? null : hits / (hits + misses);
      }
      case "missRatio": {
        const requests = diff(spec.requests);
        const misses = diff(spec.misses);
        return requests === null || misses === null || requests === 0 ? null : Math.max(0, 1 - misses / requests);
      }
      case "usedRatio": {
        const total = gauge(spec.total);
        const free = gauge(spec.free);
        return total === null || free === null || total <= 0 ? null : (total - free) / total;
      }
    }
  };
  return Object.fromEntries(specs.map((spec) => [spec.label, compute(spec)]));
}
