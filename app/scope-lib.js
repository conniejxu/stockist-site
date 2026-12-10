// The Supplyist, broader scope: pure helpers (no DOM, no network). Tested in test/scope-lib.test.mjs.
const n = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
const r2 = (x) => Math.round(x * 100) / 100;
const dayMs = 864e5;
const addDays = (d, k) => new Date(Date.parse(d + "T00:00:00Z") + k * dayMs).toISOString().slice(0, 10);
const weekOf = (d) => { const t = new Date(d + "T00:00:00Z"); const wd = (t.getUTCDay() + 6) % 7; return addDays(d, -wd); };

// Common payment terms -> schedule rows. "30/70": 30% deposit now, 70% balance before shipping.
export const TERMS = { "30/70": [0.3, 0.7], "50/50": [0.5, 0.5], "100": [1, 0], "0/100": [0, 1] };
export function paymentPlan({ total, terms = "30/70", orderedOn, readyOn, leadDays = 35 }) {
  const [dep, bal] = TERMS[terms] ?? TERMS["30/70"];
  const out = [];
  if (dep > 0) out.push({ kind: "deposit", amount: r2(n(total) * dep), due_on: orderedOn });
  if (bal > 0) out.push({ kind: "balance", amount: r2(n(total) - (dep > 0 ? r2(n(total) * dep) : 0)), due_on: readyOn || addDays(orderedOn, leadDays) });
  return out;
}

// Cash calendar: payments (due or paid) and expected sales cash, grouped by week, from a start date.
// payments: [{amount, due_on, paid_on}], inflowPerDay: expected sales cash a day. Returns [{week, out, in, net, running}]
export function cashWeeks(payments, { start, weeks = 12, inflowPerDay = 0, opening = 0 }) {
  const first = weekOf(start), rows = [];
  for (let i = 0; i < weeks; i++) rows.push({ week: addDays(first, i * 7), out: 0, in: r2(inflowPerDay * 7), overdue: 0 });
  const end = addDays(first, weeks * 7);
  for (const p of payments) {
    if (p.paid_on) continue;
    const d = p.due_on || start;
    if (d < first) { rows[0].out += n(p.amount); rows[0].overdue += n(p.amount); continue; }
    if (d >= end) continue;
    rows[Math.floor((Date.parse(d) - Date.parse(first)) / (7 * dayMs))].out += n(p.amount);
  }
  let run = n(opening);
  for (const r of rows) { r.out = r2(r.out); r.overdue = r2(r.overdue); r.net = r2(r.in - r.out); run = r2(run + r.net); r.running = run; }
  return rows;
}

// Seasonal pace: multiply the base daily pace by this month's factor (season = 12 numbers, Jan..Dec).
export function seasonalPace(base, season, day) {
  const m = new Date(day + "T00:00:00Z").getUTCMonth();
  const f = Array.isArray(season) && season.length === 12 ? n(season[m]) || 1 : 1;
  return base * f;
}

