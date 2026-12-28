// The Supplyist: import from a spreadsheet. Pure functions, no I/O (tested with node, import-lib.test.mjs).
// The iPhone app has a straight port of this file (Import.swift). Keep the two in step.

export const MAX_ROWS = 1000;

// ---------- reading ----------
/**
 * File bytes to text. UTF-8 (BOM dropped), UTF-16 only with its BOM, else Windows-1252,
 * which is what Excel on Windows saves ("Café", "€12"). Trying UTF-16 without a BOM turns those files into gibberish.
 */
export function decodeText(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder("utf-8").decode(b.subarray(3));
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b.subarray(2));
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b.subarray(2));
  try { return new TextDecoder("utf-8", { fatal: true }).decode(b); } catch { return new TextDecoder("windows-1252").decode(b); }
}

/**
 * CSV or tab-separated text to rows of trimmed strings. Handles quotes, doubled quotes, line breaks inside quotes,
 * Windows (CRLF) and old Mac (CR only) line ends, and a space before a quoted cell.
 * Each row also carries .line, its row number in the spreadsheet (blank rows still count), for skip messages.
 */
export function parseTable(text) {
  let t = String(text ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const first = t.split("\n", 1)[0] ?? "";
  const count = (ch) => first.split(ch).length - 1;
  const sep = count("\t") > count(",") && count("\t") >= count(";") ? "\t" : count(";") > count(",") ? ";" : ",";
  const rows = [];
  let row = [], cell = "", quoted = false, i = 0, line = 1, start = 1;
  const end = () => { row.push(cell.trim()); Object.defineProperty(row, "line", { value: start }); rows.push(row); row = []; cell = ""; };
  while (i < t.length) {
    const c = t[i];
    if (quoted) {
      if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i += 2; continue; } quoted = false; i++; continue; }
      if (c === "\n") line++;
      cell += c; i++; continue;
    }
    if (c === '"' && cell.trim() === "") { cell = ""; quoted = true; i++; continue; }
    if (c === sep) { row.push(cell.trim()); cell = ""; i++; continue; }
    if (c === "\n") { end(); line++; start = line; i++; continue; }
    cell += c; i++;
  }
  if (cell !== "" || row.length) end();
  const out = rows.filter((r) => r.some((c) => c !== ""));
  Object.defineProperty(out, "sep", { value: sep });
  return out;
}

/**
 * A number from "1,200", "$24.00", "(5)", "US$5.80", "RMB 5.80", "5.80 USD", "240 pcs", "1.234,50", "€12,50".
 * The decimal mark is worked out per value; with decimalComma (a semicolon file) every comma is a decimal.
 * Blank is null. Not a number is NaN.
 */
