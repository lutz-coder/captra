// Card "Willkommen bei captra" on Übersicht and Vorschläge while a profile has no books (public/index.html,
// .start-card): each button leads to one way of getting the first books in.

import { on } from "./dom.js";
import { showPage } from "./router.js";
import { openSection } from "./pages/data.js";

export function setup() {
  on("click", "[data-start]", (event, button) => {
    const way = button.dataset.start;
    if (way === "search") {
      showPage("recs");
      const input = document.getElementById("book-search-input");
      input.scrollIntoView({ block: "center" });
      input.focus();
      return;
    }
    showPage("data");
    openSection(way, { direct: true });   // "import" (Goodreads CSV) or "reado"
  });
}
