// Service worker: lets the app start fast and run without internet too.
//
// It sits between the app and the network:
//   - vendor/ (Chart.js): load once, then always from the cache.
//   - The app itself (HTML, CSS, JavaScript): network first, so new things arrive right away.
//     Without network (or after 4 seconds without an answer) from the cache.
//   - Book covers (/api/cover): once loaded, they stay cached.
//   - Everything else under /api/ (books, sync, AI, login): always straight to the server, never from the cache.
//     The app has a copy of the books on the device anyway (js/ui/book_data.js).
//
// New version of the app? `npm run bump X.Y.Z` raises VERSION, then the service worker clears the old cache.
const VERSION = "4.34.0";
const APP_CACHE = `captra-app-${VERSION}`;
const VENDOR_CACHE = `captra-vendor-${VERSION}`;
const COVER_CACHE = "captra-covers-2";   // new name with ui/covers.js COVER_VERSION: the old covers are deleted
const NETWORK_WAIT_MS = 4000;

// Cached right at install, so the app is there even at the very first offline start.
// The CSS and JS entries are written by `npm run bump` (scripts/version.mjs); a test checks they match the files.
const APP_FILES = [
  "./",
  "index.html",
  "manifest.json",
  "css/book_window.css",
  "css/books.css",
  "css/charts.css",
  "css/colors.css",
  "css/components.css",
  "css/data.css",
  "css/discover.css",
  "css/friends.css",
  "css/layout.css",
  "css/login.css",
  "css/overview.css",
  "css/profile.css",
  "css/recap.css",
  "css/setup.css",
  "js/data/backup.js",
  "js/data/books.js",
  "js/data/csv.js",
  "js/data/dates.js",
  "js/data/editions.js",
  "js/data/gdpr.js",
  "js/data/profiles.js",
  "js/data/reado.js",
  "js/data/storage_room.js",
  "js/data/sync_account.js",
  "js/data/sync_merge.js",
  "js/data/text.js",
  "js/data/zip.js",
  "js/i18n.js",
  "js/i18n_en.js",
  "js/login/auth_client.js",
  "js/login/invite.js",
  "js/login/login.js",
  "js/main.js",
  "js/stats/ai.js",
  "js/stats/app_books.js",
  "js/stats/authors.js",
  "js/stats/common.js",
  "js/stats/community.js",
  "js/stats/corrections.js",
  "js/stats/dna.js",
  "js/stats/follow.js",
  "js/stats/forecast.js",
  "js/stats/formats.js",
  "js/stats/friends.js",
  "js/stats/gdpr.js",
  "js/stats/genders.js",
  "js/stats/goal.js",
  "js/stats/goodreads_updates.js",
  "js/stats/hardcover_library.js",
  "js/stats/highlights.js",
  "js/stats/languages.js",
  "js/stats/live_shelf.js",
  "js/stats/overview.js",
  "js/stats/own_books.js",
  "js/stats/own_progress.js",
  "js/stats/owned.js",
  "js/stats/pace.js",
  "js/stats/places.js",
  "js/stats/profile_books.js",
  "js/stats/profile_page.js",
  "js/stats/public_settings.js",
  "js/stats/publication.js",
  "js/stats/reactions.js",
  "js/stats/reading_forecast.js",
  "js/stats/rec_formulas.js",
  "js/stats/recap.js",
  "js/stats/recommend.js",
  "js/stats/search_mine.js",
  "js/stats/series.js",
  "js/stats/shelf_stats.js",
  "js/stats/spotify_progress.js",
  "js/stats/stack_groups.js",
  "js/stats/taste.js",
  "js/stats/taste_change.js",
  "js/stats/tbr.js",
  "js/stats/timeline.js",
  "js/stats/tips.js",
  "js/ui/access.js",
  "js/ui/access_page.js",
  "js/ui/author_gender_choice.js",
  "js/ui/background.js",
  "js/ui/book_data.js",
  "js/ui/book_popup.js",
  "js/ui/book_search.js",
  "js/ui/charts/age_timeline.js",
  "js/ui/charts/bars.js",
  "js/ui/charts/common.js",
  "js/ui/charts/lines.js",
  "js/ui/charts/months.js",
  "js/ui/charts/scroll.js",
  "js/ui/charts/world_map.js",
  "js/ui/controls.js",
  "js/ui/covers.js",
  "js/ui/device_db.js",
  "js/ui/dna.js",
  "js/ui/dom.js",
  "js/ui/edge_back.js",
  "js/ui/engine_state.js",
  "js/ui/follow.js",
  "js/ui/forecasts.js",
  "js/ui/friends.js",
  "js/ui/genders.js",
  "js/ui/goal_question.js",
  "js/ui/goodreads_updates.js",
  "js/ui/goodreads_widget.js",
  "js/ui/highlights.js",
  "js/ui/install_help.js",
  "js/ui/invite_news.js",
  "js/ui/link_box.js",
  "js/ui/live.js",
  "js/ui/log.js",
  "js/ui/own_books_page.js",
  "js/ui/pages/authors.js",
  "js/ui/pages/compare.js",
  "js/ui/pages/data.js",
  "js/ui/pages/explain.js",
  "js/ui/pages/formats.js",
  "js/ui/pages/friends.js",
  "js/ui/pages/genders_card.js",
  "js/ui/pages/invite.js",
  "js/ui/pages/lists.js",
  "js/ui/pages/news.js",
  "js/ui/pages/overview.js",
  "js/ui/pages/profile.js",
  "js/ui/pages/published.js",
  "js/ui/pages/recap.js",
  "js/ui/pages/recs.js",
  "js/ui/pages/timeline.js",
  "js/ui/passkeys_page.js",
  "js/ui/people.js",
  "js/ui/photo_crop.js",
  "js/ui/places.js",
  "js/ui/profile_edit.js",
  "js/ui/profiles.js",
  "js/ui/progress_sheet.js",
  "js/ui/pull_refresh.js",
  "js/ui/reactions.js",
  "js/ui/review_text.js",
  "js/ui/review_tone.js",
  "js/ui/router.js",
  "js/ui/series.js",
  "js/ui/share.js",
  "js/ui/sheet.js",
  "js/ui/spotify.js",
  "js/ui/spotify_page.js",
  "js/ui/start_card.js",
  "js/ui/state.js",
  "js/ui/storage.js",
  "js/ui/store_view.js",
  "js/ui/swipe.js",
  "js/ui/sync.js",
  "js/ui/tips.js",
  "js/ui/titles.js",
  "js/ui/usage.js",
  "js/ui/wishes.js",
  "js/ui/works.js",
  "js/version.js",
  "icons/apple-touch-icon.png",
  "icons/icon-192.png",
  "data/world_map.json",   // country shapes for the map
];
const VENDOR_FILES = ["vendor/chart.umd.js"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    Promise.all([
      caches.open(APP_CACHE).then((cache) => cache.addAll(APP_FILES)),
      caches.open(VENDOR_CACHE).then((cache) => cache.addAll(VENDOR_FILES)),
    ])
      .catch(() => {})   // e.g. login just expired: then next time
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  const keep = [APP_CACHE, VENDOR_CACHE, COVER_CACHE];
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => /^(lesestatistik|captra)-/.test(n) && !keep.includes(n)).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

