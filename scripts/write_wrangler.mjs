// Writes wrangler.toml from wrangler.template.toml, filling in ${NAME} from the environment.
// Used by the deploy workflow; locally: D1_DATABASE_ID=… DEMO_DATABASE_ID=… APP_URL=… ENGINE_REPO=… node scripts/write_wrangler.mjs
import { readFileSync, writeFileSync } from "node:fs";

const template = readFileSync(new URL("../wrangler.template.toml", import.meta.url), "utf8");
const missing = [];
const text = template.replace(/\$\{([A-Z0-9_]+)\}/g, (_, name) => {
  const value = process.env[name] || "";
  if (!value) missing.push(name);
  if (!/^[\w.:/-]*$/.test(value)) throw new Error(`${name} has characters that do not belong in it`);
  return value;
});
if (missing.length) {
  console.error(`Missing: ${missing.join(", ")}`);
  process.exit(1);
}
writeFileSync(new URL("../wrangler.toml", import.meta.url), text);
console.log("wrangler.toml written.");
