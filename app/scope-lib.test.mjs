import assert from "node:assert/strict";
import { paymentPlan, cashWeeks, reorderPlan, wholesaleTiming, receiveSummary, qcResult, supplierScore, compareQuotes, seasonalPace, typedStock } from "./scope-lib.js";

// payment plan
assert.deepEqual(paymentPlan({ total: 1000, terms: "30/70", orderedOn: "2026-12-01", readyOn: "2027-01-10" }),
  [{ kind: "deposit", amount: 300, due_on: "2026-12-01" }, { kind: "balance", amount: 700, due_on: "2027-01-10" }]);
assert.equal(paymentPlan({ total: 999.99, terms: "30/70", orderedOn: "2026-12-01" })[1].amount, 699.99);
assert.equal(paymentPlan({ total: 500, terms: "100", orderedOn: "2026-12-01" }).length, 1);

// cash weeks: Monday weeks, overdue lands in week 1, paid skipped, running balance
const cw = cashWeeks([{ amount: 300, due_on: "2026-11-20" }, { amount: 700, due_on: "2026-12-17" }, { amount: 50, due_on: "2026-12-09", paid_on: "2026-12-09" }],
  { start: "2026-12-08", weeks: 4, inflowPerDay: 10, opening: 1000 });
assert.equal(cw[0].week, "2026-12-07");
assert.equal(cw[0].out, 300); assert.equal(cw[0].overdue, 300);
assert.equal(cw[1].out, 700);
assert.equal(cw[0].running, 1000 + 70 - 300);
assert.equal(cw[3].running, 1000 + 280 - 1000);

// seasonality
assert.equal(seasonalPace(2, [1,1,1,1,1,1,1,1,1,1,1,3], "2026-12-08"), 6);
assert.equal(seasonalPace(2, null, "2026-12-08"), 2);

// reorder: 100 on hand, 1/day, 60 lead + 14 safety -> 26 days to order, ~100+ units to cover
let r = reorderPlan({ onHand: 100, dailySales: 1, leadDays: 60, today: "2026-01-01" });
assert.equal(r.daysLeft, 100); assert.equal(r.status, "ok"); assert.equal(r.orderBy, "2026-01-27");
assert.equal(r.units, 64); // 164 needed - 100 on hand
r = reorderPlan({ onHand: 100, dailySales: 1, leadDays: 60, today: "2026-01-01", rule: { moq: 300, case_pack: 48 } });
assert.equal(r.units, 336); // MOQ 300, rounded up to 7 cases of 48
r = reorderPlan({ onHand: 50, dailySales: 1, leadDays: 60, today: "2026-01-01" });
assert.equal(r.status, "order_now");
r = reorderPlan({ onHand: 0, dailySales: 0, today: "2026-01-01" });
assert.equal(r.status, "no_sales");
r = reorderPlan({ onHand: 100, dailySales: 0, today: "2026-01-01", rule: { launch_until: "2026-02-01", launch_daily: 5 } });
assert.equal(r.launch, true); assert.equal(r.pace, 5); assert.equal(r.status, "order_now");
// December spike shortens days left
const flat = reorderPlan({ onHand: 100, dailySales: 1, leadDays: 30, today: "2026-11-15" });
const peak = reorderPlan({ onHand: 100, dailySales: 1, leadDays: 30, today: "2026-11-15", rule: { season: [1,1,1,1,1,1,1,1,1,1,1,3] } });
assert.ok(peak.daysLeft < flat.daysLeft);

// wholesale timing
const wt = wholesaleTiming([
  { shop: "Paws Boutique", day: "2026-06-01", qty: 12 }, { shop: "Paws Boutique", day: "2026-07-15", qty: 12 }, { shop: "Paws Boutique", day: "2026-08-29", qty: 24 },
  { shop: "Bark Shop", day: "2026-11-01", qty: 6 }, { shop: "Bark Shop", day: "2026-11-29", qty: 6 },
  { shop: "New Pet", day: "2026-12-01", qty: 6 },
], "2026-12-08");
assert.equal(wt[0].shop, "Paws Boutique"); assert.equal(wt[0].everyDays, 45); assert.equal(wt[0].state, "quiet");
assert.equal(wt.find((x) => x.shop === "Bark Shop").state, "on_track");
assert.equal(wt.find((x) => x.shop === "New Pet").state, "new");

// receiving + QC + scores + quotes
assert.deepEqual(receiveSummary([{ expected: 100, counted: 96, damaged: 2 }, { expected: 50, counted: 52, damaged: 0 }]), { expected: 150, counted: 148, damaged: 2, short: 2, over: 0, good: 146 });
assert.deepEqual(qcResult({ unitsChecked: 80, defects: 2 }), { rate: 0.025, suggest: "pass" });
assert.equal(qcResult({ unitsChecked: 80, defects: 5 }).suggest, "fail");
assert.equal(supplierScore({}), null);
assert.equal(supplierScore({ qcPass: 1, defectRate: 0, onTime: 1, sampleRating: 5 }), 100);
assert.ok(supplierScore({ qcPass: 0.5, defectRate: 0.04, onTime: 0.5 }) < 60);
const cq = compareQuotes([{ id: "a", unit_price: 20, currency: "CNY", moq: 500 }, { id: "b", unit_price: 3.1, moq: 300, sample_cost: 50 }], { CNY: 0.14 });
assert.equal(cq[0].id, "a"); assert.equal(cq[0].unitUsd, 2.8); assert.equal(cq[1].firstOrder, 980);

console.log("scope-lib: all tests pass");

// typed stock: count, less the pace each day, plus arrivals; never below zero before a delivery
assert.equal(typedStock({ count: 60, countedOn: "2026-12-01", dailyPace: 3, today: "2026-12-08" }), 39);
assert.equal(typedStock({ count: 10, countedOn: "2026-11-08", arrivals: [{ day: "2026-12-07", units: 100 }], dailyPace: 1, today: "2026-12-08" }), 99);
assert.equal(typedStock({ count: 5, countedOn: "2026-12-08", arrivals: [{ day: "2026-12-01", units: 20 }], dailyPace: 0, today: "2026-12-08" }), 25);
