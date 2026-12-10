import assert from "node:assert/strict";
import { parseTable, parseNum, parseDay, SPECS, TYPES, template, autoMap, hasHeader, plan, summary } from "./import-lib.js";

// reading
assert.deepEqual(parseTable('a,b\n"x, y","he said ""hi"""\r\n\n1,2'), [["a", "b"], ["x, y", 'he said "hi"'], ["1", "2"]]);
assert.deepEqual(parseTable("a\tb\n1\t2"), [["a", "b"], ["1", "2"]]);
assert.deepEqual(parseTable("a;b\n1,5;2"), [["a", "b"], ["1,5", "2"]]);
assert.deepEqual(parseTable('﻿n\n"line\nbreak"'), [["n"], ["line\nbreak"]]);
assert.equal(parseNum("$1,200.50"), 1200.5); assert.equal(parseNum(""), null); assert.ok(Number.isNaN(parseNum("abc"))); assert.equal(parseNum("(5)"), -5); assert.equal(parseNum("12."), 12);
assert.equal(parseDay("2026-12-09"), "2026-12-09"); assert.equal(parseDay("12/9/2026"), "2026-12-09"); assert.equal(parseDay("Dec 9, 2026"), "2026-12-09");
assert.equal(parseDay("9 December 2026"), "2026-12-09"); assert.equal(parseDay("1/5/27"), "2027-01-05"); assert.equal(parseDay(""), null);
assert.equal(parseDay("soon"), undefined); assert.equal(parseDay("2026-02-30"), undefined); assert.equal(parseDay("46365"), "2026-12-09");

// templates read back and match themselves
for (const t of TYPES) {
  const rows = parseTable(template(t));
  assert.ok(hasHeader(t, rows), t);
  const m = autoMap(t, rows[0]);
  assert.equal(Object.keys(m).length, SPECS[t].fields.length, t + " template maps every field");
  const r = plan(t, rows.slice(1), m, { prods: [{ id: "p1", product_title: "Rope leash", variant_title: "", sku: "LEASH-SAGE", shopify_variant_id: "manual:1" }], partners: [], purch: t === "payments" ? [{ id: "b1", order_ref: "po-1001", supplier: "H" }] : [], payments: [], squotes: [] }, "2026-12-09");
  assert.equal(r.error, "", t);
  assert.equal(r.counts.skip, 0, t + " template has nothing skipped: " + JSON.stringify(r.items.filter((x) => x.action === "skip")));
}
assert.deepEqual(autoMap("products", ["Item name", "Colour", "sku", "Retail price", "Stock", "whatever"]), { name: 0, variant: 1, sku: 2, price: 3, on_hand: 4 });
assert.equal(hasHeader("products", [["Rope leash", "Sage"]]), false);
assert.match(plan("products", [], {}, {}, "2026-12-09").error, /Product name/);

// products: new, update by SKU, store product, duplicate, bad number, blank keeps
const have = { prods: [
  { id: "p1", product_title: "Rope leash", variant_title: "Sage", sku: "LEASH-SAGE", price: 24, shopify_variant_id: "manual:1" },
  { id: "p2", product_title: "Store bed", variant_title: "Default Title", sku: "BED", price: 89, shopify_variant_id: "447" }],
  partners: [{ id: "f1", name: "Harbor Rope Works", kind: "factory" }],
  purch: [{ id: "b1", order_ref: "PO-1001", supplier: "Harbor Rope Works", ordered_on: "2026-12-01", currency: "USD", fx_to_usd: 1, status: "ordered" }, { id: "b9", order_ref: "PO-OLD", supplier: "X", status: "canceled" }],
  payments: [{ id: "y1", purchase_id: "b1", kind: "deposit", amount: 432, due_on: "2026-12-09", paid_on: null }],
  squotes: [{ id: "q1", item: "Rope leash", partner_id: "f1", quoted_on: "2026-12-09" }] };
