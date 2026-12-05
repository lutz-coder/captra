// Prints the id of a D1 database by its name, and creates the database first if it does not exist yet.
//   node scripts/d1_id.mjs captra-demo
import { execFileSync } from "node:child_process";

const name = process.argv[2];
const list = () => JSON.parse(execFileSync("npx", ["wrangler", "d1", "list", "--json"], { encoding: "utf8" }));
let found = list().find((db) => db.name === name);
if (!found) {
  execFileSync("npx", ["wrangler", "d1", "create", name], { stdio: ["ignore", "ignore", "inherit"] });
  found = list().find((db) => db.name === name);
}
if (!found) throw new Error(`Database ${name} could not be created`);
process.stdout.write(found.uuid || found.id);
