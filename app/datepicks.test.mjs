import assert from "node:assert/strict";
import { picksFor, pickOptions, shiftDay, shortDay } from "./datepicks.js";

// direction follows the iPhone app's labels
for (const l of ["Paid", "Shipped", "Arrived", "Ordered", "Ordered on", "Quoted", "Quoted on", "Asked for", " arrived "]) assert.equal(picksFor(l), "behind", l);
for (const l of ["Due", "Ready", "Starts", "Ends", "Until", "", undefined]) assert.equal(picksFor(l), "ahead", String(l));

// four picks each way, Today first
assert.deepEqual(pickOptions("ahead").map((p) => p[1]), [0, 7, 14, 30]);
assert.deepEqual(pickOptions("behind").map((p) => p[1]), [0, -1, -7, -14]);
assert.equal(pickOptions("ahead")[0][0], "Today");

// day math across month, year, and DST edges
assert.equal(shiftDay("2026-12-19", 14), "2027-01-02");
assert.equal(shiftDay("2026-03-01", -1), "2026-02-28");
assert.equal(shiftDay("2026-03-07", 7), "2026-03-14");
assert.equal(shiftDay("2026-11-01", -7), "2026-10-25");
assert.equal(shortDay("2026-12-26"), "Dec 26");

console.log("datepicks ok");
