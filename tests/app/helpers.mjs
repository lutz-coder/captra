// Shared helpers for the app tests: the sample CSV and a fixed "today".
import { readFileSync } from "node:fs";

import { parseGoodreadsCsv } from "../../public/js/data/csv.js";

export const SAMPLE = readFileSync(new URL("./fixtures/sample.csv", import.meta.url), "utf8");
export const TODAY = "2026-02-10";   // fixed day, so the tests always calculate the same

export function sampleBooks() {
  return parseGoodreadsCsv(SAMPLE);
}
