// Reorder forecasting math, with no DOM and no network, so the web app, the tests, and the store sync all share it.
// Everything here is arithmetic on a product's daily sales: no model, nothing that needs training.
//
// A "series" is one product's days, oldest first: [{ day: "YYYY-MM-DD", units, on_hand }]
//   units    what sold that day (0 when nothing did)
//   on_hand  stock at the end of that day when we know it, else null (we only know it from the day a store was connected)

const dayMs = 86400000;
const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const r1 = (v) => Math.round(v * 10) / 10;
const addDays = (day, k) => new Date(Date.parse(day + "T00:00:00Z") + k * dayMs).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / dayMs);

export const MIN_DAYS = 14;      // fewer selling days than this and we don't call a pace
export const WINDOW = 90;        // days of history the pace looks at
const RECENT = 28;               // the last four weeks count double
const TREND_MIN_UNITS = 8;       // too few sales and "faster" or "slower" is noise

// Fill the gaps so every day from `from` to `to` has a row. Missing days sold nothing and have no known stock.
export function fillDays(rows, from, to) {
  const by = new Map(rows.map((r) => [r.day, r]));
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) { const r = by.get(d); out.push({ day: d, units: Math.max(0, n(r?.units)), on_hand: r?.on_hand == null ? null : n(r.on_hand) }); }
  return out;
}

// A day counts as sold out when we know stock ended at zero and nothing sold. Those days say nothing about demand,
// so the pace leaves them out instead of reading them as "nobody wanted it".
export const soldOut = (d) => d.on_hand != null && d.on_hand <= 0 && !(d.units > 0);

// The pace for one product from its days, ending yesterday (today is never a full day).
// Returns null when there isn't enough to go on. Otherwise:
//   daily       units a day to plan with: recent weeks weighted double, sold-out days left out
//   plain       the simple average over the same days, for comparison
//   soldOutDays how many days were left out
//   countedDays how many days the pace is built from
//   trend       "faster" | "slower" | "steady" | null (null = not enough sales to say), with trendPct
export function paceFrom(series, { today, window = WINDOW } = {}) {
  if (!today || !series?.length) return null;
  const to = addDays(today, -1), first = series[0].day, from = first > addDays(to, -(window - 1)) ? first : addDays(to, -(window - 1));
  if (from > to) return null;
  const days = fillDays(series.filter((d) => d.day >= from && d.day <= to), from, to);
  const counted = days.filter((d) => !soldOut(d));
  if (counted.length < MIN_DAYS) return null;
  const recentFrom = addDays(to, -(RECENT - 1));
  let wSum = 0, wUnits = 0, units = 0;
  for (const d of counted) { const w = d.day >= recentFrom ? 2 : 1; wSum += w; wUnits += w * d.units; units += d.units; }
  const plain = units / counted.length, daily = wUnits / wSum;
  // Trend: the last four weeks against the four before, each at its own pace over the days that counted.
  const a = counted.filter((d) => d.day >= recentFrom), priorFrom = addDays(recentFrom, -RECENT), b = counted.filter((d) => d.day >= priorFrom && d.day < recentFrom);
  let trend = null, trendPct = null;
  const ua = a.reduce((s, d) => s + d.units, 0), ub = b.reduce((s, d) => s + d.units, 0);
  if (a.length >= MIN_DAYS && b.length >= MIN_DAYS && ua + ub >= TREND_MIN_UNITS && ub > 0) {
    const ratio = (ua / a.length) / (ub / b.length);
    trendPct = Math.round((ratio - 1) * 100);
    trend = ratio >= 1.15 ? "faster" : ratio <= 0.85 ? "slower" : "steady";
  } else if (a.length >= MIN_DAYS && b.length >= MIN_DAYS && ua >= TREND_MIN_UNITS && ub === 0) { trend = "faster"; trendPct = null; }
  return { daily, plain, soldOutDays: days.length - counted.length, countedDays: counted.length, units, trend, trendPct, from, to };
}

