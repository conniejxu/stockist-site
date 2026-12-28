// The Supplyist: the Import page. Reads a CSV or Excel file (or pasted rows), shows what would change, then saves.
// Installed by app.js with a context of its helpers, like scope-web.js. The rules live in import-lib.js.
import { SPECS, TYPES, MAX_ROWS, decodeText, parseTable, template, autoMap, hasHeader, plan, summary } from "./import-lib.js";
import { replaceLines } from "./manage-lib.js";

// ---------- Excel (.xlsx): a zip of XML, read with the browser's own unzip. First sheet only. ----------
async function inflate(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function unzip(buf) {
  const b = new Uint8Array(buf), v = new DataView(buf), files = {};
  let e = b.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("That file isn't an Excel workbook we can read. Save it as CSV and try again.");
  const n = v.getUint16(e + 10, true);
  let p = v.getUint32(e + 16, true);
  for (let i = 0; i < n; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nameLen = v.getUint16(p + 28, true), extra = v.getUint16(p + 30, true), comment = v.getUint16(p + 32, true), at = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen));
    if (/^xl\/(workbook\.xml|sharedStrings\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/.test(name)) {
      const start = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), raw = b.subarray(start, start + size);
      files[name] = new TextDecoder().decode(method === 0 ? raw : await inflate(raw));
    }
    p += 46 + nameLen + extra + comment;
  }
  return files;
}
export async function readXlsx(buf) {
  const files = await unzip(buf), xml = (t) => new DOMParser().parseFromString(t, "application/xml");
  const strings = files["xl/sharedStrings.xml"] ? [...xml(files["xl/sharedStrings.xml"]).getElementsByTagName("si")].map((si) => [...si.getElementsByTagName("t")].map((t) => t.textContent).join("")) : [];
  let path = "xl/worksheets/sheet1.xml";
  try {
    const rid = xml(files["xl/workbook.xml"]).getElementsByTagName("sheet")[0].getAttribute("r:id");
    const rel = [...xml(files["xl/_rels/workbook.xml.rels"]).getElementsByTagName("Relationship")].find((r) => r.getAttribute("Id") === rid);
    if (rel) path = "xl/" + rel.getAttribute("Target").replace(/^\/?xl\//, "").replace(/^\//, "");
  } catch { /* keep sheet1 */ }
  const sheet = files[path] ?? Object.entries(files).find(([k]) => k.startsWith("xl/worksheets/"))?.[1];
  if (!sheet) throw new Error("That workbook has no sheet we can read. Save it as CSV and try again.");
  const col = (ref) => { let n = 0; for (const ch of ref.replace(/\d+/g, "")) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
  const rows = [];
  for (const r of xml(sheet).getElementsByTagName("row")) {
    const out = [];
    for (const c of r.getElementsByTagName("c")) {
      const t = c.getAttribute("t"), v = c.getElementsByTagName("v")[0]?.textContent ?? "";
      const text = t === "s" ? strings[Number(v)] ?? "" : t === "inlineStr" ? [...c.getElementsByTagName("t")].map((x) => x.textContent).join("") : t === "b" ? (v === "1" ? "yes" : "no") : v;
      const i = c.getAttribute("r") ? col(c.getAttribute("r")) : out.length;
      while (out.length < i) out.push("");
      out[i] = String(text).trim();
    }
    if (out.some((x) => x !== "")) rows.push(out);
  }
  return rows;
}

export function installImport(C) {
  const { S, $, esc, today, canEdit, W, sb, call } = C;
  const D = { busy: false, order: null, err: "", name: "", paste: false, addNew: true, done: "" }; // reading one order document
  const I = { type: "products", rows: [], header: true, map: {}, name: "", result: null, busy: false, done: null, err: "", paste: false, only: null, ali: false };
  const ACT = { new: ["up", "New"], update: ["kraft", "Update"], skip: ["warn", "Skipped"] };

  const headers = () => I.header ? I.rows[0] ?? [] : (I.rows[0] ?? []).map((_, i) => "Column " + (i + 1));
  const dataRows = () => I.header ? I.rows.slice(1) : I.rows;
  // Deleted orders are kept as canceled, so a file that names one makes a new order instead of updating a hidden one.
  const have = () => ({ prods: S.prods, partners: S.partners, purch: S.purch.filter((b) => b.status !== "canceled"), payments: S.payments ?? [], squotes: S.squotes ?? [] });
  function check() { I.result = I.rows.length ? plan(I.type, dataRows(), I.map, have(), today(), { decimalComma: I.rows.sep === ";" }) : null; }
  function take(rows, name) {
    I.rows = rows; I.name = name; I.done = null; I.err = "";
    if (!rows.length) { I.err = "We couldn't find any rows in that."; I.result = null; return; }
    I.header = hasHeader(I.type, rows);
    I.map = I.header ? autoMap(I.type, rows[0]) : Object.fromEntries(SPECS[I.type].fields.filter((x) => !x.hidden).slice(0, rows[0].length).map((x, i) => [x.key, i]));
    check();
  }
  function reset() { Object.assign(I, { rows: [], map: {}, name: "", result: null, done: null, err: "" }); }
  // Opened from a button elsewhere: start on one type, and show only the types that fit where it was opened from (all when only is left out).
  // opts.ali: opened from "Add an Alibaba order", so the reader shows on its own, with Alibaba's words.
  function start(type, only, opts) { if (I.busy || D.busy) return; I.type = type; I.only = only ?? null; I.ali = !!opts?.ali; I.paste = false; D.paste = false; Object.assign(D, { order: null, err: "", done: "" }); reset(); }
  const shows = (t) => !I.only || I.only.includes(t);

  function view() {
    const head = `<h2 class="sec">Bring it <i>in</i></h2><p class="sub">Import products, partners, supplier orders, payments, and factory quotes from a spreadsheet instead of typing each one. You see every row before anything is saved, and importing the same file again updates rather than doubles.</p>`;
    if (!canEdit()) return head + `<div class="card empty">Only owners and admins can import.</div>`;
    if (I.ali) return `<h2 class="sec">Add an <i>Alibaba order</i></h2><p class="sub">Alibaba doesn't let apps read your orders, so upload the Trade Assurance order PDF, a screenshot of the order page, or paste the order email. We read the supplier, the order number, and every line, and you check it before anything is saved.</p>${D.order ? "" : `<div class="card">${readView()}</div>`}` + readPreview();
    const types = `<div class="seg" id="imT">${TYPES.filter(shows).map((t) => `<button data-t="${t}" class="${I.type === t ? "on" : ""}">${SPECS[t].label}</button>`).join("")}${shows("read") ? `<button data-t="read" class="${I.type === "read" ? "on" : ""}">Order PDF or photo</button>` : ""}</div>`;
    if (I.type === "read") return head + `<div class="card">${types}${readView()}</div>` + readPreview();
    const spec = SPECS[I.type];
    const cols = `<div class="note">Columns: ${spec.fields.filter((x) => !x.hidden).map((x) => esc(x.label) + (x.req ? "*" : "")).join(", ")}. * is needed. ${esc(HINT[I.type])}</div>`;
    const pickers = `<div class="btns"><button class="btn" id="imPick">Choose a file</button><button class="btn ghost" id="imPaste">Paste from a spreadsheet</button><button class="btn ghost" id="imTpl">Download the template</button></div>
      <input type="file" id="imFile" accept=".csv,.tsv,.txt,.xlsx,text/csv" class="hide">
      ${I.paste ? `<label class="f">Copy the rows in your spreadsheet, column names included, and paste them here<textarea id="imText" rows="6" placeholder="Product name&#9;SKU&#9;Price"></textarea></label><div class="btns"><button class="btn" id="imUse">Check these rows</button></div>` : ""}
      <div class="msg" id="imMsg">${esc(I.err)}</div>`;
    let body = "";
    if (I.done) {
      body = `<div class="card"><h3>${esc(I.done.title)}</h3>${I.done.failed.length ? `<div class="note">These weren't saved:</div>` + I.done.failed.map((x) => `<div class="item"><b>${esc(x.title)}</b><small> ${esc(x.why)}</small></div>`).join("") : ""}<div class="btns"><button class="btn" id="imAgain">Import something else</button></div></div>`;
    } else if (I.result) {
      const r = I.result, hs = headers();
      const opt = (sel) => `<option value="">Not in this file</option>` + hs.map((h, i) => `<option value="${i}" ${sel === i ? "selected" : ""}>${esc(h || "Column " + (i + 1))}</option>`).join("");
      const mapping = `<div class="card"><b>${esc(I.name)}</b><span class="note"> ${dataRows().length} ${dataRows().length === 1 ? "row" : "rows"}</span>
        <label class="note" style="display:block"><input type="checkbox" id="imHead" ${I.header ? "checked" : ""} style="width:auto;margin-right:6px">The first row is column names</label>
        <div class="imgrid">${spec.fields.filter((x) => !x.hidden || I.map[x.key] != null).map((x) => `<label class="f">${esc(x.label)}${x.req ? "*" : ""}<select data-map="${x.key}">${opt(I.map[x.key])}</select></label>`).join("")}</div></div>`;
      const go = r.counts.new + r.counts.update;
      const list = r.error ? `<div class="card"><div class="msg" style="color:var(--down)">${esc(r.error)}</div></div>` : `<div class="card tw"><b>${esc(summary(r.counts, spec.one))}</b>
        <table style="margin-top:8px"><tr><th>Row</th><th>${esc(spec.label)}</th><th></th><th>Notes</th></tr>${r.items.slice(0, 300).map((it) => `<tr><td>${it.rows.length > 1 ? it.rows[0] + "–" + it.rows[it.rows.length - 1] : it.rows[0]}</td><td>${esc(it.title)}${it.data?.lines ? `<small>${it.data.lines.length} ${it.data.lines.length === 1 ? "line" : "lines"}</small>` : ""}</td><td><span class="pill ${ACT[it.action][0]}">${ACT[it.action][1]}</span></td><td><small>${esc([it.why, ...it.notes].filter(Boolean).join(" "))}</small></td></tr>`).join("")}</table>
        ${r.items.length > 300 ? `<div class="note">Showing the first 300 of ${r.items.length}.</div>` : ""}
        <div class="btns"><button class="btn" id="imGo" ${go && !I.busy ? "" : "disabled"}>${I.busy ? "Importing…" : go ? `Import ${go} ${go === 1 ? spec.one : spec.one + "s"}` : "Nothing to import"}</button><button class="btn ghost" id="imAgain">Start over</button></div><div class="msg" id="imProg"></div></div>`;
      body = mapping + list;
    }
    return head + `<div class="card">${types}${cols}${I.done || I.result ? "" : pickers}</div>` + body;
  }
  const HINT = {
    products: "Matched by SKU, or by name and variant when there's no SKU.",
    partners: "Matched by name. Kind can be factory, trading company, sourcing agent, freight forwarder, customs broker, 3PL, or other.",
    orders: "One row per line; rows with the same order ref become one order. An order that's already here has its lines replaced. Line type can be product, freight, duty, fees, samples, packaging, or other.",
    payments: "The order has to be here already. Kind can be deposit, balance, freight, duty, fees, samples, or other.",
    quotes: "Matched by product, factory, and date. Status can be open, picked, or passed.",
  };

  // ---------- one order document (PDF, photo, or pasted text) read into a draft order ----------
  const money = (n, cy) => (cy && cy !== "USD" ? cy + " " : "$") + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const KIND = { product: "Product", freight: "Freight", duty: "Duty", fees: "Fees", sample: "Samples", packaging: "Packaging", other: "Other" };
  function readView() {
    if (D.order) return "";
    return `${I.ali ? "" : `<div class="note">Add the order confirmation or proforma invoice your factory sent, and we read the supplier, the order number, and every line. You check it before anything is saved. Alibaba Trade Assurance orders work too.</div>`}
      <div class="btns"${I.ali ? ` style="margin-top:0"` : ""}><button class="btn" id="rdPick" ${D.busy ? "disabled" : ""}>${D.busy ? "Reading…" : I.ali ? "Choose a PDF or screenshot" : "Choose a PDF or photo"}</button><button class="btn ghost" id="rdPaste" ${D.busy ? "disabled" : ""}>${I.ali ? "Paste the order email" : "Paste the order text"}</button></div>
      <input type="file" id="rdFile" accept="application/pdf,image/jpeg,image/png,image/webp" class="hide">
      ${D.paste ? `<label class="f">Paste the order email or message<textarea id="rdText" rows="7"></textarea></label><div class="btns"><button class="btn" id="rdUse">Read it</button></div>` : ""}
      <div class="note">We use AI (Anthropic's Claude) to read the file. It's only used to fill in this order.</div>
      <div class="msg" id="rdMsg">${esc(D.busy ? "This takes about half a minute." : D.err || D.done)}</div>`;
  }
  function readPreview() {
    const o = D.order; if (!o) return "";
    const fresh = o.new_skus.length;
    return `<div class="card"><b>${esc(D.name)}</b>
      <div class="row2"><label class="f">Supplier<input id="rdSup" value="${esc(o.supplier)}"></label><label class="f">Order ref<input id="rdRef" value="${esc(o.order_ref)}"></label></div>
      <div class="row2"><label class="f">Ordered on<input id="rdDay" type="date" value="${esc(o.ordered_on ?? today())}"></label><label class="f">Currency<input id="rdCy" value="${esc(o.currency)}" maxlength="3"></label></div>
      <div class="note">${o.partner_id ? "Matched to " + esc(o.supplier) + " in your partners." : "This supplier isn't in your partners yet. The order still saves under this name."}${o.source === "alibaba" && o.source_order_no ? " Alibaba order " + esc(o.source_order_no) + "." : ""}${o.payment_terms ? " Terms: " + esc(o.payment_terms) + "." : ""}</div></div>
      <div class="card tw"><b>${o.lines.length} ${o.lines.length === 1 ? "line" : "lines"}, ${money(o.lines.reduce((a, l) => a + l.amount, 0), o.currency)}</b>${o.total && Math.abs(o.total - o.lines.reduce((a, l) => a + l.amount, 0)) > 0.01 ? `<span class="note"> The document's total is ${money(o.total, o.currency)}, so check the lines.</span>` : ""}
      <table style="margin-top:8px"><tr><th>Line</th><th>Type</th><th class="num">Qty</th><th class="num">Unit</th><th class="num">Total</th><th></th></tr>${o.lines.map((l) => `<tr><td>${esc(l.product_name ?? l.description)}<small>${esc([l.sku, l.product_name ? l.description : ""].filter(Boolean).join(" · "))}</small></td><td>${KIND[l.kind]}</td><td class="num">${l.qty || ""}</td><td class="num">${l.unit_cost ? money(l.unit_cost, o.currency) : ""}</td><td class="num">${money(l.amount, o.currency)}</td><td>${l.kind !== "product" ? "" : l.product_id ? `<span class="pill up">In products</span>` : `<span class="pill warn">New product</span>`}</td></tr>`).join("")}</table>
      ${fresh ? `<label class="note" style="display:block"><input type="checkbox" id="rdAdd" ${D.addNew ? "checked" : ""} style="width:auto;margin-right:6px">Also add ${fresh === 1 ? "the 1 new product" : "the " + fresh + " new products"} to Products, so stock and reorders can follow ${fresh === 1 ? "it" : "them"}</label>` : ""}
      ${o.existing ? `<div class="note" style="color:var(--warn)">${esc(o.existing.order_ref || "This order")} from ${esc(o.existing.supplier)} is already here. Saving replaces its lines with these.</div>` : ""}
      <div class="btns"><button class="btn" id="rdSave" ${D.busy ? "disabled" : ""}>${D.busy ? "Saving…" : o.existing ? "Update that order" : "Save as a new order"}</button><button class="btn ghost" id="rdDrop">Don't save</button></div><div class="msg" id="rdMsg">${esc(D.err)}</div></div>`;
  }
  const b64 = (buf) => { const b = new Uint8Array(buf); let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
  async function readDoc(body, name) {
    if (S.demo) { D.err = "In sample mode nothing is read or saved. Start free with your own to try it."; return C.draw(); }
    Object.assign(D, { busy: true, err: "", done: "", order: null, name }); C.draw();
    const r = await call({ action: "order_read", workspace_id: S.ws, ...body });
    D.busy = false;
    if (r?.error || !r?.order) D.err = r?.error || "We couldn't read that. Try again.";
    else { D.order = r.order; D.paste = false; }
    C.draw();
  }
  async function saveDoc() {
    const o = D.order; if (!o || D.busy) return;
    const supplier = $("rdSup").value.trim(), ref = $("rdRef").value.trim();
    if (!supplier) { $("rdMsg").textContent = "Add the supplier's name."; return; }
    D.addNew = $("rdAdd") ? $("rdAdd").checked : false;
    Object.assign(o, { supplier, order_ref: ref, ordered_on: $("rdDay").value || today(), currency: ($("rdCy").value.trim() || "USD").toUpperCase() });
    D.busy = true; D.err = ""; C.draw();
    const stop = (why) => { D.busy = false; D.err = why; C.draw(); };
    try {
      if (D.addNew) for (const l of o.lines) {
        if (l.kind !== "product" || l.product_id) continue;
        const twin = o.lines.find((x) => x !== l && x.product_id && x.kind === "product" && (l.sku ? x.sku === l.sku : x.description === l.description));
        if (twin) { l.product_id = twin.product_id; continue; }
        const r = await call({ action: "product_save", workspace_id: S.ws, product_title: l.description || l.sku, variant_title: "", sku: l.sku, price: null });
        if (r?.error) return stop(r.error);
        l.product_id = r.id ?? null;
      }
      const row = { supplier, order_ref: ref, ordered_on: o.ordered_on, currency: o.currency };
      const extra = o.source_order_no ? { source: o.source, source_order_no: o.source_order_no } : {};
      let id = o.existing?.id;
      const lines = o.lines.map((l) => ({ kind: l.kind, product_id: l.product_id ?? null, description: l.product_name ?? l.description, qty: l.qty, amount: l.amount }));
      // The source columns arrive with backend/import.sql; until then, save without them.
      const withExtra = async (mk) => { let r = await mk({ ...row, ...extra }); if (r.error && /source/.test(r.error.message) && Object.keys(extra).length) r = await mk(row); return r; };
      if (id) {
        const r = await withExtra((v) => sb.from("profitist_purchases").update(v).eq("id", id)); if (r.error) return stop(r.error.message);
        const err = await replaceLines(sb, id, lines); if (err) return stop(err);
      } else {
        const base = { workspace_id: S.ws, platform: "manual", fx_to_usd: 1, ...(W()?.is_home ? { entity_id: "fur_elise" } : {}) };
        const r = await withExtra((v) => sb.from("profitist_purchases").insert({ ...v, ...base }).select("id").single()); if (r.error) return stop(r.error.message);
        id = r.data.id;
        await sb.from("profitist_journey").insert({ purchase_id: id });
        const x = await sb.from("profitist_purchase_lines").insert(lines.map((l) => ({ ...l, purchase_id: id })));
        if (x.error) return stop(x.error.message);
      }
    } catch { return stop("Network problem. Try again."); }
    Object.assign(D, { busy: false, order: null, done: `Saved ${ref || "the order"} from ${supplier}. It's under Orders.` });
    await C.load(); C.draw();
  }
  function wireRead() {
    if ($("rdPick")) $("rdPick").onclick = () => $("rdFile").click();
    if ($("rdFile")) $("rdFile").onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      if (f.size > 10e6) { D.err = "That file is over 10 MB. Try a smaller scan."; return C.draw(); }
      const type = f.type || (/\.pdf$/i.test(f.name) ? "application/pdf" : "image/jpeg");
      readDoc({ file: { data: b64(await f.arrayBuffer()), media_type: type } }, f.name);
    };
    if ($("rdPaste")) $("rdPaste").onclick = () => { D.paste = !D.paste; C.draw(); $("rdText")?.focus(); };
    if ($("rdUse")) $("rdUse").onclick = () => { const t = $("rdText").value.trim(); if (t.length < 20) { $("rdMsg").textContent = "Paste the whole order message."; return; } readDoc({ text: t }, "Pasted order"); };
    if ($("rdSave")) $("rdSave").onclick = saveDoc;
    if ($("rdDrop")) $("rdDrop").onclick = () => { Object.assign(D, { order: null, err: "", done: "" }); C.draw(); };
  }

  function wire() {
    const redraw = () => C.draw();
    wireRead();
    if ($("imT")) $("imT").onclick = (e) => { const b = e.target.closest("[data-t]"); if (!b || I.busy || D.busy) return; I.type = b.dataset.t; reset(); redraw(); };
    if ($("imTpl")) $("imTpl").onclick = () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([template(I.type)], { type: "text/csv" })); a.download = `supplyist-${I.type}-template.csv`; a.click(); URL.revokeObjectURL(a.href);
    };
    if ($("imPick")) $("imPick").onclick = () => $("imFile").click();
    if ($("imFile")) $("imFile").onchange = async (e) => {
      const file = e.target.files[0]; if (!file) return;
      try {
        if (file.size > 5e6) throw new Error("That file is over 5 MB. Split it into smaller files.");
        const rows = /\.xlsx$/i.test(file.name) ? await readXlsx(await file.arrayBuffer()) : /\.xls$/i.test(file.name) ? null : parseTable(decodeText(new Uint8Array(await file.arrayBuffer())));
        if (!rows) throw new Error("Older .xls files can't be read here. Save it as .xlsx or CSV and try again.");
        take(rows, file.name);
      } catch (err) { reset(); I.err = err.message || "We couldn't read that file."; }
      redraw();
    };
    if ($("imPaste")) $("imPaste").onclick = () => { I.paste = !I.paste; redraw(); if (I.paste) $("imText")?.focus(); };
    if ($("imUse")) $("imUse").onclick = () => { take(parseTable($("imText").value), "Pasted rows"); I.paste = false; redraw(); };
    if ($("imHead")) $("imHead").onchange = (e) => { I.header = e.target.checked; I.map = I.header ? autoMap(I.type, I.rows[0]) : I.map; check(); redraw(); };
    $("view").querySelectorAll("[data-map]").forEach((el) => el.onchange = () => {
      const k = el.dataset.map, v = el.value === "" ? null : Number(el.value);
      if (v != null) for (const o of Object.keys(I.map)) if (I.map[o] === v) delete I.map[o];
      if (v == null) delete I.map[k]; else I.map[k] = v;
      check(); redraw();
    });
    $("view").querySelectorAll("#imAgain").forEach((el) => el.onclick = () => { if (I.busy) return; reset(); redraw(); });
    if ($("imGo")) $("imGo").onclick = run;
  }

  // ---------- saving: the same writes the forms make, one item at a time ----------
  const fail = (r) => r?.error ? (typeof r.error === "string" ? r.error : r.error.message) : "";
  async function saveOne(type, d) {
    const ws = S.ws;
    if (type === "products") {
      let id = d.id;
      if (!d.fromStore) {
        const r = await call({ action: "product_save", workspace_id: ws, id: d.id || undefined, product_title: d.product_title, variant_title: d.variant_title, sku: d.sku, price: d.price });
        if (fail(r)) return fail(r);
        id = r.id ?? id;
      }
      if (d.rule && id) return fail(await sb.from("stockist_reorder_rules").upsert({ product_id: id, workspace_id: ws, ...d.rule, updated_at: new Date().toISOString() }, { onConflict: "product_id" }));
      return "";
    }
    if (type === "partners") return fail(d.id ? await sb.from("profitist_partners").update(d.row).eq("id", d.id) : await sb.from("profitist_partners").insert({ ...d.row, workspace_id: ws }));
    if (type === "orders") {
      let id = d.id;
      if (id) {
        const r = await sb.from("profitist_purchases").update(d.row).eq("id", id); if (fail(r)) return fail(r);
        return await replaceLines(sb, id, d.lines);
      } else {
        const row = { ...d.row, workspace_id: ws, platform: "manual" };
        if (W()?.is_home) row.entity_id = "fur_elise";
        const r = await sb.from("profitist_purchases").insert(row).select("id").single(); if (fail(r)) return fail(r);
        id = r.data.id;
        await sb.from("profitist_journey").insert({ purchase_id: id });
      }
      return fail(await sb.from("profitist_purchase_lines").insert(d.lines.map((l) => ({ ...l, purchase_id: id }))));
    }
    if (type === "payments") return fail(d.id ? await sb.from("stockist_payments").update(d.row).eq("id", d.id) : await sb.from("stockist_payments").insert({ ...d.row, workspace_id: ws, purchase_id: d.purchase_id }));
    if (type === "quotes") return fail(d.id ? await sb.from("stockist_quotes").update(d.row).eq("id", d.id) : await sb.from("stockist_quotes").insert({ ...d.row, workspace_id: ws }));
    return "Unknown type.";
  }
  async function run() {
    if (I.busy || !I.result) return;
    if (S.demo) { $("imProg").textContent = "In sample mode nothing is saved."; return; }
    const todo = I.result.items.filter((x) => x.action !== "skip"), spec = SPECS[I.type], failed = [];
    I.busy = true; $("imGo").disabled = true; $("imGo").textContent = "Importing…";
    let ok = 0;
    for (const [i, it] of todo.entries()) {
      $("imProg").textContent = `${i + 1} of ${todo.length}`;
      let why = "";
      try { why = await saveOne(I.type, it.data); } catch { why = "Network problem. Try again."; }
      if (why) failed.push({ title: it.title, why }); else ok++;
    }
    I.busy = false;
    I.done = { title: `${ok} ${ok === 1 ? spec.one : spec.one + "s"} imported` + (failed.length ? `, ${failed.length} not saved` : ""), failed };
    I.result = null; I.rows = [];
    await C.load(); C.draw();
  }

  return { view, wire, start };
}
export { MAX_ROWS };
