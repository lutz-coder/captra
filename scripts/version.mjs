// Sets the app version and the service worker's file list in one step, so neither is kept by hand.
//   npm run bump 4.18.4   version in public/sw.js, public/js/version.js, package.json and package-lock.json + file list
//   npm run bump          only the file list (after adding or removing a JS/CSS file)
// The version decides the cache name in sw.js: a new one makes installed apps fetch the new files.
// The file list is everything under public/js and public/css; other entries (icons, data) stay as they are.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PUBLIC = join(ROOT, "public");
const VERSION_FORMAT = /^\d+\.\d+(\.\d+)?$/;
const APP_CODE = /^(js|css)\//;

const filesUnder = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });

// Paths as sw.js names them: relative to public/, forward slashes. CSS first, then JS, each sorted.
export const appCodeFiles = (publicDir = PUBLIC) => {
  const all = ["css", "js"].flatMap((dir) => filesUnder(join(publicDir, dir)));
  const paths = all.map((f) => relative(publicDir, f).split(sep).join("/")).filter((p) => /\.(js|css)$/.test(p));
  const css = paths.filter((p) => p.startsWith("css/")).sort();
  const js = paths.filter((p) => p.startsWith("js/")).sort();
  return [...css, ...js];
};

// Rewrites the APP_FILES array: the entries before the first JS/CSS file stay on top, the generated JS/CSS list
// follows, the remaining entries (icons, data, with their comments) stay at the end.
export const withAppFiles = (sw, codeFiles) => {
  const match = sw.match(/const APP_FILES = \[\n([\s\S]*?)\n\];/);
  if (!match) throw new Error("APP_FILES not found in sw.js");
  const lines = match[1].split("\n").flatMap((line) => {
    // Older hand edits put two entries on one line: split them so each is judged on its own.
    const entries = [...line.matchAll(/"[^"]+",[^"]*?(?=\s*"|$)/g)].map((m) => m[0].trim());
    return entries.length > 1 ? entries.map((e) => `  ${e}`) : [line];
  });
  const entryOf = (line) => (line.match(/^\s*"([^"]+)"/) || [])[1] || "";
  const firstCode = lines.findIndex((line) => APP_CODE.test(entryOf(line)));
  const head = firstCode < 0 ? lines : lines.slice(0, firstCode);
  const tail = lines.slice(firstCode < 0 ? lines.length : firstCode).filter((line) => !APP_CODE.test(entryOf(line)));
  const code = codeFiles.map((file) => `  "${file}",`);
  return sw.replace(match[0], `const APP_FILES = [\n${[...head, ...code, ...tail].join("\n")}\n];`);
};

export const withVersion = (text, pattern, version) => {
  if (!pattern.test(text)) throw new Error(`no version found for ${pattern}`);
  return text.replace(pattern, (whole, before) => `${before}${version}"`);
};

const SW_VERSION = /(const VERSION = ")[^"]*"/;
const APP_VERSION = /(export const VERSION = ")[^"]*"/;

// package.json and package-lock.json are written the way npm writes them (2 spaces, newline at the end).
export const withPackageVersion = (json, version) => {
  const data = JSON.parse(json);
  data.version = version;
  if (data.packages && data.packages[""]) data.packages[""].version = version;
  return `${JSON.stringify(data, null, 2)}\n`;
};

const update = (file, change) => {
  const path = join(ROOT, file);
  const before = readFileSync(path, "utf8");
  const after = change(before);
  if (after !== before) writeFileSync(path, after);
  return after !== before;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const version = process.argv[2];
  if (version && !VERSION_FORMAT.test(version)) {
    console.error(`"${version}" is not a version like 4.18.4`);
    process.exit(1);
  }
  const changed = [];
  const swChange = (sw) => {
    const listed = withAppFiles(sw, appCodeFiles());
    return version ? withVersion(listed, SW_VERSION, version) : listed;
  };
  if (update("public/sw.js", swChange)) changed.push("public/sw.js");
  if (version) {
    if (update("public/js/version.js", (t) => withVersion(t, APP_VERSION, version))) changed.push("public/js/version.js");
    for (const file of ["package.json", "package-lock.json"]) {
      if (update(file, (t) => withPackageVersion(t, version))) changed.push(file);
    }
  }
  console.log(changed.length ? `updated: ${changed.join(", ")}` : "nothing to change");
  if (version) console.log(`next: add a "${version}" note to CHANGELOG.md`);
}
