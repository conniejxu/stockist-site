// Stock journey math: landed cost spread, duty estimate, shipper compare, reorder timing, and the 3PL check.
// Pure functions, no I/O. Pasted into the dashboard and tested with node (test/journey-lib.test.mjs).

export const STAGES = [
  ["production", "In production"], ["ready", "Ready to ship"], ["in_transit", "In transit"],
  ["at_port", "At the port"], ["at_warehouse", "At the warehouse"], ["selling", "Selling"], ["sold_out", "Sold out"],
];
export const MODES = { express: "Express courier", air: "Air freight", sea_lcl: "Sea, shared container (LCL)", sea_fcl: "Sea, full container (FCL)" };

// US entry fees, fiscal 2027 (from Oct 1, 2026). Source: Federal Register 2026-15530.
export const MPF = { rate: 0.003464, min: 34.58, max: 670.86, formalOver: 2500, informal: 0 };
export const HMF = 0.00125; // ocean shipments only
// Section 301 list add-ons by list (on top of the 12.5% base layer that replaced Section 122 on July 24, 2026).
export const S301_LISTS = { none: 0, "1": 0.25, "2": 0.25, "3": 0.25, "4A": 0.075 };

const jn = (x) => Number(x) || 0;
const jr2 = (x) => Math.round(x * 100) / 100;

// Spread a batch's extra costs (freight, duty, fees, samples, packaging) over its product lines.
// how: "value" (by line amount), "units" (by qty), or "volume" (by cbm per line; falls back to value).
// Returns [{ product_id, qty, unit_cost, total }] in USD.
export function spreadLanded(lines, { fx = 1, how = "value" } = {}) {
  const prods = lines.filter((l) => l.kind === "product" && jn(l.qty) > 0);
  const extra = lines.filter((l) => l.kind !== "product").reduce((a, l) => a + jn(l.amount), 0);
  const weightOf = (l) => how === "units" ? jn(l.qty) : how === "volume" && prods.every((p) => jn(p.cbm) > 0) ? jn(l.cbm) : jn(l.amount);
  const wTot = prods.reduce((a, l) => a + weightOf(l), 0);
  return prods.map((l) => {
    const total = (jn(l.amount) + (wTot ? extra * weightOf(l) / wTot : 0)) * jn(fx || 1);
    return { product_id: l.product_id ?? null, description: l.description ?? "", qty: jn(l.qty), total: jr2(total), unit_cost: jr2(total / jn(l.qty)) };
  });
}

// Active duty layers on a day for a product, from owner-kept rows:
// [{ id, label, origin, hts_prefix, rate, starts_on, ends_on }] ; hts_prefix "" matches every code.
export function layersFor(layers, { hts = "", origin = "CN", day }) {
  const code = String(hts).replace(/\D/g, "");
  return layers.filter((l) => (!l.origin || l.origin === origin)
    && (!l.hts_prefix || code.startsWith(String(l.hts_prefix).replace(/\D/g, "")))
    && (!l.starts_on || l.starts_on <= day) && (!l.ends_on || l.ends_on >= day));
}

// Duty estimate for one shipment line set.
// items: [{ value, base_rate, s301_list, hts }] (value = customs value in USD, usually the factory price)
// opts: { mode, day, layers }
export function dutyEstimate(items, { mode = "sea_lcl", day = new Date().toISOString().slice(0, 10), layers = [] } = {}) {
  const rows = [];
  let value = 0, duty = 0;
  for (const it of items) {
    const v = jn(it.value); value += v;
    const parts = [{ label: "Base rate (HTS)", rate: jn(it.base_rate) }];
    for (const l of layersFor(layers, { hts: it.hts, origin: it.origin ?? "CN", day })) parts.push({ label: l.label, rate: jn(l.rate) });
    const s = S301_LISTS[it.s301_list ?? "none"] ?? 0;
    if (s) parts.push({ label: `Section 301 List ${it.s301_list}`, rate: s });
    const rate = parts.reduce((a, p) => a + p.rate, 0);
    duty += v * rate;
    rows.push({ hts: it.hts ?? "", value: v, rate, duty: jr2(v * rate), parts });
  }
  const formal = value > MPF.formalOver;
  const mpf = formal ? Math.min(MPF.max, Math.max(MPF.min, value * MPF.rate)) : MPF.informal;
  const hmf = mode.startsWith("sea") ? value * HMF : 0;
  return { rows, value: jr2(value), duty: jr2(duty), mpf: jr2(mpf), hmf: jr2(hmf), total: jr2(duty + mpf + hmf), formal };
}

