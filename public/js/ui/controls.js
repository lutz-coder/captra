// Gemeinsame Bedienelemente: Umschalter (data-setting), Zeitraum-Filter, Hell/Dunkel.

import { isRead } from "../data/books.js";
import { readYears } from "../stats/common.js";
import { el, on } from "./dom.js";
import { renderCurrentPage } from "./router.js";
import { saveSettings, settings, state } from "./state.js";

export function setup() {
  // All switches work the same: data-setting="metric" data-value="pages"
  on("click", "[data-setting]", (event, button) => {
    settings[button.dataset.setting] = button.dataset.value;
    applySettingsToControls();
    saveSettings();
    renderCurrentPage();
  });

  on("change", "#range-select", (event) => {
    settings.range = event.target.value;
    if (settings.range === "custom" && !settings.range_from) {
      // sensible start value: the whole period of the data
      const dated = state.books.filter((b) => isRead(b) && b.dateRead).map((b) => b.dateRead).sort();
      if (dated.length) {
        settings.range_from = dated[0].slice(0, 7);
        settings.range_to = dated[dated.length - 1].slice(0, 7);
      }
    }
    applySettingsToControls();
    saveSettings();
    renderCurrentPage();
  });

  on("change", "#range-from, #range-to", () => {
    settings.range_from = el("range-from").value;
    settings.range_to = el("range-to").value;
    saveSettings();
    renderCurrentPage();
  });

  on("change", "#split-outliers", (event) => {
    settings.split_outliers = event.target.checked;
    saveSettings();
    renderCurrentPage();
  });

  // light/dark "like the system": redraw when the system switches (chart colours)
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (settings.mode === "auto") renderCurrentPage();
  });
}

// Fills the period choice with the years from your data
export function buildRangeOptions() {
  const options = [["all", "Gesamter Zeitraum"], ["last12", "Letzte 12 Monate"],
    ...readYears(state.books).map((y) => [String(y), String(y)]), ["custom", "Eigener Zeitraum …"]];
  el("range-select").innerHTML = options.map(([value, label]) => `<option value="${value}">${label}</option>`).join("");
  // a stored year may no longer exist in new data
  if (!options.some(([value]) => value === String(settings.range))) settings.range = "all";
}

// Shows the current settings in all controls
export function applySettingsToControls() {
  for (const button of document.querySelectorAll("[data-setting]")) {
    button.classList.toggle("active", String(settings[button.dataset.setting]) === button.dataset.value);
  }
  el("range-select").value = String(settings.range);
  el("range-from").value = settings.range_from;
  el("range-to").value = settings.range_to;
  el("custom-range").hidden = settings.range !== "custom";
  el("split-outliers").checked = Boolean(settings.split_outliers);
  applyTheme();
}

// Sets light/dark as an attribute on <html>; css/colors.css does the rest
export function applyTheme() {
  const root = document.documentElement;
  if (settings.mode === "light" || settings.mode === "dark") root.setAttribute("data-mode", settings.mode);
  else root.removeAttribute("data-mode");
}
