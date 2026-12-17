// Only one rule: every name a file uses must be defined or imported. A missing import in a browser-only page
// (no test imports it) otherwise only shows up as an error card in the app ("Can't find variable").
import globals from "globals";

const rules = { "no-undef": "error" };
const module = { ecmaVersion: "latest", sourceType: "module" };

export default [
  { files: ["public/js/**/*.js"], languageOptions: { ...module, globals: { ...globals.browser, Chart: "readonly" } }, rules },
  { files: ["public/sw.js"], languageOptions: { ...module, sourceType: "script", globals: globals.serviceworker }, rules },
  { files: ["server/**/*.js", "functions/**/*.js", "engine/**/*.mjs", "scripts/**/*.mjs", "wakeup/**/*.js", "demo/**/*.mjs"],
    languageOptions: { ...module, globals: { ...globals.node, ...globals.worker } }, rules },
];
