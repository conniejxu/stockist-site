// The Supplyist: sales channels, the parts with no page in them (so they can be tested with node).
// A brand sells in many places. Shopify stores sync on their own, and a brand can connect more than one.
// Etsy, Amazon, Faire, TikTok Shop, wholesale, and the rest come in from the sales report each one lets you download.

export const KINDS = [["etsy", "Etsy"], ["amazon", "Amazon"], ["faire", "Faire"], ["tiktok", "TikTok Shop"], ["wholesale", "Wholesale"], ["other", "Other"]];
export const kindName = (k) => k === "shopify" ? "Shopify" : (KINDS.find(([x]) => x === k)?.[1] ?? "Other");

// Where each channel keeps the report to upload.
export function whereToFind(kind) {
  if (kind === "etsy") return "Where to find it: Shop Manager, then Settings, Options, Download Data, and Orders. Pick the Order Items CSV.";
  if (kind === "amazon") return "Where to find it: Seller Central, then Reports, Fulfillment, and All Orders. Or Business Reports, then Detail Page Sales and Traffic by Child Item, and download the CSV. For FBA stock: Inventory, Inventory Reports, and Manage FBA Inventory.";
  if (kind === "faire") return "Where to find it: Brand Portal, then Orders, and Export.";
  if (kind === "shopify") return "Where to find it: Shopify admin, then Orders, and Export. A connected store doesn't need this.";
  return "Any orders export works, as long as it has a SKU or product name, a quantity, and a date.";
}

// "just now", "5 min ago", "2 hr ago", "yesterday", "3 days ago"
export function ago(then, now = Date.now()) {
  const s = Math.max(0, (now - then) / 1000);
  if (s < 90) return "just now";
  if (s < 3600) return Math.round(s / 60) + " min ago";
  if (s < 86400) return Math.round(s / 3600) + " hr ago";
  const d = Math.round(s / 86400);
  return d <= 1 ? "yesterday" : d + " days ago";
}

const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

// The line under a channel's name: "Synced 5 min ago · 30 products" or "Report from Nov 12 to Dec 9 · 12 products".
export function summary(c, fmtDay, now = Date.now()) {
  const st = c.stats ?? {}, n = st.products ?? st.variants, count = n == null ? "" : " · " + plural(Number(n), "product");
  const at = Date.parse(c.last_ok_at ?? st.at ?? "");
  if (c.kind === "shopify") {
    if (c.status !== "connected") return "Not connected. Connect it again to keep it in sync.";
    return Number.isFinite(at) ? `Synced ${ago(at, now)}${count}` : "Connected. The first sync is on its way.";
  }
  if (st.from && st.to) return `Report from ${fmtDay(String(st.from).slice(0, 10))} to ${fmtDay(String(st.to).slice(0, 10))}${count}`;
  if (Number.isFinite(at)) return `Report added ${ago(at, now)}${count}`;
  return "No report yet";
}

// The second line of a row: the kind first, unless the name already says it.
export const rowLine = (c, fmtDay, now) => (String(c.name ?? "").toLowerCase() === kindName(c.kind).toLowerCase() ? "" : kindName(c.kind) + " · ") + summary(c, fmtDay, now);

// What the server read from a report, in a sentence: "2 products in 4 rows, from Nov 12 to Dec 8."
export function previewLine(p, fmtDay) {
  const base = `${plural(Number(p.products) || 0, "product")} in ${plural(Number(p.rows) || 0, "row")}`;
  if (p.from && p.to) return `${base}, from ${fmtDay(p.from)} to ${fmtDay(p.to)}.`;
  if (p.days && !p.needs_days) return `${base}, covering ${p.days} days.`;
  return base + ".";
}
export const kindLine = (k) => k === "stock" ? "This is a stock report. It sets how many this channel has on hand."
  : k === "sales_and_stock" ? "This report has sales and stock counts." : "This is a sales report. It sets how fast each product sells on this channel.";

// What a saved report did: "Saved. 12 products and 340 units, from Nov 12 to Dec 9. 2 are new to your products."
export function savedLine(r, fmtDay) {
  let s = "Saved. " + plural(Number(r.products) || 0, "product");
  if (Number(r.units) > 0) s += " and " + plural(Math.round(Number(r.units)), "unit");
  if (r.from && r.to) s += `, from ${fmtDay(r.from)} to ${fmtDay(r.to)}`; else if (r.days) s += `, over ${r.days} days`;
  s += ".";
  if (Number(r.new) > 0) s += Number(r.new) === 1 ? " 1 is new to your products." : ` ${r.new} are new to your products.`;
  return s;
}

// What a sync did: the server's own note, or "Synced. 30 products and 2 orders from the last 14 days."
export function syncLine(r) {
  if (r.note) return String(r.note);
  const s = r.stats ?? {};
  if (s.variants == null) return "Synced.";
  return "Synced. " + plural(Number(s.variants), "product") + (s.orders != null && s.days != null ? ` and ${plural(Number(s.orders), "order")} from the last ${s.days} days` : "") + ".";
}

// Rows from a spreadsheet back to CSV text, for a report that came as an Excel file.
export const toCsv = (rows) => rows.map((r) => r.map((c) => { const v = String(c ?? ""); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(",")).join("\n");

// How a Shopify sign-in came back to the web app: ?shopify=connected&shop=…, ?shopify=error&msg=…, or ?shopify_claim=CODE&shop=…
export function shopifyReturn(search) {
  const q = new URLSearchParams(search), shop = q.get("shop") ?? "";
  if (q.get("shopify_claim")) return { kind: "claim", code: q.get("shopify_claim"), shop };
  if (q.get("shopify") === "connected") return { kind: "connected", shop };
  if (q.get("shopify") === "error") return { kind: "error", msg: q.get("msg") || "The store didn't connect. Try again in a moment." };
  return null;
}
// The same address with the Shopify return taken off, so a reload doesn't repeat it.
export function stripReturn(search) {
  const q = new URLSearchParams(search);
  for (const k of ["shopify", "shop", "msg", "shopify_claim"]) q.delete(k);
  const s = q.toString();
  return s ? "?" + s : "";
}