export function parseNum(v, decimalComma = false) {
  let s = String(v ?? "").trim();
  if (s === "") return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1).trim(); }
  // Currency words and signs, and count words, before or after the number.
  s = s.replace(/^(?:US\$|USD|RMB|CNY|CN¥|EUR|GBP|CAD|AUD|HKD|JPY|C\$|A\$|HK\$)\s*/i, "")
    .replace(/\s*(?:USD|RMB|CNY|EUR|GBP|CAD|AUD|HKD|JPY|pcs|pc|pieces|units|unit|sets|set|pairs|ctns|cartons)\.?$/i, "")
    .replace(/[$€£¥\s\u00a0']/g, "");
  if (s.startsWith("-")) { neg = !neg; s = s.slice(1); }
  const lastComma = s.lastIndexOf(","), lastDot = s.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    // Both marks: the last one is the decimal ("1.234,50" or "1,234.50").
    s = lastComma > lastDot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (lastComma >= 0) {
    const commas = s.split(",").length - 1, after = s.length - lastComma - 1;
    // "12,50" or "0,5" is a decimal; "1,234" and "1,200,000" are thousands, unless the file uses decimal commas.
    s = decimalComma || (commas === 1 && after !== 3) ? (commas === 1 ? s.replace(",", ".") : NaN) : s.replace(/,/g, "");
  }
  s = String(s);
  if (!/^\d*\.?\d+$/.test(s) && !/^\d+\.$/.test(s)) return NaN;
  const n = Number(s);
  return neg ? -n : n;
}

const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const iso = (y, m, d) => {
  if (!(y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return undefined;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return undefined;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};
/**
 * A day as YYYY-MM-DD. Blank is null. Not a date is undefined. Reads 2026-12-09, 12/9/2026 (month first, or day first
 * when dayFirst or when the first number is over 12), 28.12.2026, 28-Dec-2026, Dec 9, 2026, December 28th, 2026,
 * Mon, Dec 28, 2026, 9 Dec 2026, and Excel day numbers.
 */
export function parseDay(v, dayFirst = false) {
  let s = String(v ?? "").trim();
  if (s === "") return null;
  let m;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/))) return iso(+m[1], +m[2], +m[3]);
  if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/))) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3], a = +m[1], b = +m[2];
    // Dots are day first in every country that uses them ("28.12.2026").
    const df = a > 12 || (dayFirst && b <= 12) || (s.includes(".") && b <= 12);
    return df ? iso(y, b, a) : iso(y, a, b);
  }
  if ((m = s.match(/^(\d{1,2})[- ]([A-Za-z]{3,9})\.?[- ](\d{2}|\d{4})$/))) { const k = MON.indexOf(m[2].slice(0, 3).toLowerCase()); return k < 0 ? undefined : iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], k + 1, +m[1]); }
  // "Mon, Dec 28, 2026", "December 28th, 2026"
  s = s.replace(/^(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*\.?,?\s+/i, "").replace(/(\d)(?:st|nd|rd|th)\b/i, "$1");
  if ((m = s.match(/^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$/))) { const k = MON.indexOf(m[1].slice(0, 3).toLowerCase()); return k < 0 ? undefined : iso(+m[3], k + 1, +m[2]); }
  if ((m = s.match(/^(\d{1,2}) ([A-Za-z]{3,9})\.?,? (\d{4})$/))) { const k = MON.indexOf(m[2].slice(0, 3).toLowerCase()); return k < 0 ? undefined : iso(+m[3], k + 1, +m[1]); }
  if (/^\d{5}(\.\d+)?$/.test(s)) { const n = Math.floor(Number(s)); if (n > 32874 && n < 73415) return new Date(Date.UTC(1899, 11, 30) + n * 864e5).toISOString().slice(0, 10); }
  return undefined;
}

