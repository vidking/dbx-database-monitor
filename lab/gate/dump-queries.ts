// Writes every adapter statement, for every version branch, into a directory.
import { writeFileSync } from "node:fs";
import * as queries from "../../src/lib/adapters/postgres/queries.ts";

const out = process.argv[2]!;
const files: Record<string, string> = { capabilities: queries.capabilitiesQuery(), overview: queries.overviewQuery() };
for (const version of [120000, 130000, 140000]) {
  files[`sessions-${version}`] = queries.sessionsQuery(version);
  files[`locks-${version}`] = queries.locksQuery(version);
}
for (const [name, sql] of Object.entries(files)) writeFileSync(`${out}/${name}.sql`, sql);
