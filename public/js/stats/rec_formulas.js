// "Wie wird das berechnet?" at the bottom of Vorschläge: every lane's rule and your own numbers from the engine's last
// run (engine/python/lanes.py: estimate, weights, factor per lane; lane_mix.py: own test or the other profiles').
// Text only; ui/pages/explain.js draws it.

const number = (v, digits, decimal) => Number(v).toFixed(digits).replace(".", decimal);

const RULES = {
  series: () => "nächster Band, wenn dir die Reihe gefällt",
  friends: () => "beste Sterne + 0,3 × Zahl der Freund:innen ab 4 ★",
  authors: () => "dein Ø bei der Autor:in, ab 3,75 ★",
  readers: () => "was Leser:innen deiner Bücher auch mochten",
  similar: () => "Nähe zu deinen Büchern ab 4 ★",
  phase: () => "Nähe zu einem deiner letzten 3 Bücher",
  new: () => "50 % Bekanntheit + 50 % Nähe, letzte 2 Jahre",
  klassiker: (fame) => `${fame} % Bekanntheit + ${100 - fame} % Nähe`,
};

// → { estimate, lanes: [{ name, rule, factor, others }] } or null; others: the factor comes from the other profiles
export function formulaNumbers(data, decimal = ",") {
  if (!data || !Array.isArray(data.lanes)) return null;
  const e = data.estimate;
  const estimate = !e ? ""
    : e.online_books ? `Online-Bewertung ${e.deviation < 0 ? "−" : "+"} ${number(Math.abs(e.deviation), 2, decimal)} ★ (deine Abweichung bei ${e.online_books} Büchern)`
      : `dein Ø ${number(e.mean, 2, decimal)} ★`;
  const fame = Math.round((data.weights ? data.weights.fame : 0.6) * 100);
  const lanes = data.lanes.map((w) => {
    const others = Boolean(w.factor != null && w.measured && w.measured.own == null);
    return { name: w.name, rule: RULES[w.id] ? RULES[w.id](fame) : "", factor: w.factor == null ? "–" : `${number(w.factor, 1, decimal)}×${others ? "*" : ""}`, others };
  });
  return { estimate, lanes };
}