// ---------- what each type takes ----------
// hidden fields only show when the file has them, and stay out of the template.
const f = (key, label, kind = "text", req = false, aliases = [], hidden = false) => ({ key, label, kind, req, aliases, hidden });
export const SPECS = {
  products: { label: "Products", one: "product", fields: [
    f("name", "Product name", "text", true, ["product", "name", "title", "product title", "item", "item name", "product name"]),
    f("variant", "Variant", "text", false, ["variant title", "option", "option1 value", "option 1 value", "color", "colour", "size", "style"]),
    f("sku", "SKU", "text", false, ["sku code", "item code", "item number", "part number", "variant sku"]),
    f("price", "Price", "money", false, ["retail price", "selling price", "msrp", "retail", "variant price", "wholesale price"]),
    f("on_hand", "On hand", "int", false, ["stock", "in stock", "quantity", "qty", "inventory", "units on hand", "on hand count", "variant inventory qty", "on hand inventory", "available"]),
    f("monthly_sales", "Sells a month", "num", false, ["monthly sales", "sales per month", "units per month", "sold per month"]),
    f("moq", "MOQ", "int", false, ["minimum order", "minimum order quantity", "min order"]),
    f("case_pack", "Case pack", "int", false, ["units per carton", "carton quantity", "carton qty", "pack size", "case size", "case quantity", "pcs per carton"]),
    // Shopify product exports: options 2 and 3 join the variant ("Sage / Large"), and a blank Title carries down by Handle.
    f("variant2", "Option 2", "text", false, ["option2 value", "option 2 value"], true),
    f("variant3", "Option 3", "text", false, ["option3 value", "option 3 value"], true),
    f("handle", "Handle", "text", false, ["url handle"], true),
  ], sample: [["Rope leash", "Sage", "LEASH-SAGE", "24.00", "120", "90", "200", "20"], ["Cloud plush bed", "Oat", "BED-OAT", "89.00", "42", "30", "100", "6"]] },
  partners: { label: "Partners", one: "partner", fields: [
    f("name", "Name", "text", true, ["partner", "supplier", "company", "company name", "factory", "vendor", "supplier name"]),
    f("kind", "Kind", "text", false, ["type", "role", "category"]),
    f("city", "City"),
    f("country", "Country", "text", false, ["country code"]),
    f("makes", "What they make", "text", false, ["makes", "products", "what they make or do", "speciality", "specialty", "services"]),
    f("contact", "Contact", "text", false, ["email", "contact name", "wechat", "phone", "contact email"]),
    f("notes", "Notes", "text", false, ["note", "comments"]),
  ], sample: [["Harbor Rope Works", "Factory", "Yiwu", "CN", "Rope leashes and collars", "Lena, lena@example.com", "Net 30 after the second order"], ["Pacific Line Forwarding", "Freight forwarder", "Shenzhen", "CN", "Sea and air freight", "ops@example.com", ""]] },
  orders: { label: "Supplier orders", one: "order", fields: [
    f("order_ref", "Order ref", "text", true, ["po", "po number", "order number", "order", "reference", "ref", "po ref", "order reference", "purchase order", "pi number", "pi", "proforma invoice", "proforma invoice number", "invoice number", "contract number"]),
    f("supplier", "Supplier", "text", true, ["factory", "vendor", "seller", "supplier name"]),
    f("ordered_on", "Ordered on", "day", false, ["order date", "date", "ordered", "po date"]),
    f("currency", "Currency"),
    f("fx", "FX rate", "num", false, ["fx", "fx to usd", "exchange rate", "rate to usd"]),
    f("line_kind", "Line type", "text", false, ["type", "kind", "line kind", "cost type"]),
    f("sku", "SKU", "text", false, ["item code", "item number", "sku code", "model number", "style number", "art number"]),
    f("product", "Product", "text", false, ["product name", "item", "item name", "title", "product description"]),
    f("description", "Description", "text", false, ["line description", "details", "memo"]),
    f("qty", "Quantity", "num", false, ["qty", "units", "quantity ordered", "pcs", "order qty", "total qty"]),
    f("unit_cost", "Unit cost", "money", false, ["unit price", "cost", "price", "cost per unit", "price per unit", "fob", "fob price", "unit cost price"]),
    f("amount", "Line total", "money", false, ["amount", "total", "line amount", "extended", "subtotal", "total amount", "total price"]),
  ], sample: [["PO-1001", "Harbor Rope Works", "2026-12-09", "USD", "1", "Product", "LEASH-SAGE", "Rope leash", "", "240", "6.00", "1440.00"], ["PO-1001", "Harbor Rope Works", "2026-12-09", "USD", "1", "Freight", "", "", "Sea freight", "", "", "300.00"]] },
  payments: { label: "Payments", one: "payment", fields: [
    f("order_ref", "Order ref", "text", true, ["po", "po number", "order number", "order", "reference", "ref", "order reference"]),
    f("kind", "Kind", "text", true, ["type", "payment type", "payment"]),
    f("amount", "Amount", "money", true, ["total", "payment amount", "value"]),
    f("due_on", "Due on", "day", false, ["due", "due date"]),
    f("paid_on", "Paid on", "day", false, ["paid", "paid date", "date paid", "payment date"]),
    f("notes", "Notes", "text", false, ["note", "memo", "comments"]),
  ], sample: [["PO-1001", "Deposit", "432.00", "2026-12-09", "2026-12-09", "30% up front"], ["PO-1001", "Balance", "1008.00", "2027-01-13", "", ""]] },
  quotes: { label: "Factory quotes", one: "quote", fields: [
    f("item", "Product", "text", true, ["product name", "item", "item name", "name", "title"]),
    f("factory", "Factory", "text", false, ["supplier", "partner", "vendor", "company"]),
    f("unit_price", "Unit price", "money", false, ["price", "price per unit", "unit cost", "cost", "quote", "fob", "fob price"]),
    f("currency", "Currency"),
    f("moq", "MOQ", "int", false, ["minimum order", "minimum order quantity", "min order"]),
    f("lead_days", "Days to make", "int", false, ["lead time", "lead days", "lead time days", "production days"]),
    f("sample_cost", "Sample cost", "money", false, ["sample", "sample price", "sample fee"]),
    f("terms", "Payment terms", "text", false, ["terms"]),
    f("quoted_on", "Quoted on", "day", false, ["quote date", "date", "quoted"]),
    f("status", "Status"),
    f("notes", "Notes", "text", false, ["note", "comments"]),
  ], sample: [["Rope leash", "Harbor Rope Works", "5.80", "USD", "200", "30", "25.00", "30% deposit, 70% before shipping", "2026-12-09", "Open", ""], ["Rope leash", "Yiwu Brightpet Co.", "6.10", "USD", "100", "25", "0", "50% deposit, 50% before shipping", "2026-12-08", "Open", "Softer rope"]] },
};
export const TYPES = Object.keys(SPECS);

