// "Was ist dein Leseziel für 2027?": the goal of last year does not carry on, so in January the overview asks once.
// Answered (settings.goal + goal_year) or "Ohne Ziel" (settings.goal_skipped), the card is gone.
// Only on your own profile (also as the admin), never when you look at someone else's.

import { today, yearOf } from "../data/dates.js";
import { yearNumbers } from "../stats/overview.js";
import { goalQuestion } from "../stats/goal.js";
import { canEdit, whoAmI } from "./access.js";
import { el, num, on, setText, show } from "./dom.js";
import { renderCurrentPage } from "./router.js";
import { saveSettings, settings, state } from "./state.js";
import { currentProfile } from "./storage.js";

export function renderGoalQuestion(day) {
  const mine = whoAmI().profile ? whoAmI().profile === currentProfile() : canEdit(currentProfile());
  const question = mine
    ? goalQuestion(settings, day, yearNumbers(state.books, yearOf(day) - 1, `${yearOf(day) - 1}-12-31`).books) : null;
  show("goal-question", Boolean(question));
  if (!question) return;
  setText("goal-question-title", `Was ist dein Leseziel für ${question.year}?`);
  setText("goal-question-sub", question.lastGoal
    ? `${question.year - 1} hast du ${num(question.lastBooks)} Bücher gelesen, dein Ziel waren ${num(question.lastGoal)}.`
    : `${question.year - 1} hast du ${num(question.lastBooks)} Bücher gelesen.`);
  const input = el("goal-question-input");
  if (document.activeElement !== input && !input.dataset.touched) input.value = question.suggestion ? String(question.suggestion) : "";
}

export function setup() {
  on("input", "#goal-question-input", (event, input) => { input.dataset.touched = "1"; });
  on("submit", "#goal-question", (event) => {
    event.preventDefault();
    const goal = Math.round(Number(el("goal-question-input").value) || 0);
    if (goal < 1) return;
    settings.goal = goal;
    settings.goal_year = yearOf(today());
    saveSettings();
    renderCurrentPage();
  });
  on("click", "#goal-question-skip", () => {
    settings.goal_skipped = yearOf(today());
    saveSettings();
    renderCurrentPage();
  });
}
