// Apple-style layout (three tabs, Entdecken, views). The tests make sure nothing got lost in the
// move and every tile and every view really leads somewhere.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const PUBLIC = fileURLToPath(new URL("../../public", import.meta.url));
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
published-outliers published-title range-from range-select range-to reading-card reading-count reading-explain reading-explain-body
reading-list reading-live reading-note recap-card recap-select recent-card recent-count recent-shelf recs-backtest recs-card recs-check-card
recs-check-count recs-check-finished recs-check-finished-count recs-check-reading recs-check-reading-count recs-check-sub recs-check-sum
recs-count recs-discover recs-discover-note recs-filter-btn recs-filter-chips recs-filter-holder recs-filter-panel recs-groups
recs-groups-count recs-groups-fold recs-hits recs-hits-card recs-hits-count recs-hits-sub recs-list recs-moods recs-profile
recs-profile-card recs-stack recs-stack-card recs-stack-sub recs-status refresh-now reread-box reread-list reread-summary retry-covers
saved-info setup-1 setup-2 setup-3 setup-3-actions setup-3-status setup-3-text setup-3-title setup-back setup-csv setup-export
setup-goodreads setup-goodreads-status setup-name setup-next split-outliers start-error stat-dnf stat-pages_avg stat-pages_total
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

const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));

test("3.11: keine Karte, kein Diagramm, keine Einstellung aus 3.10.4 ist verloren gegangen", () => {
  const missing = IDS_3_10_4.filter((id) => !ids.has(id) && !GONE_3_21.has(id) && !GONE_4_0.has(id) && !GONE_4_1_1.has(id));
  assert.deepEqual(missing, [], `fehlt in index.html: ${missing.join(", ")}`);
});

// Read VIEWS from ui/router.js (without loading the file, it needs a browser)
function views() {
  const block = router.slice(router.indexOf("export const VIEWS"), router.indexOf("};", router.indexOf("export const VIEWS")));
  const result = {};
  for (const m of block.matchAll(/(\w+): \{([^}]*)\}/g)) result[m[1]] = [...m[2].matchAll(/(\w+): "/g)].map((x) => x[1]);
  return result;
}

test("3.11: unten genau drei Reiter (Übersicht, Vorschläge, Entdecken)", () => {
  const nav = html.slice(html.indexOf('<nav class="nav'), html.indexOf("</nav>"));
  assert.deepEqual([...nav.matchAll(/data-page="(\w+)"/g)].map((m) => m[1]), ["overview", "recs", "explore"]);
});

test("3.11: jede Kachel auf Entdecken führt zu einer Seite und Ansicht, die es gibt", () => {
  const v = views();
  const explore = html.slice(html.indexOf('id="page-explore"'), html.indexOf("</section>", html.indexOf('id="page-explore"')));
  const tiles = [...explore.matchAll(/<button class="explore-tile"([^>]*)>/g)].map((m) => m[1]);
  assert.equal(tiles.length, 13);   // with "Tempo", "Genres & Stimmungen" and "Reihen"
  for (const attrs of tiles) {
    const page = (attrs.match(/data-page="(\w+)"/) || [])[1];
    const view = (attrs.match(/data-view="(\w+)"/) || [])[1] || "main";
    if (!page) { assert.match(attrs, /id="explore-all-books"/); continue; }
    assert.ok(ids.has(`page-${page}`), `Seite ${page} fehlt`);
    if (v[page]) assert.ok(v[page].includes(view), `Ansicht ${page}:${view} fehlt in VIEWS`);
  }
});

test("3.11: jede Karte mit data-views nennt nur Ansichten ihrer Seite, jede Ansicht zeigt mindestens eine Karte", () => {
  const v = views();
  for (const [page, names] of Object.entries(v)) {
    const start = html.indexOf(`id="page-${page}"`);
    const section = html.slice(start, html.indexOf("\n      </section>", start));
    const used = new Set([...section.matchAll(/data-views="([^"]+)"/g)].flatMap((m) => m[1].split(" ")));
    for (const name of used) assert.ok(names.includes(name), `${page}: data-views nennt unbekannte Ansicht ${name}`);
    for (const name of names) assert.ok(used.has(name) || name === "main", `${page}: Ansicht ${name} zeigt keine Karte`);
  }
});

test("3.11: Annas Farben für Hörbuch und Englisch", () => {
  const colors = readFileSync(join(PUBLIC, "css/colors.css"), "utf8");
  assert.ok((colors.match(/--c-audio: #d93b5c/g) || []).length >= 3, "Hörbuch D93B5C in hell, dunkel und 'wie das Gerät'");
  assert.ok((colors.match(/--c-en: #3eb3c2/g) || []).length >= 3, "Englisch 3EB3C2 in hell, dunkel und 'wie das Gerät'");
});