// Column names compare without bracketed units ("Unit Price (USD)", "Qty (pcs)"), and "No." or "#" reads as "number".
const norm = (s) => String(s ?? "").toLowerCase().replace(/\s*[(\[][^)\]]*[)\]]\s*/g, " ").replace(/\bno\.(?=\s|$)/g, "number").replace(/#/g, " number ")
  .replace(/[^a-z0-9]+/g, " ").trim();
const key = (s) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/** Template file text for a type: the header row and two example rows. */
export function template(type) {
  const q = (c) => /[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c;
  const s = SPECS[type];
  const shown = s.fields.filter((x) => !x.hidden);
  return [shown.map((x) => x.label), ...s.sample].map((r) => r.map(q).join(",")).join("\n") + "\n";
}

/** Matches the file's column names to the type's fields: { fieldKey: columnIndex }. Exact names win over other names. */
export function autoMap(type, headers) {
  const hs = headers.map(norm), map = {}, used = new Set();
  const take = (field, test) => {
    if (map[field.key] != null) return;
    const i = hs.findIndex((h, j) => !used.has(j) && h !== "" && test(h));
    if (i >= 0) { map[field.key] = i; used.add(i); }
  };
  const fields = SPECS[type].fields;
  for (const x of fields) take(x, (h) => h === norm(x.label) || h === norm(x.key));
  for (const x of fields) take(x, (h) => x.aliases.some((a) => h === norm(a)));
  return map;
}

/** True when the first row reads like column names for this type (at least one required field matches). */
export function hasHeader(type, rows) {
  if (!rows.length) return false;
  const m = autoMap(type, rows[0]);
  return SPECS[type].fields.some((x) => x.req && m[x.key] != null);
}

// ---------- words to stored values ----------
const pick = (table, v, fallback) => {
  const k = norm(v);
  if (k === "") return fallback;
  for (const [val, words] of table) if (words.includes(k)) return val;
  return undefined;
};
const PARTNER_KIND = [["factory", ["factory", "manufacturer", "maker", "supplier"]], ["trading_company", ["trading company", "trading", "trader", "wholesaler"]],
  ["agent", ["agent", "sourcing agent", "buying agent"]], ["forwarder", ["forwarder", "freight forwarder", "freight", "shipper", "logistics"]],
  ["broker", ["broker", "customs broker", "customs"]], ["3pl", ["3pl", "3pl or warehouse", "warehouse", "fulfillment", "fulfilment", "fulfillment center"]], ["other", ["other"]]];
const LINE_KIND = [["product", ["product", "products", "goods", "item", "unit", "units"]], ["freight", ["freight", "shipping", "sea freight", "air freight", "delivery"]],
  ["duty", ["duty", "duties", "tariff", "tariffs", "customs duty"]], ["fees", ["fees", "fee", "broker fee", "port fee", "handling"]],
  ["sample", ["sample", "samples"]], ["packaging", ["packaging", "packing", "boxes", "labels"]], ["other", ["other", "misc"]]];
const PAY_KIND = [["deposit", ["deposit", "down payment", "advance"]], ["balance", ["balance", "final payment", "final", "remainder"]],
  ["freight", ["freight", "shipping"]], ["duty", ["duty", "duties", "tariff"]], ["fees", ["fees", "fee"]], ["sample", ["sample", "samples"]], ["other", ["other"]]];
const QUOTE_STATUS = [["open", ["open", "new", "pending"]], ["picked", ["picked", "chosen", "accepted", "won", "selected"]], ["passed", ["passed", "rejected", "declined", "lost", "no"]]];

const prodLabel = (p) => p.product_title + (p.variant_title && p.variant_title !== "Default Title" ? " · " + p.variant_title : "");
const isManual = (p) => String(p.shopify_variant_id ?? "").startsWith("manual:");
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;

/**
 * Checks every row and says what importing would do. Nothing is saved here.
 *   rows: data rows only (no header). map: { fieldKey: columnIndex }.
 *   have: { prods, partners, purch, payments, squotes } as loaded for the brand. today: YYYY-MM-DD.
 * Returns { items, counts: { new, update, skip }, error }.
 *   item: { rows: [row numbers, 1 = first data row], action: "new" | "update" | "skip", title, why, notes: [], data }
 */
export function plan(type, rows, map, have, today, opts = {}) {
  const spec = SPECS[type];
  const decimalComma = opts.decimalComma ?? rows.sep === ";";
  const out = { items: [], counts: { new: 0, update: 0, skip: 0 }, error: "" };
  const missing = spec.fields.filter((x) => x.req && map[x.key] == null).map((x) => x.label);
  if (missing.length) { out.error = `Match a column to ${missing.join(" and ")} first.`; return out; }
  if (rows.length > MAX_ROWS) { out.error = `That's ${rows.length} rows. Import up to ${MAX_ROWS} at a time.`; return out; }

  const push = (it) => { out.items.push(it); out.counts[it.action]++; };
  // Date columns pick one order: any date that can only be day first ("28/12/2026") makes the whole column day first.
  const dayFirst = {};
  for (const x of spec.fields) if (x.kind === "day" && map[x.key] != null) {
    dayFirst[x.key] = opts.dayFirst ?? rows.some((r) => { const m = String(r[map[x.key]] ?? "").trim().match(/^(\d{1,2})[/-](\d{1,2})[/-]\d{2,4}$/); return !!m && +m[1] > 12 && +m[2] <= 12; });
  }
  const rowNo = (r, i) => r.line ?? i + 1;
  const skip = (n, title, why) => push({ rows: [n], action: "skip", title: title || `Row ${n}`, why, notes: [], data: null });
  // Reads one row into { values, bad } by each field's kind.
  const read = (r) => {
    const v = {}; let bad = "";
    for (const x of spec.fields) {
      const raw = map[x.key] == null ? "" : String(r[map[x.key]] ?? "").trim();
      if (x.kind === "text") { v[x.key] = raw; continue; }
      if (x.kind === "day") { const d = parseDay(raw, dayFirst[x.key]); if (d === undefined) bad ||= `"${raw}" in ${x.label} isn't a date we can read.`; v[x.key] = d ?? null; continue; }
      const n = parseNum(raw, decimalComma);
      if (Number.isNaN(n)) { bad ||= `"${raw}" in ${x.label} isn't a number we can read.`; v[x.key] = null; continue; }
      if (n != null && n < 0) { bad ||= `"${raw}" in ${x.label} can't be below zero.`; v[x.key] = null; continue; }
      if (n != null && x.kind === "int" && !Number.isInteger(n)) { bad ||= `"${raw}" in ${x.label} has to be a whole number.`; v[x.key] = null; continue; }
      v[x.key] = n;
    }
    return { v, bad };
  };
  const prods = have.prods ?? [], partners = have.partners ?? [], purch = (have.purch ?? []).filter((b) => b.status !== "canceled");
  const findProd = (sku, name) => (sku && prods.find((p) => key(p.sku) === key(sku))) || (name && prods.find((p) => key(prodLabel(p)) === key(name) || (key(p.product_title) === key(name) && !key(p.variant_title)))) || null;
  const findPartner = (name) => partners.find((p) => key(p.name) === key(name)) ?? null;
  const findOrder = (ref) => purch.find((b) => key(b.order_ref) === key(ref)) ?? null;
  const seen = new Map();
  const dup = (k, n, title, what) => { if (seen.has(k)) { skip(n, title, `Same ${what} as row ${seen.get(k)}.`); return true; } seen.set(k, n); return false; };

  if (type === "products") {
    let last = { handle: "", name: "" };
    rows.forEach((r, i) => {
      const n = rowNo(r, i), { v, bad } = read(r);
      // Shopify leaves Title blank on a product's later variant rows; the Handle says which product they belong to.
      if (!v.name && v.handle && key(v.handle) === key(last.handle)) v.name = last.name;
      if (v.name) last = { handle: v.handle, name: v.name };
      v.variant = [v.variant, v.variant2, v.variant3].filter(Boolean).join(" / ");
      const title = v.name + (v.variant ? " · " + v.variant : "");
      // Shopify's extra image rows have a Handle and nothing else.
      if (v.handle && !v.variant && !v.sku && v.price == null && v.on_hand == null && map.handle != null && !String(r[map.name] ?? "").trim()) return skip(n, v.name || v.handle, "An extra image row from Shopify, with no product details.");
      if (!v.name) return skip(n, "", "No product name.");
      if (bad) return skip(n, title, bad);
      if (dup(v.sku ? "s:" + key(v.sku) : "n:" + key(v.name) + "|" + key(v.variant), n, title, v.sku ? "SKU" : "product")) return;
      const cur = (v.sku && prods.find((p) => key(p.sku) === key(v.sku))) || prods.find((p) => key(p.product_title) === key(v.name) && key(p.variant_title === "Default Title" ? "" : p.variant_title) === key(v.variant)) || null;
      const fromStore = !!cur && !isManual(cur);
      const notes = [];
      const rule = {};
      if (v.moq != null) rule.moq = v.moq;
      if (v.case_pack != null) { if (v.case_pack > 0) rule.case_pack = v.case_pack; else notes.push("Case pack of 0 left out."); }
      if (fromStore) {
        notes.push("Comes from your store, so its name, SKU, price, and stock stay as they are there.");
      } else {
        if (v.on_hand != null) { rule.on_hand_count = v.on_hand; rule.on_hand_at = today; }
        if (v.monthly_sales != null) rule.monthly_sales = v.monthly_sales;
      }
      if (fromStore && !Object.keys(rule).length) return skip(n, title, "Comes from your store, and there's no MOQ or case pack to add.");
      push({ rows: [n], action: cur ? "update" : "new", title, why: "", notes,
        data: { id: cur?.id ?? null, fromStore, product_title: v.name, variant_title: v.variant || (cur?.variant_title ?? ""), sku: v.sku || (cur?.sku ?? ""),
          price: v.price ?? (cur?.price ?? null), rule: Object.keys(rule).length ? rule : null } });
    });
  }

  if (type === "partners") {
    rows.forEach((r, i) => {
      const n = rowNo(r, i), { v } = read(r);
      if (!v.name) return skip(n, "", "No name.");
      if (dup(key(v.name), n, v.name, "name")) return;
      const cur = findPartner(v.name), notes = [];
      let kind = pick(PARTNER_KIND, v.kind, null);
      if (kind === undefined) { notes.push(`"${v.kind}" isn't a kind we know, so it's ${cur ? "left as it was" : "set to Other"}.`); kind = cur ? null : "other"; }
      const row = { name: cur?.name ?? v.name };
      if (kind) row.kind = kind; else if (!cur) row.kind = "factory";
      for (const k of ["city", "country", "makes", "contact", "notes"]) if (v[k]) row[k] = k === "country" && v[k].length === 2 ? v[k].toUpperCase() : v[k];
      if (!cur && !row.country) row.country = "CN";
      push({ rows: [n], action: cur ? "update" : "new", title: v.name, why: "", notes, data: { id: cur?.id ?? null, row } });
    });
  }

  if (type === "orders") {
    const groups = new Map();
    rows.forEach((r, i) => {
      const n = rowNo(r, i), { v, bad } = read(r);
      if (!v.order_ref) return skip(n, "", "No order ref.");
      const k = key(v.order_ref);
      if (!groups.has(k)) groups.set(k, { ref: v.order_ref, rows: [], supplier: "", ordered_on: null, currency: "", fx: null, lines: [], notes: [], bad: "" });
      const g = groups.get(k);
      g.rows.push(n);
      if (bad) { g.bad ||= `Row ${n}: ${bad}`; return; }
      g.supplier ||= v.supplier; g.ordered_on ??= v.ordered_on; g.currency ||= v.currency; g.fx ??= v.fx;
      let kind = pick(LINE_KIND, v.line_kind, v.sku || v.product || v.qty ? "product" : "other");
      if (kind === undefined) { g.notes.push(`Row ${n}: "${v.line_kind}" isn't a line type we know, so it's Other.`); kind = "other"; }
      const qty = v.qty ?? 0, amount = v.amount ?? (v.unit_cost != null ? Math.round(qty * v.unit_cost * 100) / 100 : 0);
      if (!(qty > 0) && !(amount > 0)) { g.notes.push(`Row ${n} has no quantity or amount, so it's left out.`); return; }
      if (kind === "product") {
        const p = findProd(v.sku, v.product);
        if (!p) g.notes.push(`Row ${n}: no product matches ${v.sku || v.product || "this line"} yet, so the line keeps its description only.`);
        g.lines.push({ kind, product_id: p?.id ?? null, description: p ? prodLabel(p) : (v.product || v.description || v.sku), qty, amount });
      } else {
        g.lines.push({ kind, product_id: null, description: v.description || v.product || "", qty, amount });
      }
    });
    for (const g of groups.values()) {
      const cur = findOrder(g.ref), title = `${g.ref}${g.supplier || cur?.supplier ? " · " + (g.supplier || cur.supplier) : ""}`;
      const it = (action, why) => push({ rows: g.rows, action, title, why, notes: action === "skip" ? [] : g.notes, data: action === "skip" ? null : {
        id: cur?.id ?? null, lines: g.lines,
        row: { supplier: g.supplier || cur.supplier, order_ref: cur?.order_ref ?? g.ref, ordered_on: g.ordered_on ?? (cur ? cur.ordered_on ?? null : today),
          currency: (g.currency || cur?.currency || "USD").toUpperCase(), fx_to_usd: g.fx || Number(cur?.fx_to_usd) || 1 } } });
      if (g.bad) it("skip", g.bad);
      else if (!g.supplier && !cur) it("skip", "No supplier.");
      else if (!g.lines.length) it("skip", "No lines with a quantity or an amount.");
      else it(cur ? "update" : "new", "");
    }
  }

  if (type === "payments") {
    const pays = have.payments ?? [];
    rows.forEach((r, i) => {
      const n = rowNo(r, i), { v, bad } = read(r);
      const title = `${v.order_ref || "Row " + n}${v.kind ? " · " + v.kind : ""}`;
      if (!v.order_ref) return skip(n, "", "No order ref.");
      if (bad) return skip(n, title, bad);
      const b = findOrder(v.order_ref);
      if (!b) return skip(n, title, "No order has that ref yet. Import or add the order first.");
      const kind = pick(PAY_KIND, v.kind, undefined);
      if (!kind) return skip(n, title, v.kind ? `"${v.kind}" isn't a payment kind we know.` : "No kind.");
      if (!(v.amount > 0)) return skip(n, title, "No amount.");
      if (dup([b.id, kind, v.amount.toFixed(2), v.due_on ?? ""].join("|"), n, title, "payment")) return;
      const cur = pays.find((p) => p.purchase_id === b.id && p.kind === kind && near(p.amount, v.amount) && (p.due_on ?? null) === (v.due_on ?? null)) ?? null;
      const row = { kind, amount: v.amount, due_on: v.due_on ?? null };
      if (v.paid_on) row.paid_on = v.paid_on;
      if (v.notes) row.notes = v.notes;
      if (cur && !v.paid_on && !v.notes) return skip(n, title, "Already there, with nothing new to add.");
      push({ rows: [n], action: cur ? "update" : "new", title: `${b.order_ref} · ${kind} · ${v.amount.toFixed(2)}`, why: "", notes: [], data: { id: cur?.id ?? null, purchase_id: b.id, row } });
    });
  }

  if (type === "quotes") {
    const quotes = have.squotes ?? [];
    rows.forEach((r, i) => {
      const n = rowNo(r, i), { v, bad } = read(r);
      const title = v.item + (v.factory ? " · " + v.factory : "");
      if (!v.item) return skip(n, "", "No product name.");
      if (bad) return skip(n, title, bad);
      if (v.lead_days != null && v.lead_days > 730) return skip(n, title, "Days to make is over 730.");
      const notes = [], p = v.factory ? findPartner(v.factory) : null, day = v.quoted_on ?? today;
      if (v.factory && !p) notes.push(`${v.factory} isn't in your partners yet, so the quote has no factory. Import partners first to link it.`);
      let status = pick(QUOTE_STATUS, v.status, null);
      if (status === undefined) { notes.push(`"${v.status}" isn't a status we know, so it's Open.`); status = "open"; }
      if (dup([key(v.item), p?.id ?? key(v.factory), day].join("|"), n, title, "quote")) return;
      const cur = quotes.find((q) => key(q.item) === key(v.item) && (q.partner_id ?? null) === (p?.id ?? null) && q.quoted_on === day) ?? null;
      const row = { item: cur?.item ?? v.item, partner_id: p?.id ?? null, quoted_on: day };
      if (v.unit_price != null) row.unit_price = v.unit_price;
      if (v.currency) row.currency = v.currency.toUpperCase();
      if (v.moq != null) row.moq = v.moq;
      if (v.lead_days != null) row.lead_days = v.lead_days;
      if (v.sample_cost != null) row.sample_cost = v.sample_cost;
      if (v.terms) row.terms = v.terms;
      if (v.notes) row.notes = v.notes;
      if (status) row.status = status;
      push({ rows: [n], action: cur ? "update" : "new", title, why: "", notes, data: { id: cur?.id ?? null, row } });
    });
  }

  out.items.sort((a, b) => a.rows[0] - b.rows[0]);
  return out;
}

/** "12 new, 3 to update, 2 skipped" */
export function summary(counts, one) {
  const parts = [];
  if (counts.new) parts.push(`${counts.new} new`);
  if (counts.update) parts.push(`${counts.update} to update`);
  if (counts.skip) parts.push(`${counts.skip} skipped`);
  return parts.length ? parts.join(", ") : `No ${one}s found`;
}
