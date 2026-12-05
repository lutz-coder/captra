// Embeds the official Goodreads widget for a shelf ("Grid Widget"), as
// Goodreads offers it for your own web pages: a <script> from goodreads.com that writes its
// books into the element with the id "gr_grid_widget_".
// The app then only reads this element (stats/live_shelf.js).
// It is a normal request of your browser, without login and without disguise.

// Only one widget at a time: all write into the same element "gr_grid_widget_".
let queue = Promise.resolve();

// Returns the widget's HTML. shelf: "currently-reading", "read", "to-read"
export function loadShelf(userId, shelf, count = 30, sort = "date_added") {
  const run = queue.then(() => loadOne(userId, shelf, count, sort));
  queue = run.catch(() => {});
  return run;
}

function loadOne(userId, shelf, count, sort) {
  return new Promise((resolve, reject) => {
    document.getElementById("gr_grid_widget_")?.remove();
    // <template> instead of <div>: the content is not shown and the small thumbnails
    // are not even loaded
    const box = document.createElement("template");
    box.id = "gr_grid_widget_";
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
    script.src = `https://www.goodreads.com/review/grid_widget/${encodeURIComponent(userId)}`
      + `?shelf=${encodeURIComponent(shelf)}&sort=${sort}&order=d&num_books=${count}`
      + `&_=${Date.now()}`;   // a new address every time: the browser must not keep an old list
    script.onload = () => finish("");
    script.onerror = () => finish("Goodreads nicht erreichbar");
    setTimeout(() => finish("Goodreads antwortet nicht"), 15000);
    document.body.appendChild(script);
  });
}
