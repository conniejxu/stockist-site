// The Supplyist: sales channels on the page. The "Sales channels" card on Plan, the same list in the first run,
// and the drawers that connect a Shopify store, add a channel, upload its sales report, and manage it.
import { KINDS, kindName, whereToFind, rowLine, previewLine, kindLine, savedLine, syncLine, toCsv } from "./channels-lib.js";
import { readXlsx } from "./import-web.js";

export function installChannels(C) {
  const { S, $, esc, int, fmtDay, tip, openDrawer, closeDrawer, xBtn, canEdit, W, call } = C;
  const SAMPLE = "In sample mode nothing is connected or read. Start free with your own to add your channels.";
  const list = () => W()?.channels ?? [];
  const find = (id) => list().find((c) => c.id === id);
  // yourstore, https://yourstore.myshopify.com/admin, and Shop.YourBrand.com all end up as a bare, lowercase domain.
  const shopDomain = (v) => { let d = String(v ?? "").trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/[/?#].*$/, ""); if (d && !d.includes(".")) d += ".myshopify.com"; return d; };
  const say = (id, text, bad) => { const el = $(id); if (!el) return; el.textContent = text ?? ""; el.style.color = bad ? "var(--down)" : ""; };

  // Reads the brand's channels again, and its products and stock when something behind them changed.
  async function reload(data) {
    if (S.demo) return C.draw();
    const r = await call({ action: "channel_list", workspace_id: S.ws });
    const w = W();
    if (!r?.error && Array.isArray(r?.channels) && w) { w.channels = r.channels; w.shopify_shop = r.channels.find((c) => c.kind === "shopify" && c.status === "connected")?.shop ?? null; }
    if (data) await C.load();
    C.draw();
  }

  // ---------- the list ----------
  const row = (c, tap) => `<${tap ? "button" : "div"} class="chrow" ${tap ? `data-ch="${esc(c.id)}"` : ""}><span class="chb" aria-hidden="true">${esc(kindName(c.kind)[0])}</span>
    <span class="chn"><b>${esc(c.name || kindName(c.kind))}</b>${c.counts_stock ? ` <span class="pill up">Counts stock</span>` : ""}
    <small${c.kind === "shopify" && c.status !== "connected" ? ` style="color:var(--warn)"` : ""}>${esc(rowLine(c, fmtDay))}</small>${c.last_error ? `<small class="err">${esc(c.last_error)}</small>` : ""}</span>${tap ? `<span class="chev" aria-hidden="true">›</span>` : ""}</${tap ? "button" : "div"}>`;
  const rows = () => list().map((c) => row(c, canEdit())).join("");

  // The card on Plan: every channel, and the two ways to add one.
  function card() {
    const w = W(); if (!w || w.is_home) return "";
    const L = list(), note = S.chNote; S.chNote = null;
    return `<div class="card chs"><b>Sales channels${tip("channels")}</b>
      ${L.length ? `<div class="chl">${rows()}</div>` : `<p class="note" style="margin-top:4px">Add each place you sell. Your reorder dates use the sales from all of them, added up.</p>`}
      ${canEdit() ? `<div class="btns"><button class="btn ghost" id="chConn">Connect a Shopify store</button><button class="btn ghost" id="chAdd">Add a channel</button></div>` : ""}
      <div class="msg" id="chMsg"${note?.bad ? ` style="color:var(--down)"` : ""}>${esc(note?.text ?? "")}</div></div>`;
  }
  function wire() {
    if ($("chConn")) $("chConn").onclick = () => openConnect();
    if ($("chAdd")) $("chAdd").onclick = () => openAdd();
    $("view").querySelectorAll("[data-ch]").forEach((el) => el.onclick = () => openChannel(el.dataset.ch));
  }

  // ---------- connect a Shopify store (works again for a second or third store) ----------
  async function connect(raw, msgId, btn) {
    const shop = shopDomain(raw);
    if (!shop) return say(msgId, "Type your store's address, like yourstore.myshopify.com.", true);
    if (S.demo) return say(msgId, SAMPLE);
    btn.disabled = true; say(msgId, "One moment…");
    const r = await call({ action: "shopify_connect", workspace_id: S.ws, shop, platform: "web" });
    if (!r?.error && /^https:\/\//.test(r?.url ?? "")) { location.href = r.url; return; }
    btn.disabled = false;
    say(msgId, String(r?.error || "That didn't work just now. Try again in a moment."), true);
  }
  function openConnect() {
    const stores = list().filter((c) => c.kind === "shopify");
    openDrawer(`<div class="evtop"><div><h3>Connect a <i>Shopify store</i></h3></div>${xBtn}</div>
      <p class="note">Each store you connect brings in its products, stock counts, and sales, and keeps them in sync. Run more than one store? Connect each one. Products match across stores by SKU.</p>
      <label class="f">Your store's address<input id="cnShop" placeholder="yourstore.myshopify.com" autocapitalize="off" autocomplete="off" spellcheck="false"></label>
      <div class="btns"><button class="btn" id="cnGo">Connect a Shopify store</button></div><div class="msg" id="cnMsg"></div>
      ${stores.length ? `<h4>${stores.length === 1 ? "Connected store" : "Connected stores"}</h4><div class="chl">${stores.map((c) => row(c, false)).join("")}</div>` : ""}`);
    $("cnGo").onclick = () => connect($("cnShop").value, "cnMsg", $("cnGo"));
    $("cnShop").onkeydown = (e) => { if (e.key === "Enter") $("cnGo").click(); };
    $("cnShop").focus();
  }

  // ---------- add Etsy, Amazon, Faire, TikTok Shop, wholesale, or another channel ----------
  async function add(kind, name) {
    if (S.demo) {
      const c = { id: "demo-" + Date.now(), kind, name: name || kindName(kind), status: "report", counts_stock: false, stats: {} };
      W().channels = [...list(), c];
      return { channel: c };
    }
    const r = await call({ action: "channel_add", workspace_id: S.ws, kind, ...(name ? { name } : {}) });
    if (!r?.error) await reload(false);
    return r ?? { error: "That didn't work just now. Try again in a moment." };
  }
  function openAdd() {
    let kind = "etsy";
    const drawIt = () => {
      const name = $("adName")?.value ?? "";
      openDrawer(`<div class="evtop"><div><h3>Add a <i>channel</i></h3></div>${xBtn}</div>
        <p class="note">Pick where you sell. Then upload that channel's sales report, and its sales count toward your reorder dates.${tip("reports")}</p>
        <div class="seg" id="adK">${KINDS.map(([k, l]) => `<button data-k="${k}" class="${k === kind ? "on" : ""}">${l}</button>`).join("")}</div>
        <label class="f">Name, if you'd like your own<input id="adName" maxlength="60" placeholder="${esc(kindName(kind))}" value="${esc(name)}"></label>
        <p class="note">${esc(whereToFind(kind))}</p>
        <div class="btns"><button class="btn" id="adGo">Add ${esc(kindName(kind))}</button></div><div class="msg" id="adMsg"></div>`);
      $("adK").onclick = (e) => { const b = e.target.closest("[data-k]"); if (!b) return; kind = b.dataset.k; drawIt(); };
      $("adGo").onclick = async () => {
        $("adGo").disabled = true;
        const r = await add(kind, $("adName").value.trim());
        if (r.error || !r.channel?.id) { $("adGo").disabled = false; return say("adMsg", r.error || "The channel didn't come back. Try again.", true); }
        C.draw(); openChannel(r.channel.id);
      };
    };
    drawIt();
  }

  // ---------- one channel: sync it or upload its report, rename it, count its stock, or remove it ----------
  function openChannel(id) {
    const R = { text: "", name: "", preview: null, days: 30, busy: false, msg: "", bad: false };
    const fail = (r) => { R.msg = String(r?.error || "That didn't work just now. Try again in a moment."); R.bad = true; };
    const drawIt = () => {
      const c = find(id);
      if (!c) return closeDrawer();
      const shopify = c.kind === "shopify", p = R.preview;
      const report = p ? `<div class="item"><b>${esc(R.name)}</b><div id="rpHead">${esc(previewLine(p, fmtDay))}</div>
          ${p.needs_days ? `<label class="f">How many days does this report cover?<select id="rpDays">${[7, 30, 60, 90].map((d) => `<option value="${d}" ${d === R.days ? "selected" : ""}>${d} days</option>`).join("")}</select></label><small>This report has no dates, so we use the days you pick to work out how fast each product sells.</small>` : `<small>${esc(kindLine(p.kind))}</small>`}</div>
          ${(p.sample ?? []).length ? `<div class="tw"><table class="rt"><tr><th>Product</th><th>SKU</th>${p.kind !== "stock" ? `<th class="num">Sold</th><th class="num">A month</th>` : ""}${p.kind !== "sales" ? `<th class="num">In stock</th>` : ""}</tr>${p.sample.slice(0, 8).map((l) => `<tr><td>${esc(l.title || l.sku)}${l.variant ? `<small>${esc(l.variant)}</small>` : ""}</td><td>${esc(l.sku ?? "")}</td>${p.kind !== "stock" ? `<td class="num" data-l="Sold">${l.units == null ? "" : int(l.units)}</td><td class="num" data-l="A month">${l.monthly == null ? "" : Math.round(l.monthly * 10) / 10}</td>` : ""}${p.kind !== "sales" ? `<td class="num" data-l="In stock">${l.on_hand == null ? "" : int(l.on_hand)}</td>` : ""}</tr>`).join("")}</table></div>` : ""}
          ${p.products > (p.sample ?? []).length && (p.sample ?? []).length ? `<p class="note">And ${p.products - Math.min(8, p.sample.length)} more.</p>` : ""}
          ${p.skipped > 0 ? `<p class="note" style="color:var(--warn)">${p.skipped} ${p.skipped === 1 ? "row was" : "rows were"} left out, with no SKU, name, or quantity to read.</p>` : ""}
          <div class="btns"><button class="btn" id="rpSave" ${R.busy ? "disabled" : ""}>${R.busy ? "Saving…" : "Save this report"}</button><button class="btn ghost" id="rpPick" ${R.busy ? "disabled" : ""}>Choose another file</button></div>`
        : `<p class="note">${esc(whereToFind(c.kind))}</p>
          <div class="btns"><button class="btn" id="rpPick" ${R.busy ? "disabled" : ""}>${R.busy ? "Reading…" : "Choose a file"}</button></div>
          <p class="note">CSV, TSV, TXT, or Excel. You see what we read before anything is saved, and a newer report replaces the last one for this channel.</p>`;
      openDrawer(`<div class="evtop"><div><h3>${esc(kindName(c.kind))} <i>${shopify ? "store" : "channel"}</i></h3></div>${xBtn}</div>
        <div class="chl one">${row(c, false)}</div>
        ${shopify ? (c.status === "connected"
          ? `<div class="btns"><button class="btn" id="chSync" ${R.busy ? "disabled" : ""}>${R.busy ? "Syncing…" : "Sync now"}</button></div><p class="note">The store syncs on its own through the day. Sync now brings in its products, stock, and orders right away.</p>`
          : `<div class="btns"><button class="btn" id="chAgain">Connect it again</button></div><p class="note">This store stopped syncing. Connect it again and it picks up where it left off.</p>`)
          : `<h4>Upload a sales report${tip("reports")}</h4>${report}<input type="file" id="rpFile" accept=".csv,.tsv,.txt,.xlsx,text/csv,text/plain" class="hide">`}
        <div class="msg" id="chOne"${R.bad ? ` style="color:var(--down)"` : ""}>${esc(R.msg)}</div>
        <h4>Name</h4><input id="chName" maxlength="60" value="${esc(c.name ?? "")}" aria-label="Channel name"><div class="btns"><button class="btn ghost" id="chRename">Save name</button></div>
        <label class="f chk1"><input type="checkbox" id="chStock" ${c.counts_stock ? "checked" : ""}><span>Count this channel's stock${tip("count_stock")}</span></label>
        <p class="note">In stock is the total across the channels you count. Turn this on when this channel holds units of its own.</p>
        <div class="btns del"><button class="btn ghost danger" id="chDel">Remove this channel</button></div>`);
      wireIt(c);
    };
    const run = async (work) => { R.busy = true; R.msg = ""; R.bad = false; drawIt(); await work(); R.busy = false; drawIt(); };
    const preview = async (days) => {
      if (S.demo) { R.preview = null; R.msg = SAMPLE; R.bad = false; return; }
      const r = await call({ action: "channel_report", workspace_id: S.ws, channel_id: id, text: R.text, dry: true, ...(days ? { days } : {}) });
      if (r?.error || !r) { R.preview = null; return fail(r); }
      R.preview = r;
    };
    const wireIt = (c) => {
      if ($("chSync")) $("chSync").onclick = () => run(async () => {
        if (S.demo) { R.msg = SAMPLE; return; }
        const r = await call({ action: "channel_sync", workspace_id: S.ws, channel_id: id });
        if (r?.error || !r) return fail(r);
        R.msg = syncLine(r); await reload(true);
      });
      if ($("chAgain")) $("chAgain").onclick = () => connect(c.shop || c.name, "chOne", $("chAgain"));
      if ($("rpPick")) $("rpPick").onclick = () => $("rpFile").click();
      if ($("rpFile")) $("rpFile").onchange = async (e) => {
        const f = e.target.files[0]; if (!f) return;
        if (f.size > 5e6) { R.msg = "That file is over 5 MB. Export a shorter date range and try again."; R.bad = true; return drawIt(); }
        try { R.text = /\.xlsx$/i.test(f.name) ? toCsv(await readXlsx(await f.arrayBuffer())) : await f.text(); }
        catch (err) { R.msg = String(err?.message || "We couldn't read that file. Save it as CSV and try again."); R.bad = true; return drawIt(); }
        if (!R.text.trim()) { R.msg = "That file is empty."; R.bad = true; return drawIt(); }
        R.name = f.name; R.preview = null;
        run(() => preview());
      };
      if ($("rpDays")) $("rpDays").onchange = () => { R.days = Number($("rpDays").value) || 30; };
      if ($("rpSave")) $("rpSave").onclick = () => run(async () => {
        const days = R.preview?.needs_days ? R.days : null;
        const r = await call({ action: "channel_report", workspace_id: S.ws, channel_id: id, text: R.text, ...(days ? { days } : {}) });
        if (r?.error || !r) return fail(r);
        R.msg = savedLine(r, fmtDay); R.preview = null; R.text = "";
        await reload(true);
      });
      $("chRename").onclick = () => {
        const name = $("chName").value.trim(); if (!name || name === c.name) return;
        run(async () => {
          if (S.demo) { c.name = name; R.msg = "Saved."; return C.draw(); }
          const r = await call({ action: "channel_update", workspace_id: S.ws, channel_id: id, name });
          if (r?.error || !r) return fail(r);
          R.msg = "Saved."; await reload(false);
        });
      };
      $("chStock").onchange = () => {
        const on = $("chStock").checked;
        run(async () => {
          if (S.demo) { c.counts_stock = on; return C.draw(); }
          const r = await call({ action: "channel_update", workspace_id: S.ws, channel_id: id, counts_stock: on });
          if (r?.error || !r) return fail(r);
          R.msg = on ? "This channel's stock now counts." : "This channel's stock no longer counts."; await reload(true);
        });
      };
      $("chDel").onclick = async () => {
        if (!confirm(`Remove ${c.name || kindName(c.kind)}? Its sales stop counting. Your products stay.`)) return;
        if (S.demo) { W().channels = list().filter((x) => x.id !== id); closeDrawer(); return C.draw(); }
        $("chDel").disabled = true;
        const r = await call({ action: "channel_remove", workspace_id: S.ws, channel_id: id });
        if (r?.error || !r) { fail(r); return drawIt(); }
        closeDrawer(); await reload(true);
      };
    };
    drawIt();
  }

  // ---------- a store installed from Shopify's side lands with a code: the owner picks the brand it joins ----------
  function openClaim(code, shop) {
    const mine = S.wss.filter((w) => ["owner", "admin"].includes(w.role) && !w.is_home);
    if (!mine.length) { S.chNote = { text: "Name a brand first, then connect your store from Plan.", bad: true }; return C.draw(); }
    openDrawer(`<div class="evtop"><div><h3>Add your <i>store</i></h3><div class="evsum">${esc(shop)}</div></div>${xBtn}</div>
      <p class="note">Which brand does this Shopify store belong to? Its products, stock counts, and sales come in there.</p>
      <label class="f">Brand<select id="clWs">${mine.map((w) => `<option value="${esc(w.id)}" ${w.id === S.ws ? "selected" : ""}>${esc(w.name)}</option>`).join("")}</select></label>
      <div class="btns"><button class="btn" id="clGo">Add this store</button></div><div class="msg" id="clMsg"></div>`);
    $("clGo").onclick = async () => {
      const ws = $("clWs").value; $("clGo").disabled = true; say("clMsg", "One moment…");
      const r = await call({ action: "shopify_claim", workspace_id: ws, code });
      if (r?.error || !r) { $("clGo").disabled = false; return say("clMsg", String(r?.error || "That didn't work just now. Try again in a moment."), true); }
      closeDrawer();
      S.chNote = { text: `Connected ${shop}. Its products, stock, and sales are coming in.` };
      await C.switchBrand(ws);
    };
  }

  // The first run's "Where do you sell?" step.
  function firstRun(st) {
    const L = list(), done = L.length > 0 || st?.store === "export";
    return `<h2 class="sec">Where do you <i>sell?</i></h2><p class="sub">Connect your Shopify store, and add Etsy, Amazon, Faire, or anywhere else you sell. Add as many as you have. Your reorder dates use the sales from all of them.${tip("channels")}</p>
      ${L.length ? `<div class="chl">${rows()}</div>` : st?.store === "export" ? `<div class="item">Your Shopify export is in.</div>` : ""}
      <label class="f">Your store's address<input id="frShop" placeholder="yourstore.myshopify.com" autocapitalize="off" autocomplete="off" spellcheck="false" value="${esc(S.frShop ?? "")}"></label>
      <div class="btns"><button class="btn${done ? " ghost" : ""}" id="frConn">${L.some((c) => c.kind === "shopify") ? "Connect another Shopify store" : "Connect a Shopify store"}</button><button class="btn ghost" id="frAddCh">Add Etsy, Amazon, Faire, or another channel</button>${done ? "" : `<button class="btn ghost" id="frExport">Use a Shopify export instead</button>`}</div>
      <div class="msg" id="frMsg"${S.frErr ? ` style="color:var(--down)"` : ""}>${esc(S.frErr ?? "")}</div>
      <p class="note">Etsy, Amazon, Faire, and the rest work from the sales report each one lets you download. You see what we read before anything is saved.</p>
      ${done ? `<div class="btns"><button class="btn" id="frNext">Next</button></div>` : ""}`;
  }
  function wireFirstRun() {
    if ($("frConn")) $("frConn").onclick = () => { S.frShop = shopDomain($("frShop").value); $("frShop").value = S.frShop; connect(S.frShop, "frMsg", $("frConn")); };
    if ($("frShop")) $("frShop").onkeydown = (e) => { if (e.key === "Enter") $("frConn").click(); };
    if ($("frAddCh")) $("frAddCh").onclick = () => openAdd();
    $("view").querySelectorAll("[data-ch]").forEach((el) => el.onclick = () => openChannel(el.dataset.ch));
  }

  const sample = (addDays, today) => [
    { id: "c1", kind: "shopify", name: "claudiaspetco", shop: "claudiaspetco.myshopify.com", status: "connected", counts_stock: true, last_ok_at: new Date(Date.now() - 5 * 60e3).toISOString(), stats: { variants: 4 } },
    { id: "c2", kind: "etsy", name: "Etsy", status: "report", counts_stock: false, stats: { products: 3, from: addDays(today, -29), to: addDays(today, -1) } },
    { id: "c3", kind: "faire", name: "Faire", status: "report", counts_stock: false, stats: {} },
  ];

  return { card, wire, list, openChannel, openAdd, openConnect, openClaim, firstRun, wireFirstRun, sample, reload };
}
