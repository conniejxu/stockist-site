// The Supplyist, broader scope (Dec 8, 2026): sourcing, payments, and cash, QC, receiving, bills, wholesale, smarter reorders.
// Installed by app.js with a context of its helpers, so this file has no globals of its own.
import { runOutDay } from "./forecast-lib.js";
import { paymentPlan, cashWeeks, reorderPlan, typedStock, wholesaleTiming, receiveSummary, qcResult, supplierScore, compareQuotes, QC_CHECKLIST, TERMS } from "./scope-lib.js";
import { stockedProducts, pickerProducts, shelfExpired, shelfOn } from "./manage-lib.js";

export function install(C) {
  const { S, $, esc, usd, int, today, addDays, fmtDay, tip, openDrawer, closeDrawer, xBtn, canEdit, isTeam, W, sb, call } = C;
  const TAP = globalThis.TAP ?? "Tap";
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const PAYK = { deposit: "Deposit", balance: "Balance", freight: "Freight", duty: "Duty", fees: "Fees", sample: "Samples", other: "Other" };
  const SAMPLE = { requested: "Asked for", shipped: "On the way", received: "Arrived", approved: "Approved", rejected: "Passed on" };
  const STATE = { quiet: ["down", "Gone quiet"], late: ["warn", "Due for a reorder"], on_track: ["up", "On track"], new: ["", "New shop"] };
  const n = (v) => (v === "" || v == null ? null : Number(v));
  const msg = (id, t) => { if ($(id)) $(id).textContent = t; };
  const demoNo = (id) => { if (S.demo) { msg(id, "In sample mode nothing is saved."); return true; } return false; };
  const partnerOpts = (kinds, sel) => `<option value="">Not set</option>` + S.partners.filter((p) => !kinds || kinds.includes(p.kind)).map((p) => `<option value="${esc(p.id)}" ${p.id === sel ? "selected" : ""}>${esc(p.name)}</option>`).join("");
  const prodOpts = (sel) => `<option value="">Not linked to a product</option>` + pickerProducts(S.prods, sel).map((p) => `<option value="${esc(p.id)}" ${p.id === sel ? "selected" : ""}>${esc(p.product_title + (p.variant_title ? " · " + p.variant_title : ""))}</option>`).join("");
  const refresh = async () => { await C.load(); C.draw(); };
  // One write path for every edit drawer: the database when signed in, the lists in memory in sample mode (gone on reload).
  const TBL = { squotes: "stockist_quotes", samples: "stockist_samples", payments: "stockist_payments", qc: "stockist_qc", receipts: "stockist_receipts", wsale: "stockist_wholesale_orders" };
  let seq = 0;
  async function write(key, row, id) {
    if (S.demo) { S[key] = id ? S[key].map((x) => x.id === id ? { ...x, ...row } : x) : [{ ...row, id: key + "-" + Date.now() + "-" + seq++ }, ...(S[key] ?? [])]; return ""; }
    const r = id ? await sb.from(TBL[key]).update(row).eq("id", id) : await sb.from(TBL[key]).insert({ ...row, workspace_id: S.ws });
    return r.error ? r.error.message : "";
  }
  async function remove(key, id) {
    if (S.demo) { S[key] = S[key].filter((x) => x.id !== id); return ""; }
    const r = await sb.from(TBL[key]).delete().eq("id", id);
    return r.error ? r.error.message : "";
  }
  const sure = (what) => confirm(`Delete this ${what}? This can't be undone.`);
  // A deleted order is kept as canceled. Its payments, checks, and bills stop counting everywhere.
  const gone = () => new Set(S.purch.filter((b) => b.status === "canceled").map((b) => b.id));
  const livePays = () => { const g = gone(); return (S.payments ?? []).filter((p) => !g.has(p.purchase_id)); };

  // ---------- extra tips ----------
  Object.assign(C.TIPS, {
    moq: ["MOQ", "Minimum order quantity: the fewest units a factory will make in one order."],
    case_pack: ["Case pack", "How many units fit in one master carton. Orders round up to full cartons."],
    season: ["Seasonality", "How much faster or slower each month sells than usual. 1 is a normal month, 2 is twice as fast."],
    launch: ["Launch mode", "For a new product with no sales history yet: plan on a pace you set until the date you pick."],
    qc: ["QC", "Quality check: someone counts and inspects units before the balance is paid and the order ships."],
    aql: ["Defect limit", "We suggest a pass when 2.5% or fewer of the checked units have a problem, a common limit for consumer goods."],
    shelf: ["Shelf check", "A private link a shop you sell to opens once a month, with no sign-in, to tell you how many of each product are left on its shelf."],
    deposit: ["Deposit and balance", "Most factories ask for part of the price up front (the deposit) and the rest (the balance) before the goods ship."],
    bills: ["Bills", "Upload a forwarder, broker, 3PL, or factory bill. We read its charges into a draft. You check it, then add it to the order's costs."],
  });

  // ---------- data ----------
  async function load() {
    // Team members can't read quotes, samples, payments, bills, or wholesale orders, so we skip them.
    const ws = S.ws, team = isTeam(), costly = ["stockist_quotes", "stockist_samples", "stockist_payments", "stockist_invoices", "stockist_wholesale_orders"];
    const t = (name, order = "created_at") => team && costly.includes(name) ? Promise.resolve([]) : sb.from(name).select("*").eq("workspace_id", ws).order(order, { ascending: false }).then((r) => r.error ? [] : r.data ?? []);
    const [squotes, samples, payments, qc, bills, rules, shelves, receipts, wsale] = await Promise.all([
      t("stockist_quotes", "quoted_on"), t("stockist_samples", "requested_on"), t("stockist_payments"), t("stockist_qc", "inspected_on"), t("stockist_invoices"),
      t("stockist_reorder_rules", "updated_at"), t("stockist_shelf_checks"), t("stockist_receipts", "received_on"), t("stockist_wholesale_orders", "day"),
    ]);
    Object.assign(S, { squotes, samples, payments, qc, bills, rules, shelves, receipts, wsale });
  }
  const ruleOf = (pid) => (S.rules ?? []).find((r) => r.product_id === pid) ?? {};

  // ---------- needs you (orders tab) ----------
  function needsYou() {
    const t = today(), soon = addDays(t, 7), out = [];
    const due = livePays().filter((p) => !p.paid_on && p.due_on && p.due_on <= soon), g = gone();
    if (due.length && canEdit()) out.push(`${due.length === 1 ? "A payment is" : due.length + " payments are"} due by ${fmtDay(soon)}, ${usd(due.reduce((a, p) => a + Number(p.amount), 0))} in all. <button class="link" data-go="cash">See cash</button>`);
    const ord = stockRows().filter((x) => x.r.status === "order_now");
    if (ord.length) out.push(`Time to reorder ${ord.length === 1 ? esc(ord[0].p.product_title) : ord.length + " products"}. <button class="link" data-go="stock">See reorders</button>`);
    const quiet = wholesaleTiming(S.wsale ?? [], t).filter((x) => x.state === "quiet" || x.state === "late");
    if (quiet.length) out.push(`${quiet.length === 1 ? esc(quiet[0].shop) + " is" : quiet.length + " shops are"} past their usual reorder time. <button class="link" data-go="wholesale">See sales</button>`);
    const qcDue = C.live().filter((b) => C.jOf(b.id).stage === "ready" && !(S.qc ?? []).some((q) => q.purchase_id === b.id));
    if (qcDue.length) out.push(`${qcDue.length === 1 ? esc(qcDue[0].supplier) + "'s order is" : qcDue.length + " orders are"} ready with no quality check${tip("qc")} yet. <button class="link" data-go="qc">See checks</button>`);
    const drafts = (S.bills ?? []).filter((b) => b.status === "draft" && b.lines?.length && !g.has(b.purchase_id));
    if (drafts.length && canEdit()) out.push(`${drafts.length === 1 ? "A bill is" : drafts.length + " bills are"} read and waiting for your check. <button class="link" data-bills="1">Check bills</button>`);
    return out.length ? `<div class="card"><b>Needs you</b>${out.map((x) => `<div class="item">${x}</div>`).join("")}</div>` : "";
  }
  function wireNeeds() {
    $("view").querySelectorAll("[data-go]").forEach((el) => el.onclick = (e) => { if (!e.target.closest("[data-tip]")) C.go(el.dataset.go); });
    $("view").querySelectorAll("[data-bills]").forEach((el) => el.onclick = () => openBills());
  }

  // ---------- smarter reorders ----------
  // Stock and pace are typed in for products added by hand (and wherever a product has no store behind it).
  // Every brand but the home one also reads them from the reorder rule, where the server adds up its sales channels.
  const isManual = (p) => String(p.shopify_variant_id ?? "").startsWith("manual:");
  const usesTyped = (p) => isManual(p) || (!p.shopify_variant_id && !W()?.is_home) || (!S.demo && !W()?.is_home);
  // A store or report product in a brand with sales channels: its count and pace come from the channels, not from typing.
  const fromChannels = (p) => !S.demo && !W()?.is_home && (W()?.channels ?? []).length > 0 && !isManual(p);
  const ARRIVED = ["at_warehouse", "selling", "sold_out"];
  const localDay = (iso) => new Intl.DateTimeFormat("en-CA").format(new Date(iso));
  // Units that arrived after the count: receiving counts (counted less damaged), or the ordered units when an order was marked arrived without a count.
  function arrivalsOf(pid, rule) {
    const at = Date.parse(rule.on_hand_at ?? ""); if (!Number.isFinite(at)) return [];
    const countDay = localDay(at), out = [];
    for (const b of C.live()) {
      const rcs = (S.receipts ?? []).filter((r) => r.purchase_id === b.id);
      if (rcs.length) {
        for (const r of rcs) if (Date.parse(r.created_at ?? "") > at) {
          const u = (r.lines ?? []).filter((l) => l.product_id === pid).reduce((a, l) => a + Math.max(0, (Number(l.counted) || 0) - (Number(l.damaged) || 0)), 0);
          if (u > 0) out.push({ day: r.received_on, units: u });
        }
        continue;
      }
      const j = C.jOf(b.id); if (!ARRIVED.includes(j.stage)) continue;
      const u = C.linesOf(b.id).filter((l) => l.kind === "product" && l.product_id === pid).reduce((a, l) => a + Number(l.qty || 0), 0);
      if (!(u > 0)) continue;
      const moved = Date.parse((S.ev ?? []).filter((e) => e.purchase_id === b.id && ARRIVED.includes(e.stage)).at(-1)?.at ?? "");
      const day = j.arrived_on ?? b.received_on ?? null;
      if (day && day !== countDay) { if (day > countDay) out.push({ day, units: u }); }
      else if (moved > at) out.push({ day: day ?? localDay(moved), units: u });
    }
    return out;
  }
  // Today's stock for a product counted by hand, once it has a count.
  function typedOnHand(pid) {
    const r = ruleOf(pid); if (r.on_hand_count == null || !r.on_hand_at) return null;
    return typedStock({ count: r.on_hand_count, countedOn: localDay(r.on_hand_at), arrivals: arrivalsOf(pid, r), dailyPace: Math.max(0, Number(r.monthly_sales) || 0) / 30, today: today() });
  }
  function stockRows() {
    const P = C.salesPace(), lead = C.leadTime(C.live()), t = today();
    const making = new Map(), way = new Map();
    for (const b of C.live()) {
      const st = C.jOf(b.id).stage; if (!["production", "ready", "in_transit", "at_port"].includes(st)) continue;
      if ((S.receipts ?? []).some((r) => r.purchase_id === b.id)) continue; // counted in, so it has arrived even if its stage hasn't moved
      for (const l of C.linesOf(b.id)) if (l.kind === "product" && l.product_id) { const m = st === "production" || st === "ready" ? making : way; m.set(l.product_id, (m.get(l.product_id) ?? 0) + Number(l.qty || 0)); }
    }
    return stockedProducts(S.prods).map((p) => {
      const typed = usesTyped(p), rule = ruleOf(p.id), shelf = shelfUnits(p.id);
      const k = typed ? "" : p.shopify_variant_id;
      const d = typed ? Math.max(0, Number(rule.monthly_sales) || 0) / 30 : (k ? P.daily(k) : 0), oh = typed ? (typedOnHand(p.id) ?? (Number(p.on_hand) || 0)) : (Number(p.on_hand) || 0);
      return { p, d, oh, shelf, typed, missing: typed && !fromChannels(p) && (rule.on_hand_count == null || rule.monthly_sales == null), make: making.get(p.id) ?? 0, way: way.get(p.id) ?? 0, ch: P.channels(k), rule, lead,
        r: reorderPlan({ onHand: oh, inbound: (making.get(p.id) ?? 0) + (way.get(p.id) ?? 0), dailySales: d, leadDays: lead, today: t, rule }) };
    }).filter((x) => x.typed || x.d > 0 || x.make || x.way || x.oh || x.rule.launch_until);
  }
  function shelfUnits(pid) {
    // latest answer per shop for this product
    let sum = 0;
    for (const s of S.shelves ?? []) { const a = (s.answers ?? []).filter((x) => x.product_id === pid).at(-1); if (a) sum += Number(a.on_hand) || 0; }
    return sum;
  }
  // The forecast notes the store sync leaves on a product (rule.fc): which way sales are heading, and sold-out days left out.
  const num1 = (v) => (Math.round(Number(v) * 10) / 10).toLocaleString("en-US");
  const fcOf = (rule) => rule?.fc && typeof rule.fc === "object" ? rule.fc : null;
  function fcLine(fc) {
    fc = fcOf({ fc }); if (!fc) return "";
    const bits = [];
    if (fc.trend === "faster") bits.push(fc.trend_pct ? `Selling ${int(fc.trend_pct)}% faster lately` : "Selling faster lately");
    if (fc.trend === "slower") bits.push(`Selling ${int(Math.abs(fc.trend_pct ?? 0))}% slower lately`);
    if (fc.sold_out_days > 0) bits.push(`${int(fc.sold_out_days)} sold-out ${fc.sold_out_days === 1 ? "day" : "days"} left out`);
    return bits.length ? `<small>${bits.map((b) => `<span style="white-space:nowrap">${b}</span>`).join(" · ")}</small>` : "";
  }
  // Last month's forecast against what sold, over every product that had one.
  function fcScore(rows) {
    const got = rows.map((x) => fcOf(x.rule)?.last).filter((l) => l && l.expected != null);
    if (!got.length) return "";
    const month = got[0].month, same = got.filter((l) => l.month === month), e = same.reduce((a, l) => a + Number(l.expected || 0), 0), a = same.reduce((s, l) => s + Number(l.actual || 0), 0);
    if (!(e > 0) && !(a > 0)) return "";
    const name = new Date(month + "-15T00:00:00Z").toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
    const off = a > 0 ? Math.round(Math.abs(e - a) / a * 100) : null;
    const how = off == null ? "Nothing sold, so the forecast ran high." : off <= 15 ? `That's within ${off}%.` : e > a ? `The forecast ran ${off}% high.` : `The forecast ran ${off}% low.`;
    return `<div class="card"><b>How the forecast did</b>${tip("forecast")}<p class="sub" style="margin:4px 0 0">For ${name} we expected about ${int(e)} units across ${same.length === 1 ? "1 product" : int(same.length) + " products"}, and ${int(a)} sold. ${how}</p></div>`;
  }
  function vStock() {
    const rows = stockRows(), lead = rows[0]?.lead ?? C.leadTime(C.live());
    const rank = { order_now: 0, order_soon: 1, ok: 2, no_sales: 3 };
    rows.sort((a, b) => rank[a.r.status] - rank[b.r.status] || (a.r.daysLeft ?? 1e9) - (b.r.daysLeft ?? 1e9));
    const tag = (s) => s === "order_now" ? `<span class="pill down">Order now</span>` : s === "order_soon" ? `<span class="pill warn">Order soon</span>` : s === "ok" ? `<span class="pill up">Fine</span>` : "";
    const head = `<h2 class="sec">Stock and <i>reorders</i></h2><p class="sub">Where your units are, how fast they sell, and when to order again. Orders take about ${lead} days from order to arrival. ${TAP} a product to set its MOQ${tip("moq")}, case pack${tip("case_pack")}, busy months${tip("season")}, or <span style="white-space:nowrap">launch mode${tip("launch")}.</span></p>`;
    if (!rows.length) return head + `<div class="card empty"><h3>Nothing to <i>count</i> yet</h3>${W()?.is_home || S.demo ? "Products show here once they have stock, sales, or an order on the way." : "Add a product in Products. Then type how many you have and about how many you sell a month, and reorder dates show here."}</div>`;
    const anyShelf = rows.some((x) => x.shelf), missing = rows.filter((x) => x.missing);
    const prompt = missing.length && canEdit() ? `<div class="card"><b>Add what you have</b><p class="sub" style="margin:4px 0 6px">Type how many you have on hand and about how many you sell a month, and we'll work out days left and when to reorder.</p>${missing.slice(0, 5).map((x) => `<div class="item" data-rule="${esc(x.p.id)}" style="cursor:pointer">${esc(C.prodName(x.p.id))} <span class="link">Add count and pace</span></div>`).join("")}${missing.length > 5 ? `<p class="note">And ${missing.length - 5} more below.</p>` : ""}</div>` : "";
    return head + prompt + fcScore(rows) + `<div class="card tw"><table class="rt"><tr><th>Product</th><th class="num">Being made</th><th class="num">On the way</th><th class="num">In stock</th>${anyShelf ? `<th class="num">On shop shelves${tip("shelf")}</th>` : ""}<th class="num">Sold, 30 days</th><th class="num">Days left</th><th></th></tr>${rows.slice(0, 200).map((x) => {
      const chs = Object.entries(x.ch).sort((a, b) => b[1] - a[1]), sold = chs.reduce((a, c) => a + c[1], 0);
      const why = [x.r.launch ? "launch pace" : "", x.rule.moq ? "MOQ " + int(x.rule.moq) : "", x.rule.case_pack > 1 ? "cases of " + int(x.rule.case_pack) : ""].filter(Boolean).join(", ");
      return `<tr data-rule="${esc(x.p.id)}" style="cursor:pointer"><td>${esc(x.p.product_title)}<small>${esc(x.p.variant_title || "")}</small></td><td class="num" data-l="Being made">${x.make ? int(x.make) : ""}</td><td class="num" data-l="On the way">${x.way ? int(x.way) : ""}</td><td class="num" data-l="In stock">${x.typed && x.rule.on_hand_count == null ? "–" : int(x.oh)}</td>${anyShelf ? `<td class="num" data-l="On shop shelves">${x.shelf ? int(x.shelf) : ""}</td>` : ""}<td class="num" data-l="Sold, 30 days">${x.typed ? (x.rule.monthly_sales != null ? int(x.rule.monthly_sales) + "<small>a month, typed</small>" : "–") : int(sold)}${chs.length ? `<small>${chs.slice(0, 3).map(([c, q]) => esc(c) + " " + int(q)).join(", ")}</small>` : ""}</td><td class="num" data-l="Days left">${x.r.daysLeft ?? "–"}${x.r.daysLeft != null && x.r.daysLeft < 730 ? `<small style="white-space:nowrap">Runs out ${fmtDay(runOutDay(today(), x.r.daysLeft))}</small>` : ""}</td><td>${tag(x.r.status)}${["order_now", "order_soon"].includes(x.r.status) ? `<small>Order ${int(x.r.units)} units by ${fmtDay(x.r.orderBy)}${why ? " (" + esc(why) + ")" : ""}</small>` : x.r.status === "ok" && x.r.orderBy ? `<small style="white-space:nowrap">Order by ${fmtDay(x.r.orderBy)}</small>` : ""}${fcLine(x.rule.fc)}</td></tr>`;
    }).join("")}</table></div><p class="note">Days left counts stock plus orders on the way, at your sales pace${tip("pace")} or the monthly pace you typed, adjusted for busy months. For products you count yourself, in stock is your count, less what sells each day, plus what you receive. Units on shop shelves are what shops told you through shelf checks${tip("shelf")}, and aren't counted as\u00a0yours.</p>`;
  }
  function wireStock() { $("view").querySelectorAll("[data-rule]").forEach((el) => el.onclick = () => openRule(el.dataset.rule)); }
  function fcNote(r) {
    const fc = fcOf(r); if (!fc) return "";
    const parts = [`${int(fc.counted_days)} days of sales`, "the last four weeks counted double"];
    if (fc.sold_out_days > 0) parts.push(`${int(fc.sold_out_days)} sold-out ${fc.sold_out_days === 1 ? "day" : "days"} left out`);
    const plain = fc.plain_monthly != null && Math.abs(fc.plain_monthly - fc.monthly) >= 0.5 ? ` A plain average would say ${num1(fc.plain_monthly)}.` : "";
    return `<h4>How we got this pace${tip("pace")}</h4><p class="note" style="margin:0">About ${num1(fc.monthly)} a month from your connected stores: ${parts.join(", ")}.${plain}</p>`;
  }
  function openRule(pid) {
    const p = S.prods.find((x) => x.id === pid); if (!p) return;
    const r = { safety_days: 14, season: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], alert: true, ...ruleOf(pid) };
    const typed = usesTyped(p), now = typedOnHand(pid), fed = fromChannels(p), lock = !canEdit() || fed ? "disabled" : "";
    openDrawer(`<div class="evtop"><div><h3>Reorder <i>rules</i></h3><div class="evsum">${esc(C.prodName(pid))}</div></div>${xBtn}</div>
    ${typed ? `<h4>What you have</h4><div class="row2"><label class="f">On hand<input id="rOh" type="number" min="0" value="${r.on_hand_count ?? ""}" ${lock}></label><label class="f">Sells about, a month<input id="rMs" type="number" min="0" step="0.1" value="${r.monthly_sales ?? ""}" ${lock}></label></div>
    <p class="note">${fed ? "These two add up from your sales channels, and refresh with each sync or report. Manage your channels under Plan and settings." : now != null ? `Counted ${fmtDay(localDay(r.on_hand_at))}. About ${int(now)} in stock today: your count, less what sells each day, plus what you've received since. Type a new count any time.` : "Count what's on your shelves today. From then on we take off what sells each day and add what you receive."}</p>` : ""}
    <div class="row2"><label class="f">MOQ${tip("moq")}<input id="rMoq" type="number" min="0" value="${r.moq ?? ""}"></label><label class="f">Case pack${tip("case_pack")}<input id="rCase" type="number" min="1" value="${r.case_pack ?? ""}"></label></div>
    <div class="row2"><label class="f">Cushion days<input id="rSafe" type="number" min="0" max="365" value="${r.safety_days}"></label><label class="f" style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="rAlert" ${r.alert ? "checked" : ""} style="width:auto">Tell me when it's time to order</label></div>
    ${fcNote(r)}
    <h4>Busy months${tip("season")}</h4>${fcOf(r)?.season_auto && canEdit() ? `<p class="note" style="margin:0 0 8px">We have a full year of your sales now. <button class="link" id="rAuto">Use last year's months</button></p>` : ""}<div style="display:grid;grid-template-columns:repeat(6,1fr);gap:6px">${MONTHS.map((m, i) => `<label class="f" style="margin:0">${m}<input data-m="${i}" type="number" min="0" max="10" step="0.1" value="${r.season?.[i] ?? 1}"></label>`).join("")}</div>
    <h4>Launch mode${tip("launch")}</h4><div class="row2"><label class="f">Plan on this many a day<input id="rLd" type="number" min="0" step="0.1" value="${r.launch_daily ?? ""}"></label><label class="f">Until<input id="rLu" type="date" value="${r.launch_until ?? ""}"></label></div>
    ${canEdit() ? `<div class="btns"><button class="btn" id="rSave">Save</button></div>` : ""}<div class="msg" id="rMsg"></div>`);
    if ($("rAuto")) $("rAuto").onclick = () => { const k = fcOf(r).season_auto; $("ev").querySelectorAll("[data-m]").forEach((x) => { x.value = k[Number(x.dataset.m)] ?? 1; }); $("rMsg").textContent = "Filled in from last year. Save to keep it."; };
    if ($("rSave")) $("rSave").onclick = async () => {
      const row = { product_id: pid, workspace_id: S.ws, moq: n($("rMoq").value), case_pack: n($("rCase").value), safety_days: Number($("rSafe").value) || 0, alert: $("rAlert").checked,
        season: [...$("ev").querySelectorAll("[data-m]")].map((x) => Number(x.value) || 1), launch_daily: n($("rLd").value), launch_until: $("rLu").value || null, updated_at: new Date().toISOString() };
      if (typed) {
        const c = n($("rOh").value), was = ruleOf(pid);
        row.on_hand_count = c == null ? null : Math.max(0, c); row.monthly_sales = n($("rMs").value);
        // a new count restarts the clock; saving other fields keeps the day it was counted
        row.on_hand_at = row.on_hand_count == null ? null : (Number(was.on_hand_count) === row.on_hand_count && was.on_hand_at ? was.on_hand_at : new Date().toISOString());
      }
      if (!S.demo) { const e = await sb.from("stockist_reorder_rules").upsert(row); if (e.error) return msg("rMsg", e.error.message); }
      S.rules = [{ ...ruleOf(pid), ...row }, ...(S.rules ?? []).filter((x) => x.product_id !== pid)]; C.draw(); closeDrawer();
    };
  }

  // ---------- sourcing: quotes and samples ----------
  function vSourcing() {
    const fx = { CNY: 0.14, RMB: 0.14, EUR: 1.08, GBP: 1.27, HKD: 0.128 };
    const groups = new Map();
    for (const q of compareQuotes(S.squotes ?? [], fx)) { const k = q.item.toLowerCase(); groups.set(k, [...(groups.get(k) ?? []), q]); }
    const st = (s) => s === "picked" ? `<span class="pill up">Picked</span>` : s === "passed" ? `<span class="pill">Passed</span>` : "";
    return `<h2 class="sec">Your <i>sourcing</i></h2><p class="sub">Factory quotes side by side, and the samples you're waiting on, before anything becomes an order.</p>
    ${canEdit() ? `<div class="btns" style="margin:0 0 12px"><button class="btn" id="addQ">Add a quote</button><button class="btn ghost" id="addS">Add a sample</button></div>` : ""}
    ${groups.size ? [...groups.values()].map((qs) => `<div class="card tw"><b>${esc(qs[0].item)}</b><table class="rt" style="margin-top:8px"><tr><th>Factory</th><th class="num">Per unit</th><th class="num">MOQ${tip("moq")}</th><th class="num">Days to make</th><th class="num">First order</th><th>Terms${tip("deposit")}</th><th></th></tr>${qs.map((q, i) => `<tr data-q="${esc(q.id)}" style="cursor:pointer"><td>${esc(C.partner(q.partner_id)?.name ?? "Factory")}<small>${fmtDay(q.quoted_on)}</small></td><td class="num" data-l="Per unit">${usd(q.unitUsd, 2)}${q.currency && q.currency !== "USD" ? `<small>${esc(q.currency)} ${Number(q.unit_price).toFixed(2)}</small>` : ""}${i === 0 && qs.length > 1 ? `<small>Lowest</small>` : ""}</td><td class="num" data-l="MOQ">${q.moq ? int(q.moq) : ""}</td><td class="num" data-l="Days">${q.lead_days ?? ""}</td><td class="num" data-l="First order">${usd(q.firstOrder)}</td><td>${esc(q.terms || "")}</td><td>${st(q.status)}</td></tr>`).join("")}</table></div>`).join("") : `<div class="card empty"><h3>No quotes <i>yet</i></h3>Add what each factory quoted for the same product, and we line them up by price, MOQ, and time to make.</div>`}
    <h3 class="sec" style="font-size:22px;margin-top:18px">Your <i>samples</i></h3>
    ${(S.samples ?? []).length ? `<div class="card tw"><table class="rt"><tr><th>Sample</th><th>From</th><th>Status</th><th class="num">Cost</th><th class="num">Rating</th></tr>${S.samples.map((s) => `<tr data-s="${esc(s.id)}" style="cursor:pointer"><td>${esc(s.item)}<small>${fmtDay(s.requested_on)}</small></td><td>${esc(C.partner(s.partner_id)?.name ?? "")}</td><td>${esc(SAMPLE[s.status] ?? s.status)}${s.received_on ? `<small>${fmtDay(s.received_on)}</small>` : ""}</td><td class="num">${s.cost != null ? usd(s.cost, 2) : ""}</td><td class="num">${s.rating ? `<span class="stars">${"★".repeat(s.rating)}</span>` : ""}</td></tr>`).join("")}</table></div>` : `<div class="card empty">No samples yet. Add one when you ask a factory for it, and rate it when it arrives.</div>`}`;
  }
  function wireSourcing() {
    if ($("addQ")) $("addQ").onclick = () => openQuote();
    if ($("addS")) $("addS").onclick = () => openSample();
    $("view").querySelectorAll("[data-q]").forEach((el) => el.onclick = () => openQuote(el.dataset.q));
    $("view").querySelectorAll("[data-s]").forEach((el) => el.onclick = () => openSample(el.dataset.s));
  }
  function openQuote(id) {
    const q = id ? { ...(S.squotes ?? []).find((x) => x.id === id) } : { item: "", currency: "USD", quoted_on: today(), status: "open", terms: "30% deposit, 70% before shipping" };
    openDrawer(`<div class="evtop"><div><h3>${id ? "Factory <i>quote</i>" : "Add a <i>quote</i>"}</h3><div class="evsum">What one factory quoted. Add the same product name for each factory to compare them.</div></div>${xBtn}</div>
    <div class="row2"><label class="f">Product<input id="qI" value="${esc(q.item)}" placeholder="Cloud plush bed, medium"></label><label class="f">Factory<select id="qP">${partnerOpts(["factory", "trading_company", "agent"], q.partner_id)}</select></label></div>
    <div class="row2"><label class="f">Price per unit and currency<span style="display:flex;gap:6px"><input id="qU" type="number" min="0" step="0.0001" value="${q.unit_price ?? ""}"><input id="qC" value="${esc(q.currency)}" maxlength="3" style="max-width:80px"></span></label><label class="f">MOQ${tip("moq")}<input id="qM" type="number" min="0" value="${q.moq ?? ""}"></label></div>
    <div class="row2"><label class="f">Days to make<input id="qL" type="number" min="0" value="${q.lead_days ?? ""}"></label><label class="f">Sample cost<input id="qSc" type="number" min="0" step="0.01" value="${q.sample_cost ?? ""}"></label></div>
    <div class="row2"><label class="f">Payment terms${tip("deposit")}<input id="qT" value="${esc(q.terms)}"></label><label class="f">Quoted<input id="qD" type="date" value="${q.quoted_on ?? ""}"></label></div>
    <label class="f">Notes<input id="qN" value="${esc(q.notes ?? "")}"></label>
    <div class="seg" id="qSt">${[["open", "Open"], ["picked", "Picked"], ["passed", "Passed"]].map(([k, v]) => `<button data-v="${k}" class="${q.status === k ? "on" : ""}">${v}</button>`).join("")}</div>
    ${canEdit() ? `<div class="btns"><button class="btn" id="qSave">Save</button><button class="btn ghost" id="qNew">Add a factory</button></div>` : ""}<div class="msg" id="qMsg"></div>${canEdit() && id ? C.delBtn("qDel") : ""}`);
    $("qSt").onclick = (e) => { const b = e.target.closest("[data-v]"); if (!b) return; q.status = b.dataset.v; $("qSt").querySelectorAll("[data-v]").forEach((x) => x.classList.toggle("on", x === b)); };
    if ($("qNew")) $("qNew").onclick = () => C.openPartner();
    if ($("qSave")) $("qSave").onclick = async () => {
      const row = { item: $("qI").value.trim(), partner_id: $("qP").value || null, unit_price: n($("qU").value), currency: ($("qC").value.trim() || "USD").toUpperCase(), moq: n($("qM").value), lead_days: n($("qL").value), sample_cost: n($("qSc").value), terms: $("qT").value.trim(), quoted_on: $("qD").value || today(), notes: $("qN").value.trim(), status: q.status };
      if (!row.item) return msg("qMsg", "Add the product's name.");
      const err = await write("squotes", row, id);
      if (err) return msg("qMsg", err); closeDrawer(); refresh();
    };
    if ($("qDel")) $("qDel").onclick = async () => { if (!sure("quote")) return; const err = await remove("squotes", id); if (err) return msg("qMsg", err); closeDrawer(); refresh(); };
  }
  function openSample(id) {
    const s = id ? { ...(S.samples ?? []).find((x) => x.id === id) } : { item: "", status: "requested", requested_on: today(), photos: [] };
    openDrawer(`<div class="evtop"><div><h3>${id ? esc(s.item) : "Add a <i>sample</i>"}</h3><div class="evsum">Track it from asking to approving, and keep photos with your notes.</div></div>${xBtn}</div>
    <div class="row2"><label class="f">What it is<input id="smI" value="${esc(s.item)}"></label><label class="f">From<select id="smP">${partnerOpts(["factory", "trading_company", "agent"], s.partner_id)}</select></label></div>
    <div class="seg" id="smSt">${Object.entries(SAMPLE).map(([k, v]) => `<button data-v="${k}" class="${s.status === k ? "on" : ""}">${v}</button>`).join("")}</div>
    <div class="row2"><label class="f">Asked for<input id="smR" type="date" value="${s.requested_on ?? ""}"></label><label class="f">Arrived<input id="smA" type="date" value="${s.received_on ?? ""}"></label></div>
    <div class="row2"><label class="f">Cost<input id="smC" type="number" min="0" step="0.01" value="${s.cost ?? ""}"></label><label class="f">Rating, 1 to 5<input id="smRt" type="number" min="1" max="5" value="${s.rating ?? ""}"></label></div>
    <label class="f">Notes<input id="smN" value="${esc(s.notes ?? "")}"></label>
    ${photoBlock(s.photos)}
    ${canEdit() ? `<label class="f">Add photos<input id="smF" type="file" accept="image/*" multiple></label><div class="btns"><button class="btn" id="smSave">Save</button></div>` : ""}<div class="msg" id="smMsg"></div>${canEdit() && id ? C.delBtn("smDel") : ""}`);
    loadPhotos();
    $("smSt").onclick = (e) => { const b = e.target.closest("[data-v]"); if (!b) return; s.status = b.dataset.v; $("smSt").querySelectorAll("[data-v]").forEach((x) => x.classList.toggle("on", x === b)); };
    if ($("smSave")) $("smSave").onclick = async () => {
      if (!$("smI").value.trim()) return msg("smMsg", "Add what the sample is.");
      msg("smMsg", "Saving…");
      const photos = [...(s.photos ?? []), ...await upload($("smF").files, "samples")];
      const row = { item: $("smI").value.trim(), partner_id: $("smP").value || null, status: s.status, requested_on: $("smR").value || today(), received_on: $("smA").value || null, cost: n($("smC").value), rating: n($("smRt").value), notes: $("smN").value.trim(), photos };
      const err = await write("samples", row, id);
      if (err) return msg("smMsg", err); closeDrawer(); refresh();
    };
    if ($("smDel")) $("smDel").onclick = async () => { if (!sure("sample")) return; const err = await remove("samples", id); if (err) return msg("smMsg", err); closeDrawer(); refresh(); };
  }

  // ---------- files ----------
  async function upload(files, folder) {
    const out = [];
    if (S.demo) return out; // sample mode keeps no files
    for (const f of [...(files ?? [])].slice(0, 10)) {
      if (f.size > 20 * 1024 * 1024) continue;
      const path = `${S.ws}/${folder}/${crypto.randomUUID()}-${f.name.replace(/[^\w.-]+/g, "_").slice(-60)}`;
      const r = await sb.storage.from("stockist-files").upload(path, f, { contentType: f.type });
      if (!r.error) out.push(path);
    }
    return out;
  }
  const photoBlock = (paths) => paths?.length ? `<div class="photos" style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0">${paths.map((p) => `<img data-path="${esc(p)}" alt="" style="width:84px;height:84px;object-fit:cover;border-radius:10px;background:var(--line)">`).join("")}</div>` : "";
  async function loadPhotos() {
    if (S.demo) return;
    for (const img of $("ev").querySelectorAll("img[data-path]")) {
      const { data } = await sb.storage.from("stockist-files").createSignedUrl(img.dataset.path, 600);
      if (data?.signedUrl) { img.src = data.signedUrl; img.onclick = () => window.open(data.signedUrl, "_blank", "noopener"); }
    }
  }

  // ---------- order extras: payments, QC, receiving, bills ----------
  const orderBtns = (bid) => `<div class="btns">${canEdit() ? `<button class="btn ghost" data-x="pay:${esc(bid)}">Payments${tip("deposit")}</button><button class="btn ghost" data-x="bill:${esc(bid)}">Add a bill${tip("bills")}</button>` : ""}<button class="btn ghost" data-x="qc:${esc(bid)}">Quality check${tip("qc")}</button><button class="btn ghost" data-x="recv:${esc(bid)}">Receive it</button></div>`;
  function orderSummary(bid) {
    const pays = (S.payments ?? []).filter((p) => p.purchase_id === bid), qcs = (S.qc ?? []).filter((q) => q.purchase_id === bid), rc = (S.receipts ?? []).filter((r) => r.purchase_id === bid);
    const bits = [];
    if (pays.length && canEdit()) { const open = pays.filter((p) => !p.paid_on); bits.push(open.length ? `${usd(open.reduce((a, p) => a + Number(p.amount), 0))} still to pay${open[0].due_on ? `, next ${fmtDay(open.sort((a, b) => String(a.due_on).localeCompare(String(b.due_on)))[0].due_on)}` : ""}` : "Paid in full"); }
    if (qcs.length) { const q = qcs[0]; bits.push(`Quality check: ${q.result === "pass" ? "passed" : q.result === "fail" ? "failed" : "in progress"}${q.units_checked ? `, ${int(q.defects ?? 0)} of ${int(q.units_checked)} with a problem` : ""}`); }
    if (rc.length) { const s = receiveSummary(rc[0].lines ?? []); bits.push(`Received ${fmtDay(rc[0].received_on)}: ${int(s.counted)} of ${int(s.expected)}${s.damaged ? `, ${int(s.damaged)} damaged` : ""}${s.short ? `, ${int(s.short)} short` : ""}`); }
    return bits.length ? `<div class="item">${bits.map(esc).join("<br>")}</div>` : "";
  }
  function wireOrderExtras() {
    $("ev").querySelectorAll("[data-x]").forEach((el) => el.onclick = (e) => {
      if (e.target.closest("[data-tip]")) return;
      const [k, bid] = el.dataset.x.split(":");
      ({ pay: openPayments, qc: openQC, recv: openReceive, bill: (b) => openBills(b) })[k](bid);
    });
  }

  function openPayments(bid) {
    const b = S.purch.find((x) => x.id === bid), j = C.jOf(bid);
    const fx = Number(b.fx_to_usd) || 1, goods = C.linesOf(bid).filter((l) => l.kind === "product").reduce((a, l) => a + Number(l.amount || 0), 0) * fx;
    const rows = (S.payments ?? []).filter((p) => p.purchase_id === bid).sort((a, z) => String(a.due_on).localeCompare(String(z.due_on)));
    openDrawer(`<div class="evtop"><div><h3>Order <i>payments</i></h3><div class="evsum">${esc(b.supplier)} · goods ${usd(goods, 2)}. We only keep the record; nothing here sends money.</div></div>${xBtn}</div>
    ${rows.length ? rows.map((p) => `<div class="item tap" data-pay="${esc(p.id)}"><b>${esc(PAYK[p.kind] ?? p.kind)}</b> ${usd(p.amount, 2)}${p.paid_on ? ` · paid ${fmtDay(p.paid_on)}` : p.due_on ? ` · due ${fmtDay(p.due_on)}` : ""}${p.paid_on ? "" : ` <button class="link" data-paid="${esc(p.id)}">Mark paid</button>`}<small>${esc(p.notes || "")}</small></div>`).join("") + `<p class="note">${TAP} a payment to change or delete it.</p>` : `<div class="item">No payments yet. Start from the factory's terms, then add freight, duty, and fees as their bills arrive.</div>`}
    ${!rows.some((p) => p.kind === "deposit" || p.kind === "balance") && goods ? `<h4>Start from terms${tip("deposit")}</h4><div class="row2"><select id="pyT">${Object.keys(TERMS).map((t) => `<option value="${t}">${t === "100" ? "All up front" : t === "0/100" ? "All before shipping" : t.replace("/", "% deposit, ") + "% balance"}</option>`).join("")}</select><button class="btn ghost" id="pyPlan">Add deposit and balance</button></div>` : ""}
    <h4>Add a payment</h4><div class="row2"><select id="pyK">${Object.entries(PAYK).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select><input id="pyA" type="number" min="0" step="0.01" placeholder="Amount in USD"></div>
    <div class="row2"><label class="f">Due<input id="pyD" type="date"></label><label class="f">Paid<input id="pyP" type="date"></label></div><input id="pyN" placeholder="Notes">
    <div class="btns"><button class="btn" id="pyAdd">Add</button></div><div class="msg" id="pyMsg"></div>`);
    const again = async () => { await refresh(); openPayments(bid); };
    const put = async (list) => { for (const x of list) { const err = await write("payments", { ...x, purchase_id: bid }); if (err) return msg("pyMsg", err); } again(); };
    if ($("pyPlan")) $("pyPlan").onclick = () => put(paymentPlan({ total: goods, terms: $("pyT").value, orderedOn: b.ordered_on || today(), readyOn: j.ready_on }));
    $("pyAdd").onclick = () => { const a = n($("pyA").value); if (!a) return msg("pyMsg", "Add an amount."); put([{ kind: $("pyK").value, amount: a, due_on: $("pyD").value || null, paid_on: $("pyP").value || null, notes: $("pyN").value.trim() }]); };
    $("ev").querySelectorAll("[data-pay]").forEach((el) => el.onclick = async (e) => {
      const paid = e.target.closest("[data-paid]"); if (!paid) return openPayment(el.dataset.pay, true);
      const err = await write("payments", { paid_on: today() }, paid.dataset.paid); if (err) return msg("pyMsg", err); again();
    });
  }
  // One payment, opened from the order's payments (back = true) or from Cash ahead.
  function openPayment(id, back) {
    const p = (S.payments ?? []).find((x) => x.id === id); if (!p || !canEdit()) return;
    const b = S.purch.find((x) => x.id === p.purchase_id);
    openDrawer(`<div class="evtop"><div><h3>Edit a <i>payment</i></h3><div class="evsum">${esc(b?.supplier ?? "Supplier order")}${b?.order_ref ? " · " + esc(b.order_ref) : ""}. We only keep the record; nothing here sends money.</div></div>${xBtn}</div>
    <div class="row2"><label class="f">Kind<select id="peK">${Object.entries(PAYK).map(([k, v]) => `<option value="${k}" ${p.kind === k ? "selected" : ""}>${v}</option>`).join("")}</select></label><label class="f">Amount in USD<input id="peA" type="number" min="0" step="0.01" value="${p.amount ?? ""}"></label></div>
    <div class="row2"><label class="f">Due<input id="peD" type="date" value="${p.due_on ?? ""}"></label><label class="f">Paid<input id="peP" type="date" value="${p.paid_on ?? ""}"></label></div>
    <label class="f">Notes<input id="peN" value="${esc(p.notes ?? "")}"></label>
    <div class="btns"><button class="btn" id="peSave">Save</button>${back ? `<button class="btn ghost" id="peBack">Back to payments</button>` : ""}</div><div class="msg" id="peMsg"></div>${C.delBtn("peDel")}`);
    const done = async () => { await refresh(); if (back) openPayments(p.purchase_id); else closeDrawer(); };
    if ($("peBack")) $("peBack").onclick = () => openPayments(p.purchase_id);
    $("peSave").onclick = async () => {
      const a = n($("peA").value); if (!a) return msg("peMsg", "Add an amount.");
      const err = await write("payments", { kind: $("peK").value, amount: a, due_on: $("peD").value || null, paid_on: $("peP").value || null, notes: $("peN").value.trim() }, id);
      if (err) return msg("peMsg", err); done();
    };
    $("peDel").onclick = async () => { if (!sure("payment")) return; const err = await remove("payments", id); if (err) return msg("peMsg", err); done(); };
  }

  const QCR = { pass: ["up", "Passed"], fail: ["down", "Failed"], pending: ["warn", "In progress"] }, QCBY = { me: "Your team", supplier: "The factory", inspector: "An inspector" };
  // A new check for the order, or (with qid) one past check opened to change or delete.
  function openQC(bid, qid) {
    const b = S.purch.find((x) => x.id === bid), prev = (S.qc ?? []).filter((q) => q.purchase_id === bid), old = qid ? prev.find((q) => q.id === qid) : null, ed = canEdit();
    if (!b || (qid && !old)) return;
    const list = QC_CHECKLIST.map((label) => { const c = (old?.checklist ?? []).find((x) => x.label === label); return { label, ok: c?.ok ?? null, note: c?.note ?? "" }; });
    let result = old?.result ?? "pending";
    openDrawer(`<div class="evtop"><div><h3>${old ? "Edit the <i>check</i>" : "Quality <i>check</i>"}${tip("qc")}</h3><div class="evsum">${esc(b.supplier)}${b.order_ref ? " · " + esc(b.order_ref) : ""} · ${int(C.unitsOf(bid))} units. ${old ? "Checked " + fmtDay(old.inspected_on) + "." : "Best done before you pay the balance."}</div></div>${xBtn}</div>
    ${old ? photoBlock(old.photos) : prev.map((q) => `<div class="item tap" data-qc="${esc(q.id)}"><b>${QCR[q.result]?.[1] ?? "In progress"}</b> · ${fmtDay(q.inspected_on)} · ${q.source === "supplier" ? "by the factory" : q.source === "inspector" ? "by an inspector" : "by your team"}${q.units_checked ? `<small>${int(q.defects ?? 0)} of ${int(q.units_checked)} checked had a problem</small>` : ""}${(q.checklist ?? []).filter((c) => c.ok === false).map((c) => `<small>✗ ${esc(c.label)}${c.note ? ": " + esc(c.note) : ""}</small>`).join("")}${photoBlock(q.photos)}</div>`).join("") + (prev.length ? `<p class="note">${TAP} a past check to ${ed ? "change or delete it" : "see it"}.</p>` : "") + `<h4>New check</h4>`}
    ${list.map((c, i) => `<div class="item" style="display:flex;gap:8px;align-items:center;justify-content:space-between"><span>${esc(c.label)}</span><span class="seg" data-ci="${i}" style="margin:0"><button data-v="1" class="${c.ok === true ? "on" : ""}">OK</button><button data-v="0" class="${c.ok === false ? "on" : ""}">Problem</button></span></div>`).join("")}
    <div class="row2"><label class="f">Units checked<input id="qcU" type="number" min="0" value="${old?.units_checked ?? ""}"></label><label class="f">Units with a problem<input id="qcD" type="number" min="0" value="${old?.defects ?? ""}"></label></div>
    <div class="row2"><label class="f">Checked by<select id="qcS">${Object.entries(QCBY).map(([k, v]) => `<option value="${k}" ${(old?.source ?? "me") === k ? "selected" : ""}>${v}</option>`).join("")}</select></label><label class="f">${old ? "Add photos" : "Photos"}<input id="qcF" type="file" accept="image/*" multiple></label></div>
    <input id="qcN" placeholder="Notes" value="${esc(old?.notes ?? "")}"><div class="item" id="qcSug"></div>
    ${old ? `<h4>Result</h4><div class="seg" id="qcR">${Object.entries(QCR).map(([k, [, v]]) => `<button data-v="${k}" class="${result === k ? "on" : ""}">${v}</button>`).join("")}</div>` : ""}
    ${old && !ed ? "" : `<div class="btns"><button class="btn" id="qcSave">Save</button></div>`}<div class="msg" id="qcMsg"></div>${old && ed ? C.delBtn("qcDel") : ""}`);
    loadPhotos();
    const done = async () => { await refresh(); if (S.view === "qc") closeDrawer(); else openQC(bid); };
    $("ev").querySelectorAll("[data-qc]").forEach((el) => el.onclick = (e) => { if (!e.target.closest("img")) openQC(bid, el.dataset.qc); });
    $("ev").querySelectorAll("[data-ci]").forEach((seg) => seg.onclick = (e) => { const x = e.target.closest("[data-v]"); if (!x) return; list[+seg.dataset.ci].ok = x.dataset.v === "1"; seg.querySelectorAll("[data-v]").forEach((y) => y.classList.toggle("on", y === x)); });
    if ($("qcR")) $("qcR").onclick = (e) => { const x = e.target.closest("[data-v]"); if (!x) return; result = x.dataset.v; $("qcR").querySelectorAll("[data-v]").forEach((y) => y.classList.toggle("on", y === x)); };
    const sug = () => { const r = qcResult({ unitsChecked: $("qcU").value, defects: $("qcD").value }); $("qcSug").innerHTML = r.rate == null ? `Add units checked to get a suggestion${tip("aql")}.` : `${(r.rate * 100).toFixed(1)}% had a problem, so we suggest it <b>${r.suggest === "pass" ? "passes" : "fails"}</b>${tip("aql")}.`; };
    $("qcU").oninput = $("qcD").oninput = sug; sug();
    if ($("qcSave")) $("qcSave").onclick = async () => {
      msg("qcMsg", "Saving…");
      const r = qcResult({ unitsChecked: $("qcU").value, defects: $("qcD").value });
      // A new check gets its result from the numbers and the checklist. An edit keeps the result you pick.
      if (!old) result = list.some((c) => c.ok === false) && r.suggest !== "pass" ? "fail" : r.suggest === "pending" && list.every((c) => c.ok === true) ? "pass" : r.suggest;
      const row = { source: $("qcS").value, checklist: list, units_checked: n($("qcU").value), defects: n($("qcD").value), result, notes: $("qcN").value.trim(), photos: [...(old?.photos ?? []), ...await upload($("qcF").files, "qc")] };
      const err = await write("qc", old ? row : { ...row, purchase_id: bid, ...(S.demo ? { inspected_on: today() } : {}) }, old?.id);
      if (err) return msg("qcMsg", err); done();
    };
    if ($("qcDel")) $("qcDel").onclick = async () => { if (!sure("quality check")) return; const err = await remove("qc", old.id); if (err) return msg("qcMsg", err); done(); };
  }
  // Every check across your orders (Suppliers > Quality checks).
  function vQC() {
    const g = gone(), ord = (id) => S.purch.find((b) => b.id === id);
    const rows = (S.qc ?? []).filter((q) => ord(q.purchase_id) && !g.has(q.purchase_id)).sort((a, z) => String(z.inspected_on ?? "").localeCompare(String(a.inspected_on ?? "")));
    return `<h2 class="sec">Quality <i>checks</i></h2><p class="sub">Every quality check${tip("qc")} across your orders: how it went, when, and who checked. ${TAP} one to ${canEdit() ? "change it" : "see it"}.</p>
    ${C.live().length ? `<div class="btns" style="margin:0 0 12px"><button class="btn" id="addQC">Add a check</button></div>` : ""}
    ${rows.length ? `<div class="card tw"><table class="rt"><tr><th>Order</th><th>Date</th><th>Result</th><th>Checked by</th></tr>${rows.slice(0, 300).map((q) => { const b = ord(q.purchase_id), [c, t] = QCR[q.result] ?? QCR.pending; return `<tr data-qc="${esc(q.purchase_id)}:${esc(q.id)}" style="cursor:pointer"><td>${esc(b.supplier || "Supplier")}<small>${esc(b.order_ref || "No order number")}</small></td><td>${fmtDay(String(q.inspected_on ?? "").slice(0, 10))}</td><td><span class="pill ${c}">${t}</span>${q.units_checked ? `<small>${int(q.defects ?? 0)} of ${int(q.units_checked)} with a problem</small>` : ""}</td><td>${esc(QCBY[q.source] ?? QCBY.me)}</td></tr>`; }).join("")}</table></div>` : `<div class="card empty"><h3>No checks <i>yet</i></h3>Add a check when an order is ready, before you pay the balance. Each one counts toward the factory's score.</div>`}`;
  }
  function wireQC() {
    if ($("addQC")) $("addQC").onclick = () => {
      openDrawer(`<div class="evtop"><div><h3>Add a <i>check</i>${tip("qc")}</h3><div class="evsum">Which order is this check for?</div></div>${xBtn}</div>
      <label class="f">Order<select id="qcO">${C.live().map((b) => `<option value="${esc(b.id)}">${esc(b.supplier || "Supplier")}${b.order_ref ? " · " + esc(b.order_ref) : ""} · ${fmtDay(b.ordered_on)}</option>`).join("")}</select></label>
      <div class="btns"><button class="btn" id="qcGo">Next</button></div>`);
      $("qcGo").onclick = () => openQC($("qcO").value);
    };
    $("view").querySelectorAll("[data-qc]").forEach((el) => el.onclick = () => { const [bid, id] = el.dataset.qc.split(":"); openQC(bid, id); });
  }

  // A new count for the order, or (with rid) one past count opened to change or delete.
  function openReceive(bid, rid) {
    const b = S.purch.find((x) => x.id === bid), prev = (S.receipts ?? []).filter((r) => r.purchase_id === bid), old = rid ? prev.find((r) => r.id === rid) : null, ed = canEdit();
    if (!b || (rid && !old)) return;
    const lines = old ? (old.lines ?? []).map((l) => ({ ...l })) : C.linesOf(bid).filter((l) => l.kind === "product").map((l) => ({ description: C.prodName(l.product_id) || l.description || "Product", product_id: l.product_id, expected: Number(l.qty) || 0, counted: Number(l.qty) || 0, damaged: 0 }));
    openDrawer(`<div class="evtop"><div><h3>${old ? "Edit the <i>count</i>" : "Receive <i>it</i>"}</h3><div class="evsum">${esc(b.supplier)}. ${old ? "Fix what was counted. Where the order is on its way stays as it is." : "Count what arrived against what you ordered."}</div></div>${xBtn}</div>
    ${old ? "" : prev.map((r) => { const s = receiveSummary(r.lines ?? []); return `<div class="item${ed ? " tap" : ""}"${ed ? ` data-rcv="${esc(r.id)}"` : ""}>${fmtDay(r.received_on)}${r.place ? " · " + esc(r.place) : ""}: ${int(s.counted)} of ${int(s.expected)} counted${s.damaged ? `, ${int(s.damaged)} damaged` : ""}${s.short ? `, ${int(s.short)} short` : ""}${s.over ? `, ${int(s.over)} extra` : ""}</div>`; }).join("") + (prev.length && ed ? `<p class="note">${TAP} a past count to change or delete it.</p><h4>New count</h4>` : "")}
    ${lines.length ? `<div class="tw"><table><tr><th>Product</th><th class="num">Ordered</th><th class="num">Counted</th><th class="num">Damaged</th></tr>${lines.map((l, i) => `<tr><td>${esc(l.description)}</td><td class="num">${int(l.expected)}</td><td class="num"><input data-rc="${i}" type="number" min="0" value="${Number(l.counted) || 0}" style="width:80px"></td><td class="num"><input data-rd="${i}" type="number" min="0" value="${Number(l.damaged) || 0}" style="width:70px"></td></tr>`).join("")}</table></div>` : `<div class="item">${old ? "This count has no product lines." : "Add product lines to this order first."}</div>`}
    <div class="row2"><label class="f">Arrived<input id="rcD" type="date" value="${old?.received_on ?? today()}"></label><label class="f">Where it went<input id="rcP" value="${esc(old?.place ?? "")}" placeholder="Home, your 3PL, Amazon, a store"></label></div><input id="rcN" placeholder="Notes" value="${esc(old?.notes ?? "")}">
    ${old ? (ed ? `<div class="btns"><button class="btn" id="rcSave">Save</button><button class="btn ghost" id="rcBack">Back to receiving</button></div>` : "") : `<div class="btns"><button class="btn" id="rcSave">Save and mark arrived</button></div>`}<div class="msg" id="rcMsg"></div>${old && ed ? C.delBtn("rcDel") : ""}`);
    $("ev").querySelectorAll("[data-rcv]").forEach((el) => el.onclick = () => openReceive(bid, el.dataset.rcv));
    if ($("rcBack")) $("rcBack").onclick = () => openReceive(bid);
    if ($("rcSave")) $("rcSave").onclick = async () => {
      if (!lines.length && !old) return;
      lines.forEach((l, i) => { l.counted = Number($("ev").querySelector(`[data-rc="${i}"]`).value) || 0; l.damaged = Number($("ev").querySelector(`[data-rd="${i}"]`).value) || 0; });
      const day = $("rcD").value || today(), row = { received_on: day, place: $("rcP").value.trim(), lines, notes: $("rcN").value.trim() };
      const err = await write("receipts", old ? row : { ...row, purchase_id: bid, ...(S.demo ? { created_at: new Date().toISOString() } : {}) }, old?.id);
      if (err) return msg("rcMsg", err);
      // Only a new count marks the order arrived. Fixing a past count leaves the order where it is.
      const j = C.jOf(bid);
      if (!old && ["production", "ready", "in_transit", "at_port"].includes(j.stage)) {
        const s = receiveSummary(lines), note = `Received ${s.counted} of ${s.expected}${s.damaged ? `, ${s.damaged} damaged` : ""}`;
        if (S.demo) { S.j = [{ ...j, stage: "at_warehouse", arrived_on: day }, ...S.j.filter((x) => x.purchase_id !== bid)]; S.ev.unshift({ purchase_id: bid, at: new Date().toISOString(), stage: "at_warehouse", source: "owner", note }); }
        else {
          if (!isTeam()) await sb.from("profitist_journey").upsert({ purchase_id: bid, stage: "at_warehouse", arrived_on: day, updated_at: new Date().toISOString() }, { onConflict: "purchase_id" });
          await sb.from("profitist_journey_events").insert({ purchase_id: bid, stage: "at_warehouse", source: "owner", note });
        }
      }
      await refresh(); if (old) openReceive(bid); else closeDrawer();
    };
    if ($("rcDel")) $("rcDel").onclick = async () => { if (!sure("count")) return; const err = await remove("receipts", old.id); if (err) return msg("rcMsg", err); await refresh(); openReceive(bid); };
  }

  function openBills(bid) {
    const list = (S.bills ?? []).filter((x) => !bid || x.purchase_id === bid || (!x.purchase_id && x.status === "draft"));
    const orderOpts = (sel) => `<option value="">Pick the order</option>` + C.live().map((b) => `<option value="${esc(b.id)}" ${b.id === sel ? "selected" : ""}>${esc(b.supplier)}${b.order_ref ? " · " + esc(b.order_ref) : ""} · ${fmtDay(b.ordered_on)}</option>`).join("");
    openDrawer(`<div class="evtop"><div><h3>Order <i>bills</i>${tip("bills")}</h3><div class="evsum">Upload a PDF or photo. We read the charges into a draft, and nothing changes until you add it.</div></div>${xBtn}</div>
    <div class="note">We use AI (Anthropic's Claude) to read the bill. It's only used to fill in this order's costs.</div>
    <div class="row2"><input id="blF" type="file" accept="application/pdf,image/*"><button class="btn" id="blUp">Upload and read</button></div><div class="msg" id="blMsg"></div>
    ${list.map((x) => `<div class="item" data-bill="${esc(x.id)}"><b>${esc(x.vendor || "Bill")}</b> ${x.total != null ? usd(x.total, 2) + " " + esc(x.currency) : ""}${x.issued_on ? " · " + fmtDay(x.issued_on) : ""} · ${x.status === "applied" ? "Added to the order" : x.status === "ignored" ? "Set aside" : x.lines?.length ? "Ready to check" : "Not read yet"}
      ${x.lines?.length ? `<div class="tw"><table>${x.lines.map((l) => `<tr><td>${esc(l.description)}</td><td>${esc(l.kind)}</td><td class="num">${usd(l.amount, 2)}</td></tr>`).join("")}</table></div>` : ""}
      ${x.status === "draft" ? `<div class="row2"><select data-bo="${esc(x.id)}">${orderOpts(x.purchase_id ?? bid)}</select><span style="display:flex;gap:6px">${x.lines?.length ? `<button class="btn" data-apply="${esc(x.id)}">Add to the order's costs</button>` : `<button class="btn ghost" data-read="${esc(x.id)}">Read it</button>`}<button class="btn ghost" data-ign="${esc(x.id)}">Set aside</button></span></div>` : ""}</div>`).join("")}`);
    $("blUp").onclick = async () => {
      const f = $("blF").files?.[0]; if (!f) return msg("blMsg", "Pick a file first.");
      if (demoNo("blMsg")) return;
      msg("blMsg", "Uploading…");
      const [path] = await upload([f], "bills"); if (!path) return msg("blMsg", "That upload didn't work. Files must be under 20 MB.");
      const ins = await sb.from("stockist_invoices").insert({ workspace_id: S.ws, purchase_id: bid || null, file_path: path }).select("id").single();
      if (ins.error) return msg("blMsg", ins.error.message);
      msg("blMsg", "Reading the bill. This takes about half a minute…");
      const r = await call({ action: "invoice_read", workspace_id: S.ws, invoice_id: ins.data.id });
      await C.load(); openBills(bid); if (r.error) msg("blMsg", r.error);
    };
    $("ev").querySelectorAll("[data-read]").forEach((el) => el.onclick = async () => { msg("blMsg", "Reading the bill…"); const r = await call({ action: "invoice_read", workspace_id: S.ws, invoice_id: el.dataset.read }); await C.load(); openBills(bid); if (r.error) msg("blMsg", r.error); });
    $("ev").querySelectorAll("[data-ign]").forEach((el) => el.onclick = async () => { if (demoNo("blMsg")) return; await sb.from("stockist_invoices").update({ status: "ignored" }).eq("id", el.dataset.ign); await C.load(); openBills(bid); });
    $("ev").querySelectorAll("[data-apply]").forEach((el) => el.onclick = async () => {
      const id = el.dataset.apply, x = S.bills.find((y) => y.id === id), pid = $("ev").querySelector(`[data-bo="${id}"]`).value;
      if (!pid) return msg("blMsg", "Pick the order this bill belongs to.");
      if (demoNo("blMsg")) return;
      const p = S.purch.find((y) => y.id === pid), fx = (x.currency || "USD") === (p.currency || "USD") ? 1 : null;
      if (fx == null) return msg("blMsg", `This bill is in ${x.currency} and the order is in ${p.currency}. Add it by hand under Edit order for now.`);
      const kinds = { freight: "freight", duty: "duty", fees: "fees", product: "other", other: "other" };
      // Claim the bill first (only while it's still a draft), so a double tap or a retry can't add its costs twice.
      const claim = await sb.from("stockist_invoices").update({ status: "applied", purchase_id: pid, applied_at: new Date().toISOString() }).eq("id", id).eq("status", "draft").select("id");
      if (claim.error) return msg("blMsg", claim.error.message);
      if (!claim.data?.length) { await C.load(); openBills(bid); return msg("blMsg", "This bill was already added."); }
      const r = await sb.from("profitist_purchase_lines").insert(x.lines.filter((l) => Number(l.amount)).map((l) => ({ purchase_id: pid, kind: kinds[l.kind] ?? "other", description: `${x.vendor}: ${l.description}`.slice(0, 200), qty: 0, amount: Number(l.amount) })));
      if (r.error) {
        await sb.from("stockist_invoices").update({ status: "draft", applied_at: null }).eq("id", id);
        return msg("blMsg", r.error.message);
      }
      await sb.from("profitist_journey_events").insert({ purchase_id: pid, source: "owner", note: `Bill added: ${x.vendor} ${usd(x.total ?? 0, 2)}` });
      await C.load(); C.draw(); openBills(bid); msg("blMsg", "Added. Landed cost now includes it.");
    });
  }

  // ---------- cash ----------
  function inflowPerDay() {
    // expected sales cash a day: last 60 days' net store sales, plus an estimate for products counted by hand
    const tot = (S.sales ?? []).reduce((a, l) => a + (Number(l.net) || 0), 0);
    return tot / 60 + typedInflowPerDay();
  }
  // the monthly pace you typed, times the selling price
  const typedInflowPerDay = () => stockedProducts(S.prods).filter(usesTyped).reduce((a, p) => a + Math.max(0, Number(ruleOf(p.id).monthly_sales) || 0) / 30 * (Number(p.price) || 0), 0);
  function vCash() {
    if (!canEdit()) return `<h2 class="sec">Cash <i>ahead</i></h2><div class="card empty">Only owners and admins see payments.</div>`;
    const t = today(), inflow = inflowPerDay(), est = typedInflowPerDay() > 0, pays = livePays(), rows = cashWeeks(pays, { start: t, weeks: 12, inflowPerDay: inflow, opening: 0 });
    const upcoming = pays.filter((p) => !p.paid_on).sort((a, z) => String(a.due_on ?? "9").localeCompare(String(z.due_on ?? "9")));
    const ord = (pid) => S.purch.find((b) => b.id === pid);
    const max = Math.max(1, ...rows.map((r) => Math.max(r.out, r.in)));
    return `<h2 class="sec">Cash <i>ahead</i></h2><p class="sub">What your orders will cost you and when, week by week${inflow ? (est ? ", next to an estimate of sales from the monthly pace you typed" : ", next to what sales usually bring in") : ""}. Add payments on each order.</p>
    <div class="kpis"><div class="kpi"><b>${usd(upcoming.reduce((a, p) => a + Number(p.amount), 0))}</b><span>Still to pay</span></div><div class="kpi"><b>${usd(rows.slice(0, 4).reduce((a, r) => a + r.out, 0))}</b><span>Due in 4 weeks</span></div>${inflow ? `<div class="kpi"><b>${usd(inflow * 7)}</b><span>${est ? "Sales a week, estimate" : "Sales a week, usual"}</span></div>` : ""}<div class="kpi"><b>${usd(pays.filter((p) => p.paid_on).reduce((a, p) => a + Number(p.amount), 0))}</b><span>Paid so far</span></div></div>
    <div class="card tw"><table class="rt"><tr><th>Week</th><th class="num">Going out</th>${inflow ? `<th class="num">Sales in${est ? " (estimate)" : ""}</th><th class="num">Net</th>` : ""}<th style="width:40%"></th></tr>${rows.map((r, i) => `<tr><td>${i ? "Week of " + fmtDay(r.week) : "This week"}${r.overdue ? `<small>${usd(r.overdue)} overdue</small>` : ""}</td><td class="num" data-l="Out">${r.out ? usd(r.out) : ""}</td>${inflow ? `<td class="num" data-l="In">${usd(r.in)}</td><td class="num" data-l="Net">${usd(r.net)}</td>` : ""}<td><div style="height:8px;border-radius:4px;background:var(--accent,#c0613f);width:${Math.round(r.out / max * 100)}%"></div>${inflow ? `<div style="height:8px;border-radius:4px;background:var(--line);margin-top:3px;width:${Math.round(r.in / max * 100)}%"></div>` : ""}</td></tr>`).join("")}</table></div>
    <div class="card"><b>Coming up</b>${upcoming.length ? upcoming.slice(0, 30).map((p) => `<div class="item tap" data-pay="${esc(p.id)}">${esc(PAYK[p.kind] ?? p.kind)} ${usd(p.amount, 2)} · ${esc(ord(p.purchase_id)?.supplier ?? "")}${p.due_on ? ` · due ${fmtDay(p.due_on)}` : ""} <button class="link" data-paid="${esc(p.id)}">Mark paid</button></div>`).join("") : `<div class="item">Nothing to pay. Add a deposit and balance from any order's Payments.</div>`}</div>
    <p class="note">${TAP} a payment to change or delete it. We keep records only. Nothing here moves money.</p>`;
  }
  function wireCash() {
    $("view").querySelectorAll("[data-pay]").forEach((el) => el.onclick = async (e) => {
      const paid = e.target.closest("[data-paid]"); if (!paid) return openPayment(el.dataset.pay, false);
      const err = await write("payments", { paid_on: today() }, paid.dataset.paid); if (err) return alert(err); refresh();
    });
  }

  // ---------- wholesale ----------
  function vWholesale() {
    const t = today(), shops = wholesaleTiming((S.wsale ?? []).map((o) => ({ shop: o.shop, day: o.day, qty: o.units })), t);
    const last = (s) => { const a = (s.answers ?? []).at(-1); return a ? fmtDay(a.at.slice(0, 10)) : ""; };
    const orders = [...(S.wsale ?? [])].sort((a, z) => String(z.day).localeCompare(String(a.day)));
    return `<h2 class="sec">Your <i>shops</i></h2><p class="sub">The shops that carry you: how often each one reorders, which have gone quiet, and what's still on their shelves.</p>
    ${canEdit() ? `<div class="btns" style="margin:0 0 12px"><button class="btn" id="addW">Add a wholesale order</button><button class="btn ghost" id="addSc">Make a shelf check link${tip("shelf")}</button></div>` : ""}
    ${shops.length ? `<div class="card tw"><table class="rt"><tr><th>Shop</th><th class="num">Orders</th><th class="num">Units</th><th>Last order</th><th class="num">Usually every</th><th></th></tr>${shops.map((s) => `<tr><td>${esc(s.shop)}</td><td class="num" data-l="Orders">${int(s.orders)}</td><td class="num" data-l="Units">${int(s.units)}</td><td>${fmtDay(s.last)}</td><td class="num" data-l="Every">${s.everyDays ? s.everyDays + " days" : ""}</td><td><span class="pill ${STATE[s.state][0]}">${STATE[s.state][1]}</span>${s.dueOn && s.state !== "on_track" ? `<small>Expected ${fmtDay(s.dueOn)}</small>` : ""}</td></tr>`).join("")}</table></div>` : `<div class="card empty"><h3>No wholesale orders <i>yet</i></h3>Add the orders shops place with you, from Faire or direct, and we learn each shop's rhythm. A shop that reorders on time is selling.</div>`}
    ${orders.length ? `<h3 class="sec" style="font-size:22px;margin-top:18px">Their <i>orders</i></h3><div class="card tw"><table class="rt"><tr><th>Shop</th><th>Ordered</th><th class="num">Units</th><th class="num">Total</th><th>Came through</th></tr>${orders.slice(0, 300).map((o) => `<tr data-wo="${esc(o.id)}" style="cursor:pointer"><td>${esc(o.shop)}${o.ref ? `<small>${esc(o.ref)}</small>` : ""}</td><td>${fmtDay(o.day)}</td><td class="num" data-l="Units">${int(o.units)}</td><td class="num" data-l="Total">${o.amount != null ? usd(o.amount, 2) : ""}</td><td>${esc(WCH[o.channel] ?? "")}</td></tr>`).join("")}</table></div>${canEdit() ? `<p class="note">${TAP} an order to change or delete it.</p>` : ""}` : ""}
    <h3 class="sec" style="font-size:22px;margin-top:18px">Shelf <i>checks</i>${tip("shelf")}</h3>
    ${(S.shelves ?? []).length ? `<div class="card tw"><table class="rt"><tr><th>Shop</th><th>Last answer</th><th class="num">Units on shelf</th><th></th></tr>${S.shelves.map((s) => { const latest = new Map(); for (const a of s.answers ?? []) latest.set(a.product_id, a.on_hand); const u = [...latest.values()].reduce((a, x) => a + Number(x || 0), 0); return `<tr><td>${esc(s.shop)}<small>${s.revoked ? "Turned off" : shelfExpired(s) ? "Expired" : "Link works until " + fmtDay(s.expires_at.slice(0, 10))}</small></td><td>${last(s) || "Not yet"}</td><td class="num">${latest.size ? int(u) : ""}</td><td>${!canEdit() ? "" : s.revoked || shelfExpired(s) ? `<button class="link" data-on="${esc(s.token)}">Turn back on</button>` : `<button class="link" data-off="${esc(s.token)}">Turn off</button>`}</td></tr>`; }).join("")}</table></div>` : `<div class="card empty">Send a shop a shelf check link once a month. They tell you what's left on the shelf, with no sign-in, and you see sell-through no platform shares.</div>`}`;
  }
  function wireWholesale() {
    if ($("addW")) $("addW").onclick = () => openWOrder();
    if ($("addSc")) $("addSc").onclick = () => openShelf();
    $("view").querySelectorAll("[data-wo]").forEach((el) => el.onclick = () => openWOrder(el.dataset.wo));
    $("view").querySelectorAll("[data-off]").forEach((el) => el.onclick = () => setShelf(el, el.dataset.off, () => ({ revoked: true })));
    $("view").querySelectorAll("[data-on]").forEach((el) => el.onclick = () => setShelf(el, el.dataset.on, (s) => shelfOn(s, today())));
  }
  // Turns a shelf check link off, or back on. An expired link gets another 45 days.
  async function setShelf(el, token, change) {
    const row = change(S.shelves.find((s) => s.token === token));
    el.disabled = true;
    if (!S.demo) { const r = await sb.from("stockist_shelf_checks").update(row).eq("token", token); if (r.error) { el.disabled = false; return alert(r.error.message); } }
    S.shelves = S.shelves.map((s) => s.token === token ? { ...s, ...row } : s); C.draw();
  }
  const WCH = { direct: "Direct", faire: "Faire", collective: "Shopify Collective", other: "Other" };
  function openWOrder(id) {
    const o = id ? (S.wsale ?? []).find((x) => x.id === id) : { shop: "", day: today(), channel: "direct" }; if (!o) return;
    const shops = [...new Set((S.wsale ?? []).map((x) => x.shop))], ed = canEdit();
    openDrawer(`<div class="evtop"><div><h3>${id ? "Edit a wholesale <i>order</i>" : "Wholesale <i>order</i>"}</h3><div class="evsum">One order a shop placed with you.</div></div>${xBtn}</div>
    <div class="row2"><label class="f">Shop<input id="woS" list="woShops" value="${esc(o.shop)}"><datalist id="woShops">${shops.map((x) => `<option value="${esc(x)}">`).join("")}</datalist></label><label class="f">Ordered<input id="woD" type="date" value="${o.day ?? ""}"></label></div>
    <div class="row2"><label class="f">Units<input id="woU" type="number" min="0" value="${o.units ?? ""}"></label><label class="f">Order total<input id="woA" type="number" min="0" step="0.01" value="${o.amount ?? ""}"></label></div>
    <div class="row2"><label class="f">Came through<select id="woC">${Object.entries(WCH).map(([k, v]) => `<option value="${k}" ${o.channel === k ? "selected" : ""}>${v}</option>`).join("")}</select></label><label class="f">Order number<input id="woR" value="${esc(o.ref ?? "")}"></label></div>
    ${ed ? `<div class="btns"><button class="btn" id="woSave">Save</button></div>` : ""}<div class="msg" id="woMsg"></div>${ed && id ? C.delBtn("woDel") : ""}`);
    if ($("woSave")) $("woSave").onclick = async () => {
      const row = { shop: $("woS").value.trim(), day: $("woD").value || today(), units: Number($("woU").value) || 0, amount: n($("woA").value), channel: $("woC").value, ref: $("woR").value.trim() };
      if (!row.shop) return msg("woMsg", "Add the shop's name.");
      const err = await write("wsale", row, id); if (err) return msg("woMsg", err); closeDrawer(); refresh();
    };
    if ($("woDel")) $("woDel").onclick = async () => { if (!sure("wholesale order")) return; const err = await remove("wsale", id); if (err) return msg("woMsg", err); closeDrawer(); refresh(); };
  }
  function openShelf() {
    openDrawer(`<div class="evtop"><div><h3>Shelf check <i>link</i>${tip("shelf")}</h3><div class="evsum">A private link for one shop. It works for 45 days with no sign-in and never shows your costs.</div></div>${xBtn}</div>
    <div class="row2"><label class="f">Shop<input id="scS"></label><label class="f">Their email (for your records)<input id="scE" type="email"></label></div>
    <label class="f">A thank-you to offer (optional)<input id="scT" placeholder="Free shipping on your next order"></label>
    <h4>Products they carry</h4><div style="max-height:260px;overflow:auto">${stockedProducts(S.prods).slice(0, 300).map((p) => `<label class="item" style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-sp="${esc(p.id)}" style="width:auto">${esc(p.product_title + (p.variant_title ? " · " + p.variant_title : ""))}</label>`).join("")}</div>
    <div class="btns"><button class="btn" id="scGo">Make the link</button></div><div class="msg" id="scMsg"></div>`);
    $("scGo").onclick = async () => {
      if (demoNo("scMsg")) return;
      const products = [...$("ev").querySelectorAll("[data-sp]:checked")].map((x) => x.dataset.sp);
      const r = await call({ action: "shelf_create", workspace_id: S.ws, shop: $("scS").value, email: $("scE").value, thank_you: $("scT").value, products });
      if (r.error) return msg("scMsg", r.error);
      try { await navigator.clipboard.writeText(r.url); msg("scMsg", "Copied. Send it to the shop."); } catch { $("scMsg").innerHTML = `Send this link to the shop: <input value="${esc(r.url)}" readonly onclick="this.select()">`; }
      await C.load(); C.draw();
    };
  }

  // ---------- people: scores ----------
  function partnerScore(p) {
    const orders = C.live().filter((b) => C.jOf(b.id).factory_id === p.id);
    const qcs = (S.qc ?? []).filter((q) => orders.some((b) => b.id === q.purchase_id) && q.result !== "pending");
    const units = qcs.reduce((a, q) => a + Number(q.units_checked || 0), 0), defects = qcs.reduce((a, q) => a + Number(q.defects || 0), 0);
    const timed = orders.filter((b) => C.jOf(b.id).ready_on && C.jOf(b.id).shipped_on);
    const samples = (S.samples ?? []).filter((s) => s.partner_id === p.id && s.rating);
    return supplierScore({
      qcPass: qcs.length ? qcs.filter((q) => q.result === "pass").length / qcs.length : null,
      defectRate: units ? defects / units : null,
      onTime: timed.length ? timed.filter((b) => C.jOf(b.id).shipped_on <= addDays(C.jOf(b.id).ready_on, 7)).length / timed.length : null,
      sampleRating: samples.length ? samples.reduce((a, s) => a + s.rating, 0) / samples.length : null,
    });
  }

  // ---------- sample mode data ----------
  function demo() {
    const t = today();
    S.squotes = [
      { id: "sq1", item: "Cloud plush bed, medium", partner_id: "f1", unit_price: 128, currency: "CNY", moq: 300, lead_days: 30, sample_cost: 40, terms: "30% deposit, 70% before shipping", quoted_on: addDays(t, -20), status: "picked" },
      { id: "sq2", item: "Cloud plush bed, medium", partner_id: null, unit_price: 19.5, currency: "USD", moq: 500, lead_days: 25, sample_cost: 0, terms: "50/50", quoted_on: addDays(t, -18), status: "open" },
    ];
    S.samples = [{ id: "sm1", item: "Corduroy bolster bed", partner_id: "f1", status: "shipped", requested_on: addDays(t, -10), cost: 35, photos: [] }, { id: "sm2", item: "Biscuit squeaky toy, v2", partner_id: "f1", status: "approved", requested_on: addDays(t, -60), received_on: addDays(t, -45), rating: 5, photos: [] }];
    S.payments = [
      { id: "py1", purchase_id: "b2", kind: "deposit", amount: 420, due_on: addDays(t, -20), paid_on: addDays(t, -20) },
      { id: "py2", purchase_id: "b2", kind: "balance", amount: 980, due_on: addDays(t, 9) },
      { id: "py3", purchase_id: "b1", kind: "duty", amount: 310, due_on: addDays(t, 14) },
      { id: "py4", purchase_id: "b1", kind: "freight", amount: 610, due_on: addDays(t, 2) },
    ];
    S.qc = [{ id: "qc1", purchase_id: "b1", source: "supplier", inspected_on: addDays(t, -12), units_checked: 80, defects: 1, result: "pass", checklist: [], photos: [] }];
    const lm = addDays(t.slice(0, 7) + "-01", -1).slice(0, 7);
    S.bills = []; S.rules = [{ product_id: "p1", moq: 100, case_pack: 12, safety_days: 14, season: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1.4, 2, 2.2],
        fc: { monthly: 40, plain_monthly: 36.5, sold_out_days: 0, counted_days: 60, trend: "faster", trend_pct: 22, season_auto: null, last: { month: lm, expected: 37, actual: 39 } } },
      { product_id: "p2", fc: { monthly: 98, plain_monthly: 98, sold_out_days: 0, counted_days: 60, trend: "steady", trend_pct: 3, season_auto: null, last: { month: lm, expected: 104, actual: 97 } } },
      { product_id: "p3", fc: { monthly: 121, plain_monthly: 96, sold_out_days: 6, counted_days: 54, trend: "faster", trend_pct: 31, season_auto: null, last: { month: lm, expected: 88, actual: 103 } } },
      { product_id: "p4", moq: 200, case_pack: 24, safety_days: 14, on_hand_count: 400, on_hand_at: addDays(t, -10) + "T10:00:00Z", monthly_sales: 90 }];
    S.receipts = [{ id: "rc1", purchase_id: "b3", received_on: addDays(t, -82), place: "Home", lines: [{ description: "Cloud plush bed", expected: 100, counted: 98, damaged: 1 }] }];
    S.wsale = [
      { id: "wo1", shop: "Paws and Petals", day: addDays(t, -130), units: 24, amount: 228, channel: "faire", ref: "F-1042" }, { id: "wo2", shop: "Paws and Petals", day: addDays(t, -86), units: 24, amount: 228, channel: "faire", ref: "F-1187" }, { id: "wo3", shop: "Paws and Petals", day: addDays(t, -41), units: 36, amount: 342, channel: "faire", ref: "F-1320" },
      { id: "wo4", shop: "The Good Dog Shop", day: addDays(t, -150), units: 12, amount: 126, channel: "direct" }, { id: "wo5", shop: "The Good Dog Shop", day: addDays(t, -120), units: 12, amount: 126, channel: "direct" }, { id: "wo6", shop: "The Good Dog Shop", day: addDays(t, -90), units: 12, amount: 126, channel: "direct" },
      { id: "wo7", shop: "Harbor Pet Supply", day: addDays(t, -6), units: 18, amount: 189, channel: "direct" },
    ];
    S.shelves = [{ token: "x", shop: "Paws and Petals", expires_at: addDays(t, 30) + "T00:00:00Z", answers: [{ product_id: "p1", on_hand: 7, at: addDays(t, -3) + "T10:00:00Z" }, { product_id: "p2", on_hand: 22, at: addDays(t, -3) + "T10:00:00Z" }] }];
  }

  return {
    load, demo, needsYou, wireNeeds, orderBtns, orderSummary, wireOrderExtras, partnerScore, usesTyped, typedOnHand,
    views: { stock: vStock, sourcing: vSourcing, cash: vCash, wholesale: vWholesale, qc: vQC },
    wires: { stock: wireStock, sourcing: wireSourcing, cash: wireCash, wholesale: wireWholesale, qc: wireQC },
  };
}
