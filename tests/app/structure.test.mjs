// Tests: order in the project. Checks things that are easily forgotten when changing code.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { appCodeFiles, withAppFiles, withVersion } from "../../scripts/version.mjs";
import { fileURLToPath } from "node:url";
import { makeBook, READ, READING, TO_READ, withoutEdition, DNF } from "../../public/js/data/books.js";
import { highlights } from "../../public/js/stats/highlights.js";
import { GENRES, candidateKey } from "../../public/js/stats/recommend.js";
import { firstYear, setSeriesLookup } from "../../public/js/stats/series.js";
import { moodKey } from "../../public/js/stats/community.js";
import { matchLibrary } from "../../public/js/stats/hardcover_library.js";
import { genreMoodStats, moodsOf, pageHistogram, seriesProgress, strictVsOthers } from "../../public/js/stats/shelf_stats.js";
import { appId, appKey, applyAppBooks, forGoodreads, goodreadsCsv, setAppBook } from "../../public/js/stats/app_books.js";
import { readYears } from "../../public/js/stats/common.js";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

const PUBLIC = join(ROOT, "public");

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

const html = readFileSync(join(PUBLIC, "index.html"), "utf8");

const router = readFileSync(join(PUBLIC, "js/ui/router.js"), "utf8");

// All ids from before the Apple-style layout. None may be missing: every card, every chart, every setting
// only moved. (List taken once from the index.html of that time.)
const IDS_3_10_4 = `age-summary ai-button ai-card ai-hint ai-output app-version author-empty author-facts author-list author-sort-note authors-note avatar

backup-download backup-input backup-status book-popup book-popup-body book-popup-close books-bulk books-bulk-text books-filter books-list

books-mode books-more books-search books-year chart-cumulative chart-daily chart-duration chart-goal chart-overview-months-box

chart-per-month chart-pub-vs-read chart-published chart-rating-time chart-ratings chart-taste clear-data covers-status crop-cancel

crop-canvas crop-dialog crop-ok crop-title crop-zoom csv-input custom-range daily-card daily-facts data-menu data-status data-status-list

delete-profile dm-backup dm-covers dm-gdpr dm-import dm-live dm-profile dm-store dm-sync downloads-box downloads-status duration-card

duration-facts email-ask email-ask-text email-remember exports-box exports-list extremes filters fmt-audio fmt-book fmt-open formats-card

formats-open-count fs-compare fs-content fs-empty fs-facts fs-split-audio fs-split-book fs-split-text fs-title game game-buttons game-cheer

game-progress-bar game-progress-text game-stack gate gate-choose gate-login gate-setup gate-title gdpr-clear gdpr-input gdpr-status

gdpr-view goal-bar goal-bar-forecast goal-details goal-done goal-empty goal-explain goal-explain-body goal-facts goal-forecast-line

goal-input goal-title goodreads-id import-status kpi-books kpi-books-label kpi-pages kpi-ppd kpi-rating kpi-status list-back list-mode

list-more list-reading list-shelf list-sub list-title live-refresh live-status loading map-box map-card map-details map-missing

map-missing-list map-missing-summary map-more map-note map-sub map-top menu-books menu-name open-export ov-goal ov-goal-done

ov-goal-forecast ov-goal-legend ov-goal-text ov-month-books pace-card pace-table page-authors page-data page-formats page-list page-overview

page-published page-recap page-recs page-timeline profile-dropdown profile-email profile-email-take profile-emails profile-list profile-name

profile-photo-file profile-photo-preview profile-photo-remove profile-status pub-scatter-sub published-empty published-note

range-from range-select range-to reading-card reading-count reading-explain reading-explain-body

reading-list reading-live reading-note recap-card recap-select recent-card recent-count recent-shelf recs-backtest recs-card recs-check-card

recs-check-count recs-check-finished recs-check-finished-count recs-check-reading recs-check-reading-count recs-check-sub recs-check-sum

recs-count recs-discover recs-discover-note recs-filter-btn recs-filter-chips recs-filter-holder recs-filter-panel recs-groups

recs-groups-count recs-groups-fold recs-hits recs-hits-card recs-hits-count recs-hits-sub recs-list recs-moods recs-profile

recs-profile-card recs-stack recs-stack-card recs-stack-sub recs-status refresh-now reread-box reread-list reread-summary retry-covers

saved-info setup-1 setup-2 setup-3 setup-3-actions setup-3-status setup-3-text setup-3-title setup-back setup-csv setup-export

setup-goodreads setup-goodreads-status setup-name setup-next start-error stat-dnf stat-pages_avg stat-pages_total

stat-rating_avg stat-read stat-reading stat-rereads stat-reviews stat-to_read step-label store-about store-more store-rows store-search

store-status store-tables swipe-commit switch-profile switch-profile-2 sync-now sync-status taste-card taste-note taste-periods taste-shift

taste-unit timeline-cumulative-title timeline-empty timeline-note timeline-per-month-title today-label`.split(/\s+/).filter(Boolean);