// Same months last year: a multiplier for each calendar month (Jan..Dec), averaging 1, from the last twelve full
// months of sales. `totals` is units by month: { "2026-11": 412, ... }. `firstDay` is the first day we have sales for.
// Returns null when there isn't a full year yet, or sales are too thin to trust.
// Kept between 0.4 and 2.5 so one odd month can't swing an order.
export function seasonFromMonths(totals, { today, firstDay } = {}) {
  if (!today || !totals || !firstDay) return null;
  const months = [];
  for (let i = 0, k = addDays(today.slice(0, 7) + "-01", -1).slice(0, 7); i < 12; i++) { months.unshift(k); k = addDays(k + "-01", -1).slice(0, 7); }
  if (firstDay > months[0] + "-01") return null;
  const units = months.map((k) => Math.max(0, n(totals[k])));
  if (units.reduce((s, u) => s + u, 0) < 60) return null;
  const pace = months.map((k, i) => units[i] / new Date(Date.UTC(Number(k.slice(0, 4)), Number(k.slice(5, 7)), 0)).getUTCDate());
  const mean = pace.reduce((s, p) => s + p, 0) / 12; if (!(mean > 0)) return null;
  const out = new Array(12).fill(1);
  months.forEach((k, i) => { out[Number(k.slice(5, 7)) - 1] = Math.round(Math.min(2.5, Math.max(0.4, pace[i] / mean)) * 100) / 100; });
  return out;
}
export function seasonFromHistory(series, { today } = {}) {
  if (!series?.length) return null;
  const totals = {}; for (const d of series) totals[d.day.slice(0, 7)] = (totals[d.day.slice(0, 7)] ?? 0) + n(d.units);
  return seasonFromMonths(totals, { today, firstDay: series[0].day });
}

// What we'd expect a month to sell at a daily pace, with that month's busy-season multiplier.
export function expectedForMonth(daily, month, season) {
  const y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7)), len = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const k = Array.isArray(season) && n(season[m - 1]) > 0 ? n(season[m - 1]) : 1;
  return r1(n(daily) * k * len);
}

// How last month's forecast did: expected against what sold.
// offPct is how far off the forecast was, as a share of what sold (0 = spot on). verdict is for the label.
export function accuracy(expected, actual) {
  const e = n(expected), a = n(actual);
  if (!(e > 0) && !(a > 0)) return null;
  if (!(a > 0)) return { expected: e, actual: 0, offPct: null, verdict: "over" };
  const off = (e - a) / a, offPct = Math.round(Math.abs(off) * 100);
  return { expected: e, actual: a, offPct, verdict: offPct <= 15 ? "close" : off > 0 ? "over" : "under" };
}

// Everything the reorder list shows for one product, from its days. `season` is the brand's own busy-months setting.
// `log` is the forecast we wrote down at the start of last month, if we did: { month: "YYYY-MM", expected }.
// Returns null when there isn't enough history; callers then keep the plain pace they already had.
export function forecast(series, { today, season, log, months, firstDay } = {}) {
  const p = paceFrom(series, { today }); if (!p) return null;
  const lastMonth = addDays(today.slice(0, 7) + "-01", -1).slice(0, 7);
  let last = null;
  if (log && log.month === lastMonth) {
    const actual = months ? n(months[lastMonth]) : series.filter((d) => d.day.slice(0, 7) === lastMonth).reduce((s, d) => s + n(d.units), 0);
    const a = accuracy(log.expected, actual); if (a) last = { month: lastMonth, ...a };
  }
  return {
    monthly: r1(p.daily * 30), plain_monthly: r1(p.plain * 30), sold_out_days: p.soldOutDays, counted_days: p.countedDays,
    trend: p.trend, trend_pct: p.trendPct, season_auto: months ? seasonFromMonths(months, { today, firstDay }) : seasonFromHistory(series, { today }), last, as_of: today,
    month_expected: expectedForMonth(p.daily, today.slice(0, 7), season),
  };
}

// The date stock runs out, from days left. Null when nothing is selling.
export const runOutDay = (today, daysLeft) => (daysLeft == null ? null : addDays(today, daysLeft));
export const _t = { addDays, daysBetween };
