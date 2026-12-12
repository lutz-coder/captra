// "Wie wird das berechnet?" at the bottom of Vorschläge: your own numbers from the engine's last run
// (engine/python/lanes.py: estimate, candidates, factor per lane). Text only; ui/pages/recs.js draws it.

const number = (v, digits, decimal) => Number(v).toFixed(digits).replace(".", decimal);
const signed = (v, decimal) => (v > 0 ? "+" : v < 0 ? "−" : "±") + number(Math.abs(v), 2, decimal);

export function formulaNumbers(data, decimal = ",") {
  if (!data || !Array.isArray(data.lanes)) return null;
  const e = data.estimate;
  const estimate = e && e.online_books
    ? `Deine Abweichung von der Online-Bewertung: ${signed(e.deviation, decimal)} ★ (aus ${e.online_books} Büchern). Dein Ø: ${number(e.mean, 2, decimal)} ★.`
    : e ? `Dein Ø: ${number(e.mean, 2, decimal)} ★ (noch keine Bücher mit Online-Bewertung).` : "";
  const lanes = data.lanes.map((w) => w.factor != null
    ? `${w.name}: ${number(w.factor, 1, decimal)}× so viele Treffer wie Zufall`
    : `${w.name}: noch nicht gemessen`);
  return { estimate, candidates: data.candidates ? `Kandidaten im letzten Rechenlauf: ${data.candidates}` : "", lanes };
}