// gone since the engine computes the suggestions (the page only displays):
const GONE_3_21 = new Set(`recs-backtest recs-card recs-check-finished-count recs-check-reading-count recs-check-sub recs-count recs-discover recs-discover-note recs-filter-btn recs-filter-chips recs-groups recs-groups-count recs-groups-fold recs-hits recs-hits-card recs-hits-count recs-hits-sub recs-list recs-moods recs-stack-sub recs-status`.split(" "));

// 4.0 removed (login with Better Auth: the account knows its profile, no login emails per profile any more):
const GONE_4_0 = new Set("email-ask email-ask-text email-remember profile-email profile-email-take profile-emails".split(" "));

// 4.1.1 removed the "Buchcover" area (the app searches missing covers again every 30 days anyway)
// and the goal bar under "Bücher pro Monat" (the ring at the top shows the same):
const GONE_4_1_1 = new Set("dm-covers retry-covers covers-status ov-goal ov-goal-done ov-goal-forecast ov-goal-legend ov-goal-text".split(" "));
// 4.9: the scatter chart became the time line (pub-timeline), its median line the chips (pub-chips)
const GONE_4_9 = new Set(["chart-pub-vs-read", "age-summary"]);

// 4.33: links for a new device and for new people share one box (ui/link_box.js), nobody types a name any more
const GONE_4_33 = new Set("invite-copy invite-link invite-name invite-result invite-share".split(" "));

const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));

