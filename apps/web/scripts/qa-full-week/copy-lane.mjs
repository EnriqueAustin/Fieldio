// Copies one lane's firm (database and saved logins) to new lanes, so different days can be
// worked at the same time. Stop the source lane's stack first. Never replaces an existing lane:
// pick a number that isn't used yet.
//   node scripts/qa-full-week/copy-lane.mjs <from> <to...>
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { lanePorts, REPO } from "./lib.mjs";

const [from, ...to] = process.argv.slice(2);
if (from === undefined || !to.length)
  throw new Error("Usage: copy-lane.mjs <from> <to...>");
for (const lane of to) {
  const sql = `CREATE DATABASE ${lanePorts(lane).database} TEMPLATE ${lanePorts(from).database}`;
  execFileSync(
    "docker",
    [
      "exec",
      "fieldio_postgres",
      "psql",
      "-U",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      sql,
    ],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
  mkdirSync(`${REPO}/.qa/lane${lane}`, { recursive: true });
  copyFileSync(
    `${REPO}/.qa/lane${from}/state.json`,
    `${REPO}/.qa/lane${lane}/state.json`,
  );
  console.log(`lane ${from} -> lane ${lane}`);
}
