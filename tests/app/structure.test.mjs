// Tests: order in the project. Checks things that are easily forgotten when changing code.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const PUBLIC = join(ROOT, "public");

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

test("Service Worker kennt jede JS- und CSS-Datei (sonst fehlt sie offline)", () => {
  const sw = readFileSync(join(PUBLIC, "sw.js"), "utf8");
  for (const file of files(PUBLIC).map((f) => relative(PUBLIC, f)).filter((f) => /^(js|css)\//.test(f))) {
    assert.ok(sw.includes(`"${file}"`), `${file} fehlt in APP_FILES (public/sw.js)`);
  }
});

test("Jede Datei in sw.js und index.html gibt es wirklich", () => {
  const sw = readFileSync(join(PUBLIC, "sw.js"), "utf8");
  const listed = [...sw.matchAll(/^\s+"([^"]+\.(?:js|css|png|svg|json|html))",$/gm)].map((m) => m[1]);
  const html = readFileSync(join(PUBLIC, "index.html"), "utf8");
  const linked = [...html.matchAll(/(?:src|href)="([^"?#:]+\.(?:js|css))"/g)].map((m) => m[1]);
  for (const file of [...listed, ...linked]) assert.ok(existsSync(join(PUBLIC, file)), `${file} gibt es nicht`);
});

test("Alle JavaScript-Module lassen sich auflösen (keine Tippfehler in import)", () => {
  for (const file of files(join(PUBLIC, "js"))) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/^import[^"']*["'](\.[^"']+)["']/gm)) {
      assert.ok(existsSync(join(file, "..", m[1])), `${relative(ROOT, file)}: ${m[1]} gibt es nicht`);
    }
  }
});

// Python only in the Python engine (engine/python/), nowhere else
test("Keine Reste: keine leeren Ordner, keine _old-Dateien, Python nur im Rechenwerk", () => {
  const check = (dir) => {
    const entries = readdirSync(dir);
    assert.ok(entries.length, `leerer Ordner: ${relative(ROOT, dir)}`);
    for (const name of entries) {
      if (["node_modules", ".wrangler", ".vorschau", ".preview", ".git", "__pycache__", "ausgabe", "output"].includes(name)) continue;
      const path = join(dir, name);
      const python = relative(ROOT, path).startsWith(join("engine", "python"));
      assert.ok(!/_old\.|\s2$/.test(name) && (python || !/\.py$/.test(name)), `aufräumen: ${relative(ROOT, path)}`);
      if (statSync(path).isDirectory()) check(path);
    }
  };
  check(ROOT);
});
