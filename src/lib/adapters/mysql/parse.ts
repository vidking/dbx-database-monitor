/** Turns result rows of the MySQL family into the neutral model. */
import type { Digest, Lock, ReplicationChannel, ScheduledEvent, Session } from "../../monitor/types";
import { toBool, toNumber, toText } from "../../monitor/value";

type Row = Record<string, unknown>;

const flag = (value: unknown) => toBool(value) ?? (toNumber(value) === null ? null : toNumber(value) !== 0);

function backendType(user: string | null, command: string): string {
  if (command.startsWith("Binlog Dump")) return "replication";
  if (user === "system user") return "system";
  if (user === "event_scheduler") return "event scheduler";
  if (command === "Daemon") return "system";
  return "client backend";
}

export function session(row: Row, monitorTag: string): Session | null {
  const pid = toNumber(row.pid);
  if (pid === null) return null;
  const command = toText(row.command) ?? "";
  const user = toText(row.user_name);
  const type = backendType(user, command);
  const time = toNumber(row.time_s);
  const age = time === null || time < 0 ? null : time;
  const query = toText(row.query);
  const state = command === "Sleep" ? "idle" : command === "Query" || command === "Execute" ? "active" : command.toLowerCase() || null;
  const threadState = toText(row.thread_state) || null;
  return {
    pid,
    leaderPid: null,
    database: toText(row.database_name),
    user,
    application: toText(row.application_name),
    client: toText(row.client) || null,
    backendType: type,
    state,
    command: command || null,
    waitEventType: threadState === null ? null : /\block\b/i.test(threadState) ? "Lock" : "Thread state",
    waitEvent: threadState,
    xactAgeS: null,
    queryAgeS: state === "active" ? age : null,
    stateAgeS: age,
    backendAgeS: null,
    query,
    queryTruncated: flag(row.query_truncated) === true,
    restricted: false,
    blockedBy: [],
    isMonitor: query?.includes(monitorTag) === true,
    transaction: null,
  };
}

export function attachTransaction(sessions: Map<number, Session>, row: Row): void {
  const target = sessions.get(toNumber(row.pid) ?? -1);
  if (!target) return;
  const state = toText(row.trx_state);
  target.transaction = {
    state,
    isolation: toText(row.isolation),
    rowsLocked: toNumber(row.rows_locked),
    rowsModified: toNumber(row.rows_modified),
    tablesLocked: toNumber(row.tables_locked),
  };
  const age = toNumber(row.age_s);
  target.xactAgeS = age === null ? null : Math.max(0, age);
  if (target.state === "idle") target.state = "idle in transaction";
  if (state === "LOCK WAIT") {
    target.waitEventType = "Lock";
    target.waitEvent = "InnoDB row or table lock";
  }
}

export function lock(row: Row): Lock {
  return {
    pid: toNumber(row.pid),
    lockType: toText(row.lock_type) ?? "",
    mode: toText(row.mode) ?? "",
    granted: flag(row.granted) !== false,
    database: toText(row.database_name),
    relation: toText(row.relation) || null,
    transactionId: toText(row.transaction_id),
    waitAgeS: toNumber(row.wait_age_s),
  };
}

export function digest(row: Row): Digest {
  return {
    schema: toText(row.schema_name),
    text: toText(row.digest_text),
    calls: toNumber(row.calls),
    totalS: toNumber(row.total_s),
    avgS: toNumber(row.avg_s),
    rowsExamined: toNumber(row.rows_examined),
    rowsSent: toNumber(row.rows_sent),
    tmpTables: toNumber(row.tmp_tables),
    tmpDiskTables: toNumber(row.tmp_disk_tables),
    fullScans: toNumber(row.full_scans),
    noIndexUsed: toNumber(row.no_index_used),
    lastSeen: toText(row.last_seen),
  };
}

export function scheduledEvent(row: Row): ScheduledEvent | null {
  const schema = toText(row.event_schema);
  const name = toText(row.event_name);
  if (schema === null || name === null) return null;
  return {
    schema,
    name,
    definer: toText(row.definer),
    status: toText(row.status),
    type: toText(row.event_type),
    executeAt: toText(row.execute_at),
    intervalValue: toText(row.interval_value),
    intervalField: toText(row.interval_field),
    starts: toText(row.starts),
    ends: toText(row.ends),
    lastExecuted: toText(row.last_executed),
    timeZone: toText(row.time_zone),
    nextInS: toNumber(row.next_in_s),
    comment: toText(row.event_comment) || null,
  };
}

/**
 * Column names differ between SHOW SLAVE STATUS and SHOW REPLICA STATUS. Only
 * the fields below are read; account names and TLS paths stay unused.
 */
export function channel(row: Row): ReplicationChannel {
  const pick = (...names: string[]) => {
    for (const name of names) {
      const value = toText(row[name]);
      if (value !== null && value !== "") return value;
    }
    return null;
  };
  const running = (value: string | null) => (value === null ? null : value === "Yes");
  const host = pick("Source_Host", "Master_Host");
  const port = pick("Source_Port", "Master_Port");
  return {
    name: pick("Channel_Name", "Connection_name") ?? "",
    source: host === null ? null : port === null ? host : `${host}:${port}`,
    receiverRunning: running(pick("Replica_IO_Running", "Slave_IO_Running")),
    receiverState: pick("Replica_IO_State", "Slave_IO_State"),
    applierRunning: running(pick("Replica_SQL_Running", "Slave_SQL_Running")),
    lagS: toNumber(row.Seconds_Behind_Source ?? row.Seconds_Behind_Master),
    lastError: pick("Last_IO_Error", "Last_SQL_Error"),
    gtid: pick("Executed_Gtid_Set", "Gtid_Slave_Pos", "Gtid_IO_Pos"),
  };
}