// Read VIEWS from ui/router.js (without loading the file, it needs a browser)
function views() {
  const block = router.slice(router.indexOf("export const VIEWS"), router.indexOf("};", router.indexOf("export const VIEWS")));
  const result = {};
  for (const m of block.matchAll(/(\w+): \{([^}]*)\}/g)) result[m[1]] = [...m[2].matchAll(/(\w+): "/g)].map((x) => x[1]);
  return result;
}

const read = (name) => readFileSync(join(PUBLIC, name), "utf8");

// pagesRange is in charts/lines.js (needs the browser): cut the function out and run it here
function pagesRangeFn() {
  const src = read("js/ui/charts/lines.js");
  const start = src.indexOf("export function pagesRange");
  const body = src.slice(start, src.indexOf("\n}\n", start) + 2).replace("export ", "");
  return new Function("PAGES_ABOVE", `${body}; return pagesRange;`)(0.1);
}

const viewsOf = (id) => (html.match(new RegExp(`id="${id}"[^>]*data-views="([^"]+)"`)) || [])[1];

const dna = (weight = 3, tags = []) => ({ known: true, axes: [weight, 3, 3, 3, 3, 3, 3, 3], tags });

const book = (fields) => makeBook({ id: "1", title: "Die Verwandlung", author: "Franz Kafka", shelf: TO_READ, ...fields });

const PUBLIC_URL = new URL("../../public/", import.meta.url);

const readPublic = (name) => readFileSync(new URL(name, PUBLIC_URL), "utf8");

test("service worker knows every JS and CSS file (otherwise it is missing offline)", () => {
  const sw = readFileSync(join(PUBLIC, "sw.js"), "utf8");
  for (const file of files(PUBLIC).map((f) => relative(PUBLIC, f)).filter((f) => /^(js|css)\//.test(f))) {
    assert.ok(sw.includes(`"${file}"`), `${file} fehlt in APP_FILES (public/sw.js)`);
  }
});

test("every file in sw.js and index.html really exists", () => {
  const sw = readFileSync(join(PUBLIC, "sw.js"), "utf8");
  const listed = [...sw.matchAll(/^\s+"([^"]+\.(?:js|css|png|svg|json|html))",$/gm)].map((m) => m[1]);
  const html = readFileSync(join(PUBLIC, "index.html"), "utf8");
  const linked = [...html.matchAll(/(?:src|href)="([^"?#:]+\.(?:js|css))"/g)].map((m) => m[1]);
  for (const file of [...listed, ...linked]) assert.ok(existsSync(join(PUBLIC, file)), `${file} gibt es nicht`);
});

test("all JavaScript modules resolve (no typos in imports)", () => {
  for (const file of files(join(PUBLIC, "js"))) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/^import[^"']*["'](\.[^"']+)["']/gm)) {
      assert.ok(existsSync(join(file, "..", m[1])), `${relative(ROOT, file)}: ${m[1]} gibt es nicht`);
    }
  }
});

// Python only in the Python engine (engine/python/), nowhere else
test("no leftovers: no empty folders, no _old files, Python only in the engine", () => {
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

test("no card, chart or setting got lost", () => {
  const missing = IDS_3_10_4.filter((id) => !ids.has(id) && !GONE_3_21.has(id) && !GONE_4_0.has(id) && !GONE_4_1_1.has(id) && !GONE_4_9.has(id) && !GONE_4_33.has(id));
  assert.deepEqual(missing, [], `fehlt in index.html: ${missing.join(", ")}`);
});

test("exactly three tabs at the bottom (overview, suggestions, explore)", () => {
  const nav = html.slice(html.indexOf('<nav class="nav'), html.indexOf("</nav>"));
  assert.deepEqual([...nav.matchAll(/data-page="(\w+)"/g)].map((m) => m[1]), ["overview", "recs", "explore"]);
});

test("every tile on Explore leads to an existing page and view", () => {
  const v = views();
  const explore = html.slice(html.indexOf('id="page-explore"'), html.indexOf("</section>", html.indexOf('id="page-explore"')));
  const tiles = [...explore.matchAll(/<button class="explore-tile"([^>]*)>/g)].map((m) => m[1]);
  assert.equal(tiles.length, 15);   // with "Tempo", "Geschlecht", "Genres & Stimmungen", "Reihen" and "Gefolgt"
  for (const attrs of tiles) {
    const page = (attrs.match(/data-page="(\w+)"/) || [])[1];
    const view = (attrs.match(/data-view="(\w+)"/) || [])[1] || "main";
    if (!page) { assert.match(attrs, /id="explore-all-books"/); continue; }
    assert.ok(ids.has(`page-${page}`), `Seite ${page} fehlt`);
    if (v[page]) assert.ok(v[page].includes(view), `Ansicht ${page}:${view} fehlt in VIEWS`);
  }
});

test("every card with data-views names only views of its page, every view shows at least one card", () => {
  const v = views();
  for (const [page, names] of Object.entries(v)) {
    const start = html.indexOf(`id="page-${page}"`);
    const section = html.slice(start, html.indexOf("\n      </section>", start));
    const used = new Set([...section.matchAll(/data-views="([^"]+)"/g)].flatMap((m) => m[1].split(" ")));
    for (const name of used) assert.ok(names.includes(name), `${page}: data-views nennt unbekannte Ansicht ${name}`);
    for (const name of names) assert.ok(used.has(name) || name === "main", `${page}: Ansicht ${name} zeigt keine Karte`);
  }
});

test("the colours for audiobook and English", () => {
  const colors = readFileSync(join(PUBLIC, "css/colors.css"), "utf8");
  assert.ok((colors.match(/--c-audio: #d93b5c/g) || []).length >= 3, "Hörbuch D93B5C in hell, dunkel und 'wie das Gerät'");
  assert.ok((colors.match(/--c-en: #3eb3c2/g) || []).length >= 3, "Englisch 3EB3C2 in hell, dunkel und 'wie das Gerät'");
});

test("new elements exist in index.html", () => {
  for (const id of ["reread-done-note", "tl-range", "tl-hero", "tl-highlights", "ov-highlights", "ov-highlights-list",
    "recs-genres"]) {
    assert.ok(html.includes(`id="${id}"`), `fehlt: ${id}`);
  }
});

test("new files are in the service worker", () => {
  const sw = read("sw.js");
  for (const f of ["js/stats/highlights.js", "js/ui/highlights.js", "js/ui/pull_refresh.js"]) assert.ok(sw.includes(`"${f}"`), f);
  assert.match(sw, /VERSION = "(3\.(1[2-9]|[2-9]\d)|[4-9]\.\d+)(\.\d+)?"/);
});

test("ticking rereads and the history filter are saved settings", () => {
  const state = read("js/ui/state.js");
  // timeline_only existed only briefly and is gone again
  for (const key of ["reread_done: {}", "rec_genres: []"]) assert.ok(state.includes(key), key);
});

test("pace has its own page, taste in the reading profile, stars at the strictness meter", () => {
  for (const id of ["pace-card", "daily-card", "duration-card"]) assert.equal(viewsOf(id), "tempo", id);
  assert.equal(viewsOf("taste-card"), "profile");
  assert.ok(html.indexOf('id="taste-card"') > html.indexOf('id="page-recs"'), "Geschmack steht auf der Seite Vorschläge");
  const stars = html.lastIndexOf('data-views', html.indexOf("<h2>So verteilst du deine Sterne</h2>"));
  assert.ok(html.slice(stars, stars + 30).includes('"strict"'));
  assert.ok(!html.includes('class="mode-switch"'), "Hell/Dunkel nur noch im Profilmenü");
  assert.ok(!html.includes('data-setting="by_format"'), "keine doppelte Aufteilung im Verlauf");
});

test("history opens with books, only the pages tile with pages", () => {
  const html = readFileSync(new URL("../../public/index.html", import.meta.url), "utf8");
  const router = readFileSync(new URL("../../public/js/ui/router.js", import.meta.url), "utf8");
  assert.match(html, /data-page="timeline"[^>]*data-metric="pages"/);
  assert.match(router, /settings\.metric = button\.dataset\.metric \|\| "books"/);
});

test("new files are in the service worker", () => {
  const sw = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");
  for (const file of ["js/ui/background.js", "js/stats/hardcover_library.js", "js/stats/community.js", "js/stats/shelf_stats.js"]) {
    assert.ok(sw.includes(`"${file}"`), file);
  }
});

test("new files are in the service worker", () => {
  const sw = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");
  for (const f of ["js/stats/app_books.js", "js/ui/book_search.js", "js/ui/edge_back.js"]) assert.ok(sw.includes(`"${f}"`), f);
  assert.match(sw, /VERSION = "(3\.2\d|[4-9]\.\d+)(\.\d+)?"/);
  const html = readFileSync(new URL("../../public/index.html", import.meta.url), "utf8");
  for (const id of ["book-search-input", "recs-lanes", "goodreads-file-btn"]) assert.ok(html.includes(`id="${id}"`), id);
  assert.match(html, /data-page="timeline" data-metric="books"/);
});

test("book window: \"read earlier\", back to Goodreads, delete any book", () => {
  const popup = readPublic("js/ui/book_popup.js");
  assert.match(popup, /data-bp-undated/);
  assert.match(popup, /data-bp-delete>Buch löschen/);
  assert.match(popup, /Wieder wie Goodreads/);
});

test("suggestions: the page computes nothing itself, every element it uses exists in index.html", () => {
  const recs = readPublic("js/ui/pages/recs.js");
  const html = readPublic("index.html");
  for (const gone of ["rechenkern", "estimate.js", "stack_check", "fit_check", "hit_list", "choice.js"]) {
    assert.ok(!recs.includes(`/${gone}`) || recs.indexOf(`/${gone}`) < recs.indexOf("import "), `importiert noch ${gone}`);
    if (gone.endsWith(".js")) assert.ok(!existsSync(new URL(`js/stats/${gone}`, PUBLIC_URL)), `${gone} liegt noch da`);
  }
  for (const [, id] of recs.matchAll(/el\("([\w-]+)"\)/g)) assert.ok(html.includes(`id="${id}"`), `fehlt in index.html: ${id}`);
  assert.match(recs, /button\("read"/);
});

test("service worker: no deleted files left in the list", () => {
  const sw = readPublic("sw.js");
  assert.match(sw, /VERSION = "(3\.21|[4-9]\.\d+)(\.\d+)?"/);
  for (const f of ["rechenkern", "estimate", "stack_check", "fit_check", "hit_list", "choice"]) assert.ok(!sw.includes(`js/stats/${f}.js`), f);
  for (const [, f] of sw.matchAll(/"(js\/[^"]+\.js)"/g)) assert.ok(existsSync(new URL(f, PUBLIC_URL)), `fehlt: ${f}`);
});

// No real people in the repository (it is public): test profiles are person-1, person-2 …, comments say why, not who.
// The names to look for are in .private-names, which is not in git (it would name them); without it the check is skipped.
test("no real names in the repository", { skip: !existsSync(join(ROOT, ".private-names")) && "no .private-names on this computer" }, () => {
  const names = readFileSync(join(ROOT, ".private-names"), "utf8").split("\n").map((s) => s.trim()).filter((s) => s && !s.startsWith("#"));
  const skip = new Set(["node_modules", ".git", ".preview", ".vorschau", ".wrangler", "engine/output", "__pycache__", ".venv"]);
  const walk = (dir) => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    const rel = relative(ROOT, path);
    if (skip.has(rel) || skip.has(name) || [".private-names", "CLAUDE.md", ".dev.vars", "package-lock.json"].includes(rel)) return [];
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
  const found = [];
  for (const path of walk(ROOT)) {
    if (/\.(png|jpe?g|ico|gif|webp|pdf|zip|woff2?)$/i.test(path)) continue;
    // "Marc-Uwe" (an author) is one word; ids like "name-1a2b" are checked part by part
    const tokens = readFileSync(path, "utf8").split(/[^\p{L}\p{N}-]+/u);
    const words = new Set([...tokens, ...tokens.filter((w) => w === w.toLowerCase()).flatMap((w) => w.split("-"))]);
    for (const name of names) if (words.has(name)) found.push(`${relative(ROOT, path)}: ${name}`);
  }
  assert.deepEqual(found, []);
});

test("sw.js, version.js, package.json and package-lock.json carry the same version", () => {
  const sw = readPublic("sw.js").match(/const VERSION = "([^"]+)"/)[1];
  const app = readPublic("js/version.js").match(/export const VERSION = "([^"]+)"/)[1];
  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  const lock = JSON.parse(readFileSync(new URL("../../package-lock.json", import.meta.url), "utf8"));
  assert.deepEqual([app, pkg.version, lock.version, lock.packages[""].version], [sw, sw, sw, sw]);
});

test("APP_FILES in sw.js is exactly what `npm run bump` writes", () => {
  const sw = readPublic("sw.js");
  assert.equal(withAppFiles(sw, appCodeFiles()), sw, "run `npm run bump` to rewrite the file list");
});

test("bump keeps icons and data entries and splits entries that share a line", () => {
  const sw = 'const APP_FILES = [\n  "./",\n  "js/b.js", "js/old.js",\n  "css/a.css",\n  "icons/x.png",\n  "data/m.json",   // map\n];';
  const out = withAppFiles(sw, ["css/a.css", "js/a.js", "js/b.js"]);
  assert.equal(out, 'const APP_FILES = [\n  "./",\n  "css/a.css",\n  "js/a.js",\n  "js/b.js",\n  "icons/x.png",\n  "data/m.json",   // map\n];');
  assert.equal(withVersion('const VERSION = "1.0";', /(const VERSION = ")[^"]*"/, "1.1"), 'const VERSION = "1.1";');
});

// Browser-only modules are not imported by any test: a syntax error there (a name declared twice) stops the whole
// app at the loading screen. Node checks the syntax of every file without running it.
test("every JavaScript file of the app, the server and the engine parses", async () => {
  const { spawnSync } = await import("node:child_process");
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(m?js)$/.test(name)) files.push(path);
    }
  };
  for (const dir of ["public/js", "server", "functions", "engine"]) if (existsSync(join(ROOT, dir))) walk(join(ROOT, dir));
  const broken = files.map((f) => [f, spawnSync(process.execPath, ["--check", f], { encoding: "utf8" })])
    .filter(([, r]) => r.status !== 0).map(([f, r]) => `${relative(ROOT, f)}: ${(r.stderr.match(/SyntaxError.*/) || [r.stderr])[0]}`);
  assert.deepEqual(broken, []);
});

// A name used but never defined or imported (a helper renamed in one place) breaks only the card that calls it, and
// only in the browser. ESLint's no-undef finds it in every file without running it (eslint.config.mjs).
test("every name used in the app, the server and the engine is defined or imported", async () => {
  const { ESLint } = await import("eslint");
  const results = await new ESLint({ cwd: ROOT }).lintFiles(["."]);
  const undefinedNames = results.flatMap((r) => r.messages.map((m) => `${relative(ROOT, r.filePath)}:${m.line} ${m.message}`));
  assert.deepEqual(undefinedNames, []);
});
