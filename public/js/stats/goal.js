// Reading goal: whether you are ahead of or behind your plan, and the values for the goal chart.
// The forecast itself (how many books by New Year's Eve) comes from forecast.js.

import { isRead } from "../data/books.js";
import { MONTHS, dayNumber, dayOfYear, daysInMonth, daysInYear, makeDate, monthOf, yearOf } from "../data/dates.js";

// fc: Ergebnis von forecast.forecast()
export function goalProgress(books, goal, today, fc) {
  const year = yearOf(today);
  const done = books.filter((b) => isRead(b) && b.dateRead && yearOf(b.dateRead) === year && b.dateRead <= today).length;
  const day = dayOfYear(today);
  const yearDays = daysInYear(year);
  const daysLeft = yearDays - day;
  const expectedNow = (goal * day) / yearDays;
  const remaining = Math.max(0, goal - done);
  const weeksLeft = daysLeft / 7;
  const total = fc ? fc.total : done;
  return {
    year,
    goal,
    done,
    percent: goal ? Math.round((100 * done) / goal) : 0,
    ahead: Math.round(done - expectedNow),   // positive = ahead of the plan
    forecast: total,
    forecastPercent: goal ? Math.round((100 * total) / goal) : 0,
    remaining,
    perWeekNeeded: weeksLeft > 0 ? remaining / weeksLeft : null,
    perWeekNow: fc ? fc.perWeek : null,
    reached: done >= goal,
  };
}

// Values for the goal chart, one point per month end: actually read (until today),
// plan (spread evenly), forecast from today and its range (low/high).
export function goalChartSeries(books, goal, today, fc) {
  const year = yearOf(today);
  const t = dayNumber(today);
  const done = books.filter((b) => isRead(b) && b.dateRead && yearOf(b.dateRead) === year && b.dateRead <= today).length;
  const labels = [];
  const actual = [];
  const plan = [];
  const forecast = [];
  const low = [];
  const high = [];
  const thisMonth = Number(today.slice(5, 7));
  for (let month = 1; month <= 12; month++) {
    const end = makeDate(year, month, daysInMonth(year, month));
    labels.push(MONTHS[month - 1]);
    plan.push(Math.round(((goal * dayOfYear(end)) / daysInYear(year)) * 10) / 10);
    // Every point stands for a month end. The current month has not ended yet: there is
    // only the forecast (dashed), which starts at the end of the last month.
    actual.push(end <= today
      ? books.filter((b) => isRead(b) && b.dateRead && yearOf(b.dateRead) === year && b.dateRead <= end).length
      : null);
    const ahead = dayNumber(end) - t;
    if (month < thisMonth - 1 || !fc) {
      forecast.push(null); low.push(null); high.push(null);
    } else if (month === thisMonth - 1 || end === today) {
      // connection: the forecast starts at the last real point
      const last = actual[actual.length - 1];
      forecast.push(last); low.push(last); high.push(last);
    } else {
      const more = fc.rate * ahead;
      // the range grows with the distance from today: on New Year's Eve it is as wide as fc.low/fc.high
      const share = fc.daysLeft ? Math.min(1, ahead / fc.daysLeft) : 1;
      const volume = (offset) => (offset === null ? null : Math.round(Math.max(done, done + more + offset * share) * 10) / 10);
      forecast.push(Math.round((done + more) * 10) / 10);
      low.push(volume(fc.lowOffset));
      high.push(volume(fc.highOffset));
    }
  }
  return { labels, actual, plan, forecast, low, high };
}

// The question for the new year's goal (ui/goal_question.js): in January, while this year has no goal and you did not
// skip it. → { year, lastBooks, lastGoal, suggestion } or null. The suggestion is last year's goal, else what you read.
export function goalQuestion(settings, day, lastBooks) {
  const year = yearOf(day);
  if (monthOf(day) !== 1 || Number(settings.goal_skipped) === year) return null;
  if (Number(settings.goal_year) === year && Number(settings.goal) > 0) return null;
  const lastGoal = Number(settings.goal_year) === year - 1 ? Number(settings.goal) || 0 : 0;
  return { year, lastBooks, lastGoal, suggestion: lastGoal || lastBooks || 0 };
}