// Compare shipping options for a planned order.
// quotes: [{ mode, total, days, cbm, weight_kg, quoted_on }] (past quotes or benchmarks)
// order: { units, value, cbm, weight_kg, unitPrice (sale price), dailySales }
// Scales each quote by volume (sea) or weight (air, express) when sizes are known; cash cost = goods value tied up while in transit at 1% a month.
export function compareShippers(quotes, order) {
  const best = {};
  for (const q of quotes) {
    let cost = jn(q.total);
    if (q.mode.startsWith("sea") && jn(q.cbm) && jn(order.cbm)) cost = q.mode === "sea_fcl" ? cost : cost / jn(q.cbm) * jn(order.cbm);
    else if (!q.mode.startsWith("sea") && jn(q.weight_kg) && jn(order.weight_kg)) cost = cost / jn(q.weight_kg) * jn(order.weight_kg);
    const days = jn(q.days) || ({ express: 7, air: 12, sea_lcl: 40, sea_fcl: 35 })[q.mode] || 30;
    const cash = jn(order.value) * 0.01 * days / 30;
    const missed = order.dailySales && order.daysOfStockLeft != null ? Math.max(0, days - jn(order.daysOfStockLeft)) * jn(order.dailySales) * jn(order.unitMargin) : 0;
    const all = cost + cash + missed;
    const row = { mode: q.mode, freight: jr2(cost), days, cash: jr2(cash), missed: jr2(missed), total: jr2(all), per_unit: order.units ? jr2(all / order.units) : null, from: q.quoted_on ?? null };
    if (!best[q.mode] || row.total < best[q.mode].total) best[q.mode] = row;
  }
  return Object.values(best).sort((a, b) => a.total - b.total);
}

// Weeks of stock left and when to reorder.
// { onHand, inbound, dailySales, leadDays, safetyDays }
export function reorder({ onHand = 0, inbound = 0, dailySales = 0, leadDays = 60, safetyDays = 14 }) {
  const have = jn(onHand) + jn(inbound);
  if (!(dailySales > 0)) return { daysLeft: null, orderInDays: null, status: "no_sales" };
  const daysLeft = have / dailySales;
  const orderInDays = Math.floor(daysLeft - leadDays - safetyDays);
  const status = orderInDays <= 0 ? "order_now" : orderInDays <= 14 ? "order_soon" : "ok";
  return { daysLeft: Math.round(daysLeft), orderInDays, status, suggestUnits: Math.ceil(dailySales * (leadDays + safetyDays + 90) - have) };
}

// Lead time from past batches: median days from ordered_on to received_on.
export function leadTime(purchases, fallback = 60) {
  const d = purchases.filter((p) => p.ordered_on && p.received_on && p.received_on >= p.ordered_on)
    .map((p) => (Date.parse(p.received_on) - Date.parse(p.ordered_on)) / 864e5).sort((a, b) => a - b);
  if (!d.length) return fallback;
  return Math.round(d.length % 2 ? d.at((d.length - 1) / 2) : (d.at(d.length / 2 - 1) + d.at(d.length / 2)) / 2);
}

// 3PL vs packing yourself, per month.
// { orders, unitsPerOrder, hoursPerOrder, hourValue, homeSupplies, plPick, plExtraUnit, plStorage, plMonthlyMin, plReceiving }
export function threePL(i) {
  const orders = jn(i.orders), upo = Math.max(1, jn(i.unitsPerOrder) || 1);
  const self = orders * (jn(i.hoursPerOrder) * jn(i.hourValue) + jn(i.homeSupplies));
  const pl = Math.max(jn(i.plMonthlyMin), orders * (jn(i.plPick) + Math.max(0, upo - 1) * jn(i.plExtraUnit)) + jn(i.plStorage) + jn(i.plReceiving));
  const perOrderSelf = jn(i.hoursPerOrder) * jn(i.hourValue) + jn(i.homeSupplies), perOrderPl = jn(i.plPick) + Math.max(0, upo - 1) * jn(i.plExtraUnit);
  const fixed = jn(i.plStorage) + jn(i.plReceiving);
  let breakEven = null;
  if (perOrderSelf > perOrderPl) breakEven = Math.max(Math.ceil(fixed / (perOrderSelf - perOrderPl)), Math.ceil(jn(i.plMonthlyMin) / perOrderSelf));
  return { self: jr2(self), pl: jr2(pl), saves: jr2(self - pl), breakEven };
}
