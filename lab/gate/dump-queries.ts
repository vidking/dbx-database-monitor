// Writes every adapter statement, for every version branch, into a directory.
// File names starting with "mysql-" are checked with the MySQL dialect.
import { writeFileSync } from "node:fs";
import * as clickhouse from "../../src/lib/adapters/clickhouse/queries.ts";
import * as cockroach from "../../src/lib/adapters/cockroach/queries.ts";
import * as tidb from "../../src/lib/adapters/tidb/queries.ts";
import * as sqlserver from "../../src/lib/adapters/sqlserver/queries.ts";
import * as oracle from "../../src/lib/adapters/oracle/queries.ts";
import * as duckdb from "../../src/lib/adapters/duckdb/queries.ts";
import * as sqlite from "../../src/lib/adapters/sqlite/queries.ts";
import * as snowflake from "../../src/lib/adapters/snowflake/queries.ts";
import * as oceanbase from "../../src/lib/adapters/oceanbase/queries.ts";
import * as mysql from "../../src/lib/adapters/mysql/queries.ts";
import * as postgres from "../../src/lib/adapters/postgres/queries.ts";

const out = process.argv[2]!;
const files: Record<string, string> = { capabilities: postgres.capabilitiesQuery(), overview: postgres.overviewQuery() };
for (const version of [120000, 130000, 140000]) {
  files[`sessions-${version}`] = postgres.sessionsQuery(version);
  files[`locks-${version}`] = postgres.locksQuery(version);
}
const simple = [
  "identityQuery", "statusQuery", "variablesQuery", "clusterQuery", "transactionsQuery", "metadataWaitsQuery",
  "deadlockMetricQuery", "metadataLockListQuery", "analyticsQuery", "eventsQuery", "replicaCountQuery",
] as const;
for (const name of simple) files[`mysql-${name}`] = mysql[name]();
for (const [name, probe] of Object.entries(mysql.probes)) files[`mysql-probe-${name}`] = probe();
for (const timeMs of [false, true]) {
  for (const programName of [false, true]) files[`mysql-sessions-${timeMs}-${programName}`] = mysql.sessionsQuery({ timeMs, programName });
}
for (const dataLocks of [false, true]) {
  files[`mysql-lockWaits-${dataLocks}`] = mysql.lockWaitsQuery(dataLocks);
  files[`mysql-lockList-${dataLocks}`] = mysql.lockListQuery(dataLocks);
}
files.settings = postgres.settingsQuery();
for (const version of [120000, 130000]) files[`statements-${version}`] = postgres.statementsQuery(version);
files.standbys = postgres.standbysQuery();
files.slots = postgres.inactiveSlotsQuery();
files.receiver = postgres.receiverQuery();
files.pgStatus = postgres.statusQuery();
files["mysql-allStatus"] = mysql.allStatusQuery();
files["mysql-allVariables"] = mysql.allVariablesQuery();
files["mysql-mariaVariables"] = mysql.mariaVariablesQuery();
files.probe = "SELECT 1";
files["mysql-probe-admission"] = "SELECT 1";
for (const statement of ["replica", "slave", "allSlaves"] as const) files[`mysql-replica-${statement}`] = mysql.replicaStatusQuery(statement);
files["mysql-eventDefinition"] = mysql.eventDefinitionQuery("it's`;DROP", "x'\\");
// Unprefixed names are checked with the PostgreSQL dialect.
for (const [prefix, module] of Object.entries({ clickhouse, cockroach, sqlserver, oracle, sqlite, duckdb, snowflake, "mysql-tidb": tidb, "mysql-oceanbase": oceanbase })) {
  for (const [name, query] of Object.entries(module)) {
    if (typeof query === "function") files[`${prefix}-${name}`] = query();
  }
}
files["sqlserver-sessions-full"] = sqlserver.sessionsQuery(true);
files["sqlserver-sessions-limited"] = sqlserver.sessionsQuery(false);
delete files["sqlserver-sessionsQuery"];
files.pgVersion = postgres.versionQuery();
files["mysql-version"] = mysql.versionQuery();
for (const [name, sql] of Object.entries(files)) writeFileSync(`${out}/${name}.sql`, sql);
