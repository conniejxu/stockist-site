import assert from "node:assert/strict";
import { kindName, whereToFind, ago, summary, rowLine, previewLine, kindLine, savedLine, syncLine, toCsv, shopifyReturn, stripReturn, KINDS } from "./channels-lib.js";

const day = (d) => "D" + d.slice(5); // a stand-in for the page's date format
const now = Date.parse("2026-12-10T19:00:00Z");

// names
assert.equal(kindName("shopify"), "Shopify");
assert.equal(kindName("tiktok"), "TikTok Shop");
assert.equal(kindName("something-new"), "Other");
assert.equal(KINDS.some(([k]) => k === "shopify"), false, "Shopify stores are connected, not added by hand");
assert.match(whereToFind("etsy"), /Order Items CSV/);
assert.match(whereToFind("amazon"), /Manage FBA Inventory/);
assert.match(whereToFind("wholesale"), /SKU or product name, a quantity, and a date/);

// how long ago
assert.equal(ago(now - 30e3, now), "just now");
assert.equal(ago(now - 5 * 60e3, now), "5 min ago");
assert.equal(ago(now - 2 * 3600e3, now), "2 hr ago");
assert.equal(ago(now - 26 * 3600e3, now), "yesterday");
assert.equal(ago(now - 3 * 86400e3, now), "3 days ago");

// the line under each channel
const shop = { kind: "shopify", name: "nestist-test-store", status: "connected", last_ok_at: "2026-12-10T18:55:00.441+00:00", stats: { variants: 30, orders: 2 } };
assert.equal(summary(shop, day, now), "Synced 5 min ago · 30 products");
assert.equal(rowLine(shop, day, now), "Shopify · Synced 5 min ago · 30 products");
assert.equal(summary({ ...shop, status: "disconnected" }, day, now), "Not connected. Connect it again to keep it in sync.");
assert.equal(summary({ kind: "shopify", status: "connected", stats: {} }, day, now), "Connected. The first sync is on its way.");
const etsy = { kind: "etsy", name: "Etsy", status: "report", stats: { products: 1, from: "2026-11-12", to: "2026-12-09" } };
assert.equal(summary(etsy, day, now), "Report from D11-12 to D12-09 · 1 product");
assert.equal(rowLine(etsy, day, now), "Report from D11-12 to D12-09 · 1 product", "the kind isn't repeated when the name says it");
assert.equal(summary({ kind: "faire", name: "Faire", status: "report", stats: {} }, day, now), "No report yet");
assert.equal(rowLine({ kind: "amazon", name: "Amazon US", stats: {} }, day, now), "Amazon · No report yet");

// report preview and result
assert.equal(previewLine({ products: 2, rows: 4, from: "2026-11-12", to: "2026-12-08", days: 27 }, day), "2 products in 4 rows, from D11-12 to D12-08.");
assert.equal(previewLine({ needs_days: true, products: 1, rows: 1 }, day), "1 product in 1 row.");
assert.match(kindLine("stock"), /stock report/);
assert.match(kindLine("sales"), /sales report/);
assert.equal(savedLine({ products: 12, new: 2, matched: 10, days: 28, from: "2026-11-12", to: "2026-12-09", units: 340 }, day),
  "Saved. 12 products and 340 units, from D11-12 to D12-09. 2 are new to your products.");
assert.equal(savedLine({ products: 1, new: 1, days: 30, units: 6 }, day), "Saved. 1 product and 6 units, over 30 days. 1 is new to your products.");
assert.equal(syncLine({ note: "Synced a moment ago." }), "Synced a moment ago.");
assert.equal(syncLine({ stats: { variants: 30, orders: 2, units: 2, days: 14 } }), "Synced. 30 products and 2 orders from the last 14 days.");
assert.equal(syncLine({}), "Synced.");

// Excel rows back to CSV
assert.equal(toCsv([["SKU", "Item, name", "Qty"], ["a-1", 'The "big" one', 2]]), 'SKU,"Item, name",Qty\na-1,"The ""big"" one",2');

// coming back from Shopify
assert.deepEqual(shopifyReturn("?shopify=connected&shop=a.myshopify.com"), { kind: "connected", shop: "a.myshopify.com" });
assert.deepEqual(shopifyReturn("?shopify=error&msg=No%20access"), { kind: "error", msg: "No access" });
assert.deepEqual(shopifyReturn("?shopify_claim=abc123&shop=b.myshopify.com"), { kind: "claim", code: "abc123", shop: "b.myshopify.com" });
assert.equal(shopifyReturn("?demo=1"), null);
assert.equal(stripReturn("?demo=1&shopify=connected&shop=a.myshopify.com"), "?demo=1");
assert.equal(stripReturn("?shopify_claim=abc&shop=b.myshopify.com"), "");

console.log("channels-lib: all checks passed");
