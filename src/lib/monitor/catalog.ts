/** Server variables and status values, common to every engine. */
import { delta } from "./rates";
import type { StatusData, StatusItem, Variable } from "./types";
import { toNumber } from "./value";

const SENSITIVE = /passw|secret|token|_auth$|auth_string|conninfo|credential|private|_command$|init_connect|init_slave|init_replica|connection_string/i;
const HARMLESS = /^(|on|off|true|false|yes|no|-?\d+(\.\d+)?)$/i;

export const isSensitive = (name: string, value: string | null) => SENSITIVE.test(name) && value !== null && !HARMLESS.test(value);

export function variable(name: string, value: string | null, details: Partial<Variable> = {}): Variable {
  return {
    name,
    value,
    unit: null,
    description: null,
    defaultValue: null,
    type: null,
    modifiable: null,
    sensitive: isSensitive(name, value) || isSensitive(name, details.defaultValue ?? null),
    ...details,
  };
}

export const statusItem = (name: string, value: string | null, kind: StatusItem["kind"]): StatusItem => ({ name, value, kind, delta: null, rate: null });

/**
 * Adds the change since the previous sample. A restart or a statistics reset
 * leaves it unknown instead of producing a negative or inflated rate.
 */
export function withRates(previous: { takenAt: number; data: StatusData } | null, current: StatusData, takenAt: number): StatusData {
  if (!previous) return current;
  const before = previous.data.uptimeS;
  if (before !== null && current.uptimeS !== null && current.uptimeS < before) return current;
  const seconds = (takenAt - previous.takenAt) / 1000;
  const values = new Map(previous.data.items.map((item) => [item.name, toNumber(item.value)]));
  return {
    uptimeS: current.uptimeS,
    items: current.items.map((item) => {
      if (item.kind !== "counter" || seconds <= 0) return item;
      const change = delta(toNumber(item.value), values.get(item.name));
      return { ...item, delta: change, rate: change === null ? null : change / seconds };
    }),
  };
}