const pm = { name: 0, variant: 1, sku: 2, price: 3, on_hand: 4, monthly_sales: 5, moq: 6, case_pack: 7 };
let r = plan("products", [
  ["New toy", "", "TOY-1", "18", "130", "40", "", ""],
  ["Renamed leash", "", "leash-sage", "", "120", "", "200", "20"],
  ["Store bed", "", "BED", "99", "5", "", "100", ""],
  ["Store bed", "", "BED", "", "", "", "", ""],
  ["", "", "X", "", "", "", "", ""],
  ["Bad", "", "B-1", "abc", "", "", "", ""],
  ["Store bed 2", "", "bed", "", "", "", "", ""],
], pm, have, "2026-12-09");
assert.deepEqual(r.counts, { new: 1, update: 2, skip: 4 });
assert.deepEqual(r.items[0].data, { id: null, fromStore: false, product_title: "New toy", variant_title: "", sku: "TOY-1", price: 18, rule: { on_hand_count: 130, on_hand_at: "2026-12-09", monthly_sales: 40 } });
assert.equal(r.items[1].data.id, "p1"); assert.equal(r.items[1].data.price, 24); assert.equal(r.items[1].data.variant_title, "Sage");
assert.deepEqual(r.items[1].data.rule, { moq: 200, case_pack: 20, on_hand_count: 120, on_hand_at: "2026-12-09" });
assert.equal(r.items[2].data.fromStore, true); assert.deepEqual(r.items[2].data.rule, { moq: 100 });
assert.match(r.items[3].why, /Same SKU as row 3/); assert.match(r.items[4].why, /No product name/); assert.match(r.items[5].why, /abc/);
assert.equal(summary(r.counts, "product"), "1 new, 2 to update, 4 skipped");

// partners
r = plan("partners", [["harbor rope works", "Freight forwarder", "Yiwu", "cn", "", "", ""], ["New Co", "", "", "", "", "", ""], ["Odd Co", "wizard", "", "", "", "", ""], ["new co", "", "", "", "", "", ""]],
  autoMap("partners", ["Name", "Kind", "City", "Country", "What they make", "Contact", "Notes"]), have, "2026-12-09");
assert.deepEqual(r.counts, { new: 2, update: 1, skip: 1 });
assert.deepEqual(r.items[0].data, { id: "f1", row: { name: "Harbor Rope Works", kind: "forwarder", city: "Yiwu", country: "CN" } });
assert.deepEqual(r.items[1].data.row, { name: "New Co", kind: "factory", country: "CN" });
assert.equal(r.items[2].data.row.kind, "other"); assert.equal(r.items[2].notes.length, 1);

// orders: grouped by ref, update replaces, unknown SKU kept as described line, unit cost fills the total, canceled orders don't match
const om = autoMap("orders", ["Order ref", "Supplier", "Ordered on", "Currency", "FX rate", "Line type", "SKU", "Product", "Description", "Quantity", "Unit cost", "Line total"]);
r = plan("orders", [
  ["PO-2", "Harbor Rope Works", "12/10/2026", "usd", "", "", "LEASH-SAGE", "", "", "240", "6", ""],
  ["po-2", "", "", "", "", "Freight", "", "", "Sea freight", "", "", "300"],
  ["PO-2", "", "", "", "", "", "NOPE", "Mystery", "", "10", "", "50"],
  ["PO-1001", "", "", "", "", "duty", "", "", "", "", "", "86.40"],
  ["PO-OLD", "X", "", "", "", "", "", "Thing", "", "5", "1", ""],
  ["PO-3", "", "", "", "", "", "", "Thing", "", "5", "1", ""],
  ["PO-4", "Y", "", "", "", "", "", "Thing", "", "", "", ""],
  ["PO-5", "Y", "tomorrow", "", "", "", "", "Thing", "", "1", "1", ""],
  ["", "Y", "", "", "", "", "", "Thing", "", "1", "1", ""],
], om, have, "2026-12-09");
assert.deepEqual(r.counts, { new: 2, update: 1, skip: 4 });
const o2 = r.items[0];
assert.deepEqual(o2.rows, [1, 2, 3]); assert.equal(o2.action, "new");
assert.deepEqual(o2.data.row, { supplier: "Harbor Rope Works", order_ref: "PO-2", ordered_on: "2026-12-10", currency: "USD", fx_to_usd: 1 });
assert.deepEqual(o2.data.lines, [{ kind: "product", product_id: "p1", description: "Rope leash · Sage", qty: 240, amount: 1440 }, { kind: "freight", product_id: null, description: "Sea freight", qty: 0, amount: 300 }, { kind: "product", product_id: null, description: "Mystery", qty: 10, amount: 50 }]);
assert.equal(o2.notes.length, 1);
const o1 = r.items.find((x) => x.title.startsWith("PO-1001"));
assert.equal(o1.action, "update"); assert.equal(o1.data.id, "b1"); assert.equal(o1.data.row.ordered_on, "2026-12-01"); assert.equal(o1.data.row.supplier, "Harbor Rope Works");
assert.equal(r.items.find((x) => x.title.startsWith("PO-OLD")).action, "new");
assert.match(r.items.find((x) => x.title.startsWith("PO-3")).why, /No supplier/);
assert.match(r.items.find((x) => x.title.startsWith("PO-4")).why, /No lines/);
assert.match(r.items.find((x) => x.title.startsWith("PO-5")).why, /tomorrow/);