function storable(response) {
  return response && response.ok && response.type === "basic";   // no redirects to the login, no errors
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (storable(response)) cache.put(request, response.clone());
  return response;
}

async function networkFirst(request) {
  const cache = await caches.open(APP_CACHE);
  const fromNetwork = fetch(request).then((response) => {
    if (storable(response)) cache.put(request, response.clone());
    return response;
  });
  const slow = new Promise((resolve) => setTimeout(resolve, NETWORK_WAIT_MS));
  try {
    const first = await Promise.race([fromNetwork, slow]);
    if (first) return first;
  } catch (error) {
    // offline: from the cache, below
  }
  const cached = await cache.match(request, { ignoreSearch: request.mode === "navigate" })
    || (request.mode === "navigate" ? await cache.match("index.html") : null);
  return cached || fromNetwork;   // nothing cached: wait for the network after all
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;   // Goodreads & Co.: normal laden
  if (url.pathname.startsWith("/cdn-cgi/")) return;                               // Anmeldung von Cloudflare
  if (url.pathname === "/api/cover") {
    event.respondWith(cacheFirst(request, COVER_CACHE));
  } else if (url.pathname.startsWith("/api/")) {
    return;
  } else if (url.pathname.startsWith("/vendor/")) {
    event.respondWith(cacheFirst(request, VENDOR_CACHE));
  } else {
    event.respondWith(networkFirst(request));
  }
});
