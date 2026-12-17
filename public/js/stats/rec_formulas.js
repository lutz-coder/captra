// "Wie wird das berechnet?" at the bottom of Vorschläge: your own numbers from the engine's last run
// (engine/python/lanes.py: estimate, candidates, factor per lane, lane_mix.py: own test, other profiles for comparison). Text only; ui/pages/recs.js draws it.

const number = (v, digits, decimal) => Number(v).toFixed(digits).replace(".", decimal);
const signed = (v, decimal) => (v > 0 ? "+" : v < 0 ? "−" : "±") + number(Math.abs(v), 2, decimal);

export function formulaNumbers(data, decimal = ",") {
  if (!data || !Array.isArray(data.lanes)) return null;
  const e = data.estimate;
  const estimate = e && e.online_books
    ? `Deine Abweichung von der Online-Bewertung: ${signed(e.deviation, decimal)} ★ (aus ${e.online_books} Büchern). Dein Ø: ${number(e.mean, 2, decimal)} ★.`
    : e ? `Dein Ø: ${number(e.mean, 2, decimal)} ★ (noch keine Bücher mit Online-Bewertung).` : "";
  const lanes = data.lanes.map((w) => {
    if (w.factor == null) return `${w.name}: noch nicht gemessen`;
    const head = `${w.name}: ${number(w.factor, 1, decimal)}× so viele Treffer wie Zufall`;
    const m = w.measured;   // own test weighed against the other profiles (engine/python/lane_mix.py)
    if (!m || m.group == null) return head;
    if (m.own == null) return `${head} (Wert der anderen Profile, noch nicht selbst gemessen)`;
    const range = `${number(m.own_low, 1, decimal)}–${number(m.own_high, 1, decimal)}×`;
    if (m.weight >= 1) return `${head} (deine Messung, 90 %: ${range}; andere Profile zum Vergleich ${number(m.group, 1, decimal)}×)`;
    return `${head} (deine Messung ${number(m.own, 1, decimal)}×, 90 %: ${range}; andere Profile ${number(m.group, 1, decimal)}×; deine Messung zählt ${Math.round(m.weight * 100)} %)`;
  });
  const w = data.weights;   // measured per profile in the time-travel test (engine/python/weights.py)
  const weights = w
    ? `Gewichte aus deiner Zeitreise: 5 ★ zählt ${number(w.five, 1, decimal)}× so viel wie 4 ★, gemerkte Bücher zählen ${number(w.saved, 1, decimal)}× als Lieblinge, bei Klassikern zählt die Bekanntheit ${Math.round(w.fame * 100)} %.`
    : "";
  const order = !w ? ""
    : w.order === "estimate" ? "Reihenfolge in den Wegen: nach Sterne-Schätzung (in deiner Zeitreise klar besser)."
      : w.order === "tie" ? "Reihenfolge in den Wegen: nach der Regel des Wegs, die Sterne-Schätzung entscheidet nur bei fast gleichen Büchern (in deiner Zeitreise klar besser)."
        : "Reihenfolge in den Wegen: nach der Regel des Wegs; die Sterne-Schätzung steht nur als Info dabei.";
  return { estimate, weights, order, candidates: data.candidates ? `Kandidaten im letzten Rechenlauf: ${data.candidates}` : "", lanes };
}