// payments
const ym = autoMap("payments", ["Order ref", "Kind", "Amount", "Due on", "Paid on", "Notes"]);
r = plan("payments", [["po-1001", "Deposit", "432.00", "2026-12-09", "2026-12-09", ""], ["PO-1001", "Balance", "$1,008", "1/13/2027", "", ""], ["PO-1001", "Balance", "1008", "2027-01-13", "", ""],
  ["PO-77", "Deposit", "5", "", "", ""], ["PO-1001", "gift", "5", "", "", ""], ["PO-1001", "fees", "", "", "", ""], ["PO-1001", "deposit", "432", "2026-12-09", "", ""]], ym, have, "2026-12-09");
assert.deepEqual(r.counts, { new: 1, update: 1, skip: 5 });
assert.deepEqual(r.items[0].data, { id: "y1", purchase_id: "b1", row: { kind: "deposit", amount: 432, due_on: "2026-12-09", paid_on: "2026-12-09" } });
assert.deepEqual(r.items[1].data.row, { kind: "balance", amount: 1008, due_on: "2027-01-13" });
assert.match(r.items[2].why, /Same payment as row 2/); assert.match(r.items[3].why, /No order has that ref/); assert.match(r.items[4].why, /gift/); assert.match(r.items[5].why, /No amount/);

// quotes
const qm = autoMap("quotes", ["Product", "Factory", "Unit price", "Currency", "MOQ", "Days to make", "Sample cost", "Payment terms", "Quoted on", "Status", "Notes"]);
r = plan("quotes", [["Rope leash", "harbor rope works", "5.80", "", "200", "30", "", "", "2026-12-09", "Picked", ""], ["Rope leash", "Unknown Co", "6.10", "usd", "", "", "", "", "", "", ""], ["Rope leash", "", "1", "", "", "900", "", "", "", "", ""]], qm, have, "2026-12-09");
assert.deepEqual(r.counts, { new: 1, update: 1, skip: 1 });
assert.deepEqual(r.items[0].data, { id: "q1", row: { item: "Rope leash", partner_id: "f1", quoted_on: "2026-12-09", unit_price: 5.8, moq: 200, lead_days: 30, status: "picked" } });
assert.deepEqual(r.items[1].data.row, { item: "Rope leash", partner_id: null, quoted_on: "2026-12-09", unit_price: 6.1, currency: "USD" }); assert.equal(r.items[1].notes.length, 1);

// too many rows
assert.match(plan("partners", Array.from({ length: 1001 }, (_, i) => ["Co " + i]), { name: 0 }, have, "2026-12-09").error, /1001 rows/);
console.log("import-lib: all checks passed");
