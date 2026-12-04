import type { Counters, Rates } from "./types";

export interface CounterSample {
  takenAt: number;
  counters: Counters;
}

/** Null when either side is unknown or the counter was reset. */
function delta(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || current < previous) return null;
  return current - previous;
}

export function computeRates(previous: CounterSample | null, current: CounterSample): Rates {
  const seconds = previous ? (current.takenAt - previous.takenAt) / 1000 : 0;
  const diff = (key: keyof Counters) => (previous && seconds > 0 ? delta(current.counters[key], previous.counters[key]) : null);
  const perSecond = (value: number | null) => (value === null ? null : value / seconds);
  const commits = diff("commits");
  const rollbacks = diff("rollbacks");
  const read = diff("blocksRead");
  const hit = diff("blocksHit");
  return {
    transactionsPerS: commits === null || rollbacks === null ? null : perSecond(commits + rollbacks),
    rollbacksPerS: perSecond(rollbacks),
    // No block access in the interval means there is no ratio to report.
    cacheHitRatio: read === null || hit === null || read + hit === 0 ? null : hit / (read + hit),
    rowsReturnedPerS: perSecond(diff("rowsReturned")),
    rowsWrittenPerS: perSecond(diff("rowsWritten")),
    newDeadlocks: diff("deadlocks"),
  };
}