// Stock for a product you count by hand: your count, less what sells each day since, plus what arrived since.
// arrivals: [{day, units}]. Sales can't take stock below zero before a delivery lands.
export function typedStock({ count = 0, countedOn, arrivals = [], dailyPace = 0, today }) {
  const days = (a, b) => Math.max(0, (Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / dayMs);
  let stock = Math.max(0, n(count)), at = countedOn;
  const list = arrivals.map((a) => ({ day: a.day < countedOn ? countedOn : a.day > today ? today : a.day, units: Math.max(0, n(a.units)) })).sort((a, b) => a.day.localeCompare(b.day));
  for (const a of list) { stock = Math.max(0, stock - n(dailyPace) * days(at, a.day)) + a.units; at = a.day; }
  return Math.round(Math.max(0, stock - n(dailyPace) * days(at, today)));
}

// Smarter reorder: lead time + safety, seasonality over the cover window, launch mode, MOQ, and case packs.
// rule: { moq, case_pack, safety_days, season, launch_until, launch_daily }
export function reorderPlan({ onHand = 0, inbound = 0, dailySales = 0, leadDays = 60, today, rule = {}, coverDays = 90 }) {
  const safety = rule.safety_days ?? 14;
  const launch = rule.launch_until && today <= rule.launch_until && n(rule.launch_daily) > 0;
  const pace = (d) => launch && d <= rule.launch_until ? n(rule.launch_daily) : seasonalPace(dailySales, rule.season, d);
  const have = n(onHand) + n(inbound);
  if (!(pace(today) > 0)) return { status: "no_sales", daysLeft: null, orderBy: null, units: 0, pace: 0 };
  // walk forward day by day until stock runs out (cap 2 years)
  let left = have, daysLeft = 0;
  while (left > 0 && daysLeft < 730) { left -= pace(addDays(today, daysLeft)); if (left >= 0) daysLeft++; else break; }
  const orderIn = daysLeft - leadDays - safety;
  const orderBy = addDays(today, Math.max(0, orderIn));
  // units: cover lead + safety + coverDays after arrival, at the pace expected then
  let need = 0;
  for (let i = 0; i < leadDays + safety + coverDays; i++) need += pace(addDays(today, i));
  let units = Math.max(0, Math.ceil(need - have));
  if (units > 0 && n(rule.moq) > units) units = n(rule.moq);
  if (units > 0 && n(rule.case_pack) > 1) units = Math.ceil(units / n(rule.case_pack)) * n(rule.case_pack);
  const status = orderIn <= 0 ? "order_now" : orderIn <= 14 ? "order_soon" : "ok";
  return { status, daysLeft, orderBy, units, pace: r2(pace(today)), launch: !!launch };
}

// Wholesale: for each shop, typical days between orders and whether a reorder is late.
// orders: [{shop, day, qty}]. Returns [{shop, orders, units, last, everyDays, dueOn, late}]
export function wholesaleTiming(orders, today) {
  const by = new Map();
  for (const o of orders) { if (!o.shop || !o.day) continue; const a = by.get(o.shop) ?? []; a.push(o); by.set(o.shop, a); }
  const out = [];
  for (const [shop, list] of by) {
    const days = [...new Set(list.map((o) => o.day))].sort();
    const gaps = days.slice(1).map((d, i) => (Date.parse(d) - Date.parse(days[i])) / dayMs).sort((a, b) => a - b);
    const every = gaps.length ? Math.round(gaps.length % 2 ? gaps[(gaps.length - 1) / 2] : (gaps[gaps.length / 2 - 1] + gaps[gaps.length / 2]) / 2) : null;
    const last = days.at(-1), dueOn = every ? addDays(last, every) : null;
    const lateBy = dueOn ? Math.round((Date.parse(today) - Date.parse(dueOn)) / dayMs) : null;
    out.push({ shop, orders: days.length, units: list.reduce((a, o) => a + n(o.qty), 0), last, everyDays: every, dueOn,
      state: every == null ? "new" : lateBy > every * 0.5 ? "quiet" : lateBy > 0 ? "late" : "on_track" });
  }
  const rank = { quiet: 0, late: 1, on_track: 2, new: 3 };
  return out.sort((a, b) => rank[a.state] - rank[b.state] || String(b.last).localeCompare(String(a.last)));
}

// Receiving: compare counted against expected. lines: [{expected, counted, damaged}]
export function receiveSummary(lines) {
  let expected = 0, counted = 0, damaged = 0;
  for (const l of lines) { expected += n(l.expected); counted += n(l.counted); damaged += n(l.damaged); }
  return { expected, counted, damaged, short: Math.max(0, expected - counted), over: Math.max(0, counted - expected), good: Math.max(0, counted - damaged) };
}

// QC: defect rate and a pass suggestion against an AQL-style limit (default 2.5%).
export function qcResult({ unitsChecked, defects, limit = 0.025 }) {
  const u = n(unitsChecked), d = n(defects);
  if (!u) return { rate: null, suggest: "pending" };
  const rate = d / u;
  return { rate: Math.round(rate * 10000) / 10000, suggest: rate <= limit ? "pass" : "fail" };
}
export const QC_CHECKLIST = [
  "Count matches the order",
  "Colors match the approved sample",
  "Sizes and measurements within spec",
  "Seams, stitching, and finish",
  "Labels, tags, and care info",
  "Safety: small parts, sharp edges, loose eyes",
  "Packaging and barcodes scan",
  "Carton marks and carton count",
];

// Supplier score: 0-100 from QC pass rate, defect rate, on-time ready, and sample rating.
export function supplierScore({ qcPass = null, defectRate = null, onTime = null, sampleRating = null }) {
  const parts = [];
  if (qcPass != null) parts.push([qcPass, 0.35]);
  if (defectRate != null) parts.push([Math.max(0, 1 - defectRate / 0.05), 0.25]);
  if (onTime != null) parts.push([onTime, 0.25]);
  if (sampleRating != null) parts.push([(n(sampleRating) - 1) / 4, 0.15]);
  if (!parts.length) return null;
  const w = parts.reduce((a, p) => a + p[1], 0);
  return Math.round((parts.reduce((a, p) => a + p[0] * p[1], 0) / w) * 100);
}

// Quotes side by side: landed-ish unit cost (unit price + sample cost spread over MOQ), sorted cheapest first.
export function compareQuotes(quotes, fx = {}) {
  return quotes.map((q) => {
    const rate = q.currency && q.currency !== "USD" ? n(fx[q.currency]) || 1 : 1;
    const unit = n(q.unit_price) * rate, moq = Math.max(1, n(q.moq) || 1);
    return { ...q, unitUsd: r2(unit), firstOrder: r2(unit * moq + n(q.sample_cost) * rate) };
  }).sort((a, b) => a.unitUsd - b.unitUsd);
}
