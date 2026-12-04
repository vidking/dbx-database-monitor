import type { Session } from "./types";

export interface BlockingNode {
  pid: number;
  /** Null for prepared transactions (pid 0) and sessions missing from the sample. */
  session: Session | null;
  blocked: BlockingNode[];
  /** True when this PID already appears higher in the same branch. */
  cycle: boolean;
}

/**
 * Builds a forest whose roots block others without being blocked. Cycles (a
 * deadlock caught before the server resolves it) are cut and flagged.
 */
export function buildBlockingTree(sessions: Session[]): BlockingNode[] {
  const byPid = new Map(sessions.map((session) => [session.pid, session]));
  const children = new Map<number, number[]>();
  for (const session of sessions) {
    for (const blocker of new Set(session.blockedBy)) {
      children.set(blocker, [...(children.get(blocker) ?? []), session.pid]);
    }
  }

  const visited = new Set<number>();
  const build = (pid: number, ancestors: Set<number>): BlockingNode => {
    visited.add(pid);
    const session = byPid.get(pid) ?? null;
    if (ancestors.has(pid)) return { pid, session, blocked: [], cycle: true };
    const path = new Set(ancestors).add(pid);
    return { pid, session, cycle: false, blocked: (children.get(pid) ?? []).map((child) => build(child, path)) };
  };

  const blockers = [...children.keys()].sort((a, b) => a - b);
  const roots = blockers.filter((pid) => (byPid.get(pid)?.blockedBy.length ?? 0) === 0).map((pid) => build(pid, new Set()));
  // Whatever is left only participates in cycles.
  for (const pid of blockers) {
    if (!visited.has(pid)) roots.push(build(pid, new Set()));
  }
  return roots;
}
