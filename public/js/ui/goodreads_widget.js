// Embeds the official Goodreads widget for a shelf ("Grid Widget" or "Custom Widget"), as
// Goodreads offers it for your own web pages: a <script> from goodreads.com that writes its
// books into the element with the id "gr_grid_widget_".
// The app then only reads this element (stats/live_shelf.js).
// It is a normal request of your browser, without login and without disguise.

// For the shelf "read" the app takes the "Custom Widget" instead (custom: true): it also has your stars, your review
// and the author. It writes into the element "gr_custom_widget_<widget_id>".
// Only one widget at a time: all write into the same element.
// Goodreads keeps a finished Custom Widget per widget_id for a long time and ignores "_" (measured 2026-12-12:
// with widget_id=captra a book finished an hour before was missing, with another widget_id it was there).
// So every load gets its own widget_id.
let queue = Promise.resolve();
let loads = 0;
const customId = () => `captra${Date.now().toString(36)}${(loads++).toString(36)}`;

// Returns the widget's HTML. shelf: "currently-reading", "read", "to-read"
export function loadShelf(userId, shelf, count = 30, sort = "date_added", { custom = false } = {}) {
  const run = queue.then(() => loadOne(userId, shelf, count, sort, custom));
  queue = run.catch(() => {});
  return run;
}

const address = (userId, shelf, count, sort, custom, widgetId) => (custom
  ? `https://www.goodreads.com/review/custom_widget/${encodeURIComponent(userId)}.${encodeURIComponent(shelf)}`
    + `?shelf=${encodeURIComponent(shelf)}&sort=${sort}&order=d&num_books=${Math.min(count, 100)}`
    + `&show_title=1&show_author=1&show_cover=1&show_rating=1&show_review=1&widget_id=${widgetId}`
  : `https://www.goodreads.com/review/grid_widget/${encodeURIComponent(userId)}`
    + `?shelf=${encodeURIComponent(shelf)}&sort=${sort}&order=d&num_books=${count}`)
  + `&_=${Date.now()}`;   // a new address every time: the browser must not keep an old list

function loadOne(userId, shelf, count, sort, custom) {
  return new Promise((resolve, reject) => {
    const widgetId = custom ? customId() : "";
    const id = custom ? `gr_custom_widget_${widgetId}` : "gr_grid_widget_";
    document.getElementById(id)?.remove();
    // <template> instead of <div>: the content is not shown and the small thumbnails
    // are not even loaded
    const box = document.createElement("template");
    box.id = id;
    document.body.appendChild(box);

    const script = document.createElement("script");
    let done = false;
    const finish = (error) => {
      if (done) return;
      done = true;
      script.remove();
      const html = box.innerHTML;
      box.remove();
      if (error) reject(new Error(error));
      else resolve(html);
    };
    script.src = address(userId, shelf, count, sort, custom, widgetId);
    script.onload = () => finish("");
    script.onerror = () => finish("Goodreads nicht erreichbar");
    setTimeout(() => finish("Goodreads antwortet nicht"), 15000);
    document.body.appendChild(script);
  });
}
