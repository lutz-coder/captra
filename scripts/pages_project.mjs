// Makes sure the Cloudflare Pages project exists and prints its address (https://<name>.pages.dev, or what
// Cloudflare chose if the name was taken).   node scripts/pages_project.mjs captra
import { execFileSync } from "node:child_process";

const name = process.argv[2] || "captra";
const list = () => JSON.parse(execFileSync("npx", ["wrangler", "pages", "project", "list", "--json"], { encoding: "utf8" }));
const find = () => list().find((p) => (p["Project Name"] || p.name) === name);
let project = find();
if (!project) {
  execFileSync("npx", ["wrangler", "pages", "project", "create", name, "--production-branch", "main"], { stdio: ["ignore", "ignore", "inherit"] });
  project = find();
}
if (!project) throw new Error(`Pages project ${name} could not be created`);
const domain = String(project["Project Domains"] || project.subdomain || `${name}.pages.dev`).split(",")[0].trim();
process.stdout.write(`https://${domain.replace(/^https?:\/\//, "")}`);
