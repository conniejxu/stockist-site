// node app/forecast-lib.test.mjs
import assert from "node:assert/strict";
import { paceFrom, seasonFromHistory, seasonFromMonths, accuracy, forecast, expectedForMonth, fillDays, runOutDay, _t } from "./forecast-lib.js";
const { addDays } = _t;
const today = "2026-12-11";
const mk = (count, f) => Array.from({ length: count }, (_, i) => { const day = addDays(today, -(count - i)); return { day, ...f(i, day) }; });

// too little history: no pace
assert.equal(paceFrom(mk(10, () => ({ units: 2, on_hand: 50 })), { today }), null);
assert.equal(paceFrom([], { today }), null);

// steady seller: 2 a day, all ways of counting agree
{ const p = paceFrom(mk(90, () => ({ units: 2, on_hand: 50 })), { today });
  assert.equal(p.daily, 2); assert.equal(p.plain, 2); assert.equal(p.soldOutDays, 0); assert.equal(p.countedDays, 90); assert.equal(p.trend, "steady"); assert.equal(p.to, "2026-12-10"); }

// today is never counted, and days past the window are ignored
{ const s = [...mk(200, () => ({ units: 1, on_hand: 9 })), { day: today, units: 500, on_hand: 9 }];
  const p = paceFrom(s, { today }); assert.equal(p.daily, 1); assert.equal(p.countedDays, 90); }

// sold-out days are left out: 3 a day while in stock, then 20 days at zero stock
{ const s = mk(60, (i) => i < 40 ? { units: 3, on_hand: 30 } : { units: 0, on_hand: 0 });
  const p = paceFrom(s, { today }); assert.equal(p.soldOutDays, 20); assert.equal(p.countedDays, 40); assert.equal(p.daily, 3);
  // without stock figures the same days read as a slump
  const q = paceFrom(s.map((d) => ({ ...d, on_hand: null })), { today }); assert.equal(q.soldOutDays, 0); assert.ok(q.daily < 2.2); }
// a sale on a zero-stock day (a pre-order, or stock that came and went) still counts
{ const s = mk(30, (i) => i === 29 ? { units: 4, on_hand: 0 } : { units: 1, on_hand: 5 }); assert.equal(paceFrom(s, { today }).soldOutDays, 0); }
// sold out almost the whole time: not enough days left to call it
assert.equal(paceFrom(mk(60, (i) => i < 10 ? { units: 3, on_hand: 5 } : { units: 0, on_hand: 0 }), { today }), null);

// recent weeks count double: 1 a day, then 3 a day for the last 28 days
{ const p = paceFrom(mk(84, (i) => ({ units: i < 56 ? 1 : 3, on_hand: 99 })), { today });
  assert.equal(p.plain.toFixed(3), (140 / 84).toFixed(3)); assert.equal(p.daily, (56 * 1 + 28 * 2 * 3) / (56 + 56)); assert.equal(p.trend, "faster"); assert.equal(p.trendPct, 200); }
{ const p = paceFrom(mk(84, (i) => ({ units: i < 56 ? 4 : 2, on_hand: 99 })), { today }); assert.equal(p.trend, "slower"); assert.equal(p.trendPct, -50); assert.ok(p.daily < p.plain); }
// too few sales to call a trend
{ const p = paceFrom(mk(84, (i) => ({ units: i === 70 || i === 20 ? 1 : 0, on_hand: 9 })), { today }); assert.equal(p.trend, null); }
// a product that only started selling in the last four weeks reads as faster, with no percent
{ const p = paceFrom(mk(84, (i) => ({ units: i < 56 ? 0 : 1, on_hand: 9 })), { today }); assert.equal(p.trend, "faster"); assert.equal(p.trendPct, null); }

// a young store is paced over the days it has
{ const p = paceFrom(mk(20, () => ({ units: 5, on_hand: 9 })), { today }); assert.equal(p.countedDays, 20); assert.equal(p.daily, 5); assert.equal(p.trend, null); }

// fillDays: gaps become zero-sales days with unknown stock
{ const f = fillDays([{ day: "2026-12-01", units: 2, on_hand: 3 }, { day: "2026-12-04", units: 1 }], "2026-12-01", "2026-12-05");
  assert.equal(f.length, 5); assert.deepEqual(f[1], { day: "2026-12-02", units: 0, on_hand: null }); assert.equal(f[3].units, 1); }

// same months last year: needs a full year, averages to 1, December busy
assert.equal(seasonFromHistory(mk(200, () => ({ units: 2 })), { today }), null);
{ const s = mk(420, (_, day) => ({ units: day.slice(5, 7) === "12" ? 6 : day.slice(5, 7) === "11" ? 4 : 2, on_hand: 99 }));
  const k = seasonFromHistory(s, { today }); assert.equal(k.length, 12);
  assert.ok(Math.abs(k.reduce((a, b) => a + b, 0) / 12 - 1) < 0.02); assert.ok(k[11] > 2 && k[10] > 1.4 && k[0] < 0.9);
  // thin sales: no season
  assert.equal(seasonFromHistory(mk(420, (i) => ({ units: i % 30 === 0 ? 1 : 0 })), { today }), null); }
// one wild month is capped
{ const k = seasonFromHistory(mk(420, (_, day) => ({ units: day.slice(5, 7) === "07" ? 100 : 1 })), { today }); assert.equal(k[6], 2.5); assert.ok(k.every((x) => x >= 0.4)); }

{ const totals = {}; for (let m = 1; m <= 12; m++) totals[`${m === 12 ? 2025 : 2026}-${String(m).padStart(2, "0")}`] = m === 12 ? 300 : 100;
  const k = seasonFromMonths(totals, { today, firstDay: "2025-11-20" }); assert.ok(k[11] > 2.2 && k[0] < 0.9);
  assert.equal(seasonFromMonths(totals, { today, firstDay: "2026-03-01" }), null); assert.equal(seasonFromMonths(null, { today }), null); }

// expected for a month, and how the forecast did
assert.equal(expectedForMonth(2, "2026-11"), 60); assert.equal(expectedForMonth(2, "2026-12", [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1.5]), 93);
assert.deepEqual(accuracy(100, 95), { expected: 100, actual: 95, offPct: 5, verdict: "close" });
assert.equal(accuracy(150, 100).verdict, "over"); assert.equal(accuracy(60, 100).verdict, "under"); assert.equal(accuracy(60, 100).offPct, 40);
assert.equal(accuracy(0, 0), null); assert.equal(accuracy(20, 0).verdict, "over");

// the whole thing for one product
{ const s = mk(90, (i) => ({ units: 2, on_hand: i > 80 && i < 86 ? 0 : 40 })).map((d) => d.on_hand === 0 ? { ...d, units: 0 } : d);
  const f = forecast(s, { today, log: { month: "2026-11", expected: 66 } });
  assert.equal(f.monthly, 60); assert.equal(f.sold_out_days, 5); assert.equal(f.last.month, "2026-11"); assert.equal(f.last.actual, 60); assert.equal(f.last.verdict, "close");
  assert.equal(f.season_auto, null); assert.equal(f.month_expected, 62); assert.equal(f.as_of, today);
  // a log for some other month is ignored
  assert.equal(forecast(s, { today, log: { month: "2026-09", expected: 66 } }).last, null); }
assert.equal(forecast(mk(5, () => ({ units: 1 })), { today }), null);
assert.equal(runOutDay(today, 51), "2027-01-31"); assert.equal(runOutDay(today, null), null);
console.log("forecast-lib: all checks passed");
