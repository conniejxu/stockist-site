// The Supplyist web app (thesupplyist.app/app/). Same tables as the Stock journey in The Profitist, scoped by brand workspace.
// Reads with the signed-in user's session (RLS does the scoping); a few writes go through the `stockist` function.
const { createClient } = window.supabase; // local copy, vendor/supabase-2.45.4.js
import { STAGES, MODES, spreadLanded, dutyEstimate, compareShippers, reorder, leadTime, threePL } from "./journey-lib.js";
import { install } from "./scope-web.js";
import { installImport } from "./import-web.js";
import { installChannels } from "./channels-web.js";
import { installDatePicks } from "./datepicks.js";
import { shopifyReturn, stripReturn } from "./channels-lib.js";
import { replaceLines, isHidden, shownProducts, hiddenProducts, stockedProducts, pickerProducts, canDeleteLayer, cleanEmail, emailProblem, emailError } from "./manage-lib.js";
// Plan prices: one constant, kept in prices.js so the home page's pricing section reads the same numbers.
import { PRICES, PLAN_LINES, TRACKING_LIVE, price, yearlySavingPercent } from "./prices.js";

const SB = "https://bkrhwgffmqufqlpgsssj.supabase.co", KEY = "sb_publishable_-LWGYK6tH8J8PkJgu-_YEw_-Fl0L4aG";
const FN = SB + "/functions/v1/stockist";
const BILLING_FN = SB + "/functions/v1/supplyist-stripe";
const VERSION = "1.3";
const sb = createClient(SB, KEY, { auth: { persistSession: true, storageKey: "stockist.auth" } });

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const usd = (n, d = 0) => (n < 0 ? "−" : "") + "$" + Math.abs(Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const int = (n) => Math.round(Number(n) || 0).toLocaleString("en-US");
const pct = (x) => (Math.round(Number(x) * 1000) / 10) + "%";
const today = () => new Intl.DateTimeFormat("en-CA").format(new Date());
const addDays = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const fmtDay = (d) => d ? new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: d.slice(0, 4) === today().slice(0, 4) ? undefined : "numeric", timeZone: "UTC" }) : "";
const STAGE = Object.fromEntries(STAGES);
const OPEN = ["production", "ready", "in_transit", "at_port"];
const PKIND = { factory: "Factory", trading_company: "Trading company", agent: "Sourcing agent", forwarder: "Freight forwarder", broker: "Customs broker", "3pl": "3PL or warehouse", other: "Other" };
const PLAN_NAME = { free: "Free", starter: "Starter", growth: "Growth", pro: "Pro" };

// ---------- info tips: every other app we name, and every term a new brand may not know ----------
// "Tap" on a phone or tablet, "Click" with a mouse, the same way the iPhone and Mac apps word it.
const TAP = matchMedia("(hover: none)").matches ? "Tap" : "Click";
globalThis.TAP = TAP;
const TIPS = {
  pace: ["Sales pace", "How many you sell a month. For a connected store we look at up to 90 days, count the last four weeks double so a recent change shows sooner, and leave out days you were sold out, since those say nothing about demand. For report channels and typed numbers it's the plain average."],
  forecast: ["How the forecast did", "At the start of each month we note what we expect each product to sell. When the month ends we compare that with what sold, so you can see how far to trust the numbers."],
  channels: ["Sales channels", "Each place you sell. A Shopify store syncs on its own, and you can connect more than one. For Etsy, Amazon, and Faire, upload a sales report whenever you like."],
  reports: ["Sales reports", "For Etsy, Amazon, and Faire, upload a sales report whenever you like. A newer report replaces the last one for that channel."],
  count_stock: ["Counting stock", "Turn this on for a channel that holds stock of its own, like Amazon FBA. In stock is the total across the channels you count. Leave it off when the units are already counted in another channel."],
  alibaba: ["Alibaba orders", "Alibaba doesn't let apps read your orders. Upload the Trade Assurance order PDF, a screenshot of the order page, or paste the order email, and we read it into a draft for you to check."],
  score: ["Supplier score", "Out of 100, from quality checks passed, defect rate, shipping on time, and sample ratings. Blank until there is something to score."],
  profitist: ["The Profitist", "Our money and business dashboard. If you use it, your orders here are the same ones in its Stock journey tab, kept in sync."],
  landed: ["Landed cost", "What one unit cost by the time it reached you: the factory price plus freight, duties, and fees, spread across the order."],
  hts: ["HTS code", "The 10-digit code US Customs uses to set a product's duty rate. Your customs broker can confirm the right one."],
  s301: ["Section 301", "Extra US duties on many goods made in China, grouped into lists. Each list adds its own rate on top of the base rate."],
  layers: ["Duty layers", "Extra duties that stack on top of the base rate and change with trade news. Each one shows the date we last checked it."],
  lcl: ["LCL", "Less than container load: your cartons share a sea container with other shippers' goods. Cheaper for small orders, a little slower."],
  fcl: ["FCL", "Full container load: you book a whole sea container. Best per unit once an order fills most of one."],
  "3pl": ["3PL", "A third-party logistics warehouse that stores your stock and packs orders for you, for a fee per order and per month."],
  lfd: ["Last free day", "The last day you can pick a container up at the port before storage fees start."],
  scac: ["Shipping line code", "A 4-letter code for the ocean carrier, such as MAEU for Maersk or COSU for COSCO. It's on your booking and bill of lading."],
  bol: ["Bill of lading", "The shipping line's receipt for your goods. Its number tracks the whole shipment."],
  supplier_link: ["Supplier link", "A private link your factory opens with no sign-in. They can mark the order ready or shipped and add carton sizes and tracking. They never see your costs."],
  open: ["Open orders", "Orders still being made or on the way. Once an order is selling or sold out, it no longer counts toward your plan."],
  team: ["Team seats", "On Pro, teammates or a sourcing agent can sign in to follow orders and add updates. Only owners and admins see and edit costs."],
  hidden: ["Hidden products", "Products you no longer sell. They stay off Stock and the product pickers, past orders and costs keep them, and you can show one again any time."],
  estimate: ["Estimate", "Until every freight, duty, and fee bill is in, landed cost uses what's known so far. Mark the bills in to make it final."],
};
const tip = (k) => `<button class="tip" data-tip="${k}" aria-label="What is ${esc(TIPS[k]?.[0] ?? k)}?">i</button>`;
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-tip]"), pop = $("tipPop");
  if (!t) { pop.classList.add("hide"); return; }
  e.stopPropagation(); e.preventDefault();
  const [h, body] = TIPS[t.dataset.tip] ?? ["", ""];
  pop.innerHTML = `<b>${esc(h)}</b>${esc(body)}`; pop.classList.remove("hide");
  const r = t.getBoundingClientRect(), w = Math.min(300, innerWidth - 24);
  pop.style.left = Math.max(12, Math.min(innerWidth - w - 12, r.left - 20)) + "px";
  pop.style.top = (r.bottom + 8 + pop.offsetHeight > innerHeight ? r.top - pop.offsetHeight - 8 : r.bottom + 8) + "px";
}, true);

// ---------- state ----------
const S = { demo: false, user: null, wss: [], ws: null, view: localStorage.getItem("st.view") || "orders", loaded: false, period: "monthly", paid: false, firstRun: 0, imFrom: "settings", last: {},
  prods: [], purch: [], plines: [], j: [], ev: [], links: [], partners: [], quotes: [], hts: [], layers: [], sales: [], members: [], invites: [] };
const W = () => S.wss.find((w) => w.id === S.ws) ?? null;
const canEdit = () => S.demo || ["owner", "admin"].includes(W()?.role);
// Team role: follows orders and adds updates. The database hides costs, payments, bills, and quotes from them, so we don't ask.
const isTeam = () => !S.demo && W()?.role === "team";
const TEAM_HIDDEN = ["sourcing", "wholesale", "cash", "ship", "duties", "import"];
const show = (id) => { for (const x of ["welcome", "signin", "mfa", "bye", "newws", "app"]) $(x).classList.toggle("hide", x !== id); };

async function call(body) {
  const { data: { session } } = await sb.auth.getSession();
  return fetch(FN, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + (session?.access_token ?? "") }, body: JSON.stringify(body) })
    .then((r) => r.json()).catch(() => ({ error: "Network problem. Try again." }));
}

// Checkout and the billing portal (Stripe), through the supplyist-stripe function. The plan itself only ever changes on the server.
async function billing(body) {
  const { data: { session } } = await sb.auth.getSession();
  return fetch(BILLING_FN, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + (session?.access_token ?? "") }, body: JSON.stringify(body) })
    .then((r) => r.json().catch(() => ({ error: "That didn't work just now. Try again in a moment." }))).catch(() => ({ error: "Network problem. Try again." }));
}
// Reads each brand's plan again, after checkout or a visit to the billing portal.
async function refreshMe() {
  const r = await call({ action: "me" });
  if (!r.error && r.workspaces?.length) { S.wss = r.workspaces; drawShell(); if (S.view === "settings") draw(); }
}
// Back from checkout at #plan?paid=1: open the Plan tab, say thanks, and read the plan again a few times while it updates.
function planReturn() {
  if (!location.hash.startsWith("#plan")) return;
  S.view = "settings"; localStorage.setItem("st.view", "settings");
  if (/[?&]paid=1/.test(location.hash)) { S.paid = true; for (const ms of [4000, 10000, 20000]) setTimeout(refreshMe, ms); }
  history.replaceState(null, "", location.pathname + location.search);
}

// ---------- boot ----------
async function boot() {
  // Coming back from Shopify's sign-in: keep what it said through our own sign-in, and take it off the address.
  const back = shopifyReturn(location.search);
  if (back) { sessionStorage.setItem("st.shopify", JSON.stringify(back)); history.replaceState(null, "", location.pathname + stripReturn(location.search) + location.hash); }
  if (new URLSearchParams(location.search).has("demo")) return startDemo();
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { show(localStorage.getItem("st.seen") ? "signin" : "welcome"); localStorage.setItem("st.seen", "1"); return; }
  S.user = session.user;
  await afterSignIn();
}
// Two-step sign-in: an account with a verified authenticator needs its code (aal2) before any data loads.
async function needsMfa() {
  const { data, error } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  return !error && data?.nextLevel === "aal2" && data.currentLevel !== "aal2";
}
async function verifyTotp(code) {
  const { data, error } = await sb.auth.mfa.listFactors();
  if (error) return error.message;
  const f = (data?.totp ?? []).find((x) => x.status === "verified");
  if (!f) return "We couldn't find your authenticator. Sign in again.";
  const r = await sb.auth.mfa.challengeAndVerify({ factorId: f.id, code: String(code).trim() });
  return r.error ? "That code didn't work. Check your authenticator and try again." : null;
}
async function afterSignIn() {
  if (await needsMfa()) { show("mfa"); $("mfaMsg").textContent = ""; $("mfaCode").value = ""; $("mfaCode").focus(); return; }
  const r = await call({ action: "me" });
  if (r.error) { show("signin"); $("siMsg").textContent = r.error; return; }
  S.wss = r.workspaces ?? [];
  if (!S.wss.length) { show("newws"); return; }
  S.ws = S.wss.some((w) => w.id === localStorage.getItem("st.ws")) ? localStorage.getItem("st.ws") : (S.wss.find((w) => w.is_home) ?? S.wss[0]).id;
  planReturn();
  // A brand named a moment ago starts with the three guided steps.
  if (S.newWs && S.newWs === S.ws) { setupSet({}); S.firstRun = 1; S.frErr = ""; S.view = "orders"; }
  S.newWs = null;
  const back = (() => { try { return JSON.parse(sessionStorage.getItem("st.shopify") ?? "null"); } catch { return null; } })();
  sessionStorage.removeItem("st.shopify");
  if (back && !S.firstRun) { S.view = "settings"; localStorage.setItem("st.view", "settings"); }
  if (back?.kind === "connected") { const t = `Connected ${back.shop || "your store"}. Its products, stock, and sales are coming in.`; if (S.firstRun) S.frErr = ""; S.chNote = { text: t }; }
  if (back?.kind === "error") { if (S.firstRun) S.frErr = back.msg; else S.chNote = { text: back.msg, bad: true }; }
  show("app"); drawShell(); await load(); draw(); whatsNew();
  if (back?.kind === "claim") CH.openClaim(back.code, back.shop);
}

$("goSignin").onclick = $("goSignin2").onclick = () => show("signin");
$("goDemo").onclick = () => startDemo();
$("demoExit").onclick = () => { S.demo = false; S.firstRun = 0; history.replaceState(null, "", location.pathname); show("signin"); };
// Email and password, the same choice the iPhone app offers. The emailed code stays the default and starts new accounts.
let usePw = false;
const CODE_LEDE = $("siLede").textContent;
$("usePw").onclick = () => {
  usePw = !usePw;
  $("pw").classList.toggle("hide", !usePw);
  $("sendCode").textContent = usePw ? "Sign in" : "Send a code";
  $("usePw").textContent = usePw ? "Use an email code instead" : "Use a password instead";
  $("siLede").textContent = usePw ? "Sign in with your email and your password." : CODE_LEDE;
  $("siMsg").textContent = "";
  (usePw ? $("pw") : $("em")).focus();
};
$("pw").onkeydown = (e) => { if (e.key === "Enter") $("sendCode").click(); };
$("sendCode").onclick = async () => {
  const em = $("em").value.trim(); if (!em) return;
  if (usePw) {
    const pw = $("pw").value; if (!pw) return $("pw").focus();
    $("sendCode").disabled = true; $("siMsg").textContent = "Signing in…";
    const { data, error } = await sb.auth.signInWithPassword({ email: em, password: pw });
    $("sendCode").disabled = false;
    if (error) return $("siMsg").textContent = "That email and password didn't match. Try again, or use an email code instead.";
    $("siMsg").textContent = ""; S.user = data.user; return afterSignIn();
  }
  $("sendCode").disabled = true; $("siMsg").textContent = "Sending…";
  const { error } = await sb.auth.signInWithOtp({ email: em, options: { shouldCreateUser: true, emailRedirectTo: "https://thesupplyist.app/app/" } });
  $("sendCode").disabled = false;
  if (error) return $("siMsg").textContent = error.message;
  $("siEmail").classList.add("hide"); $("siCode").classList.remove("hide"); $("siMsg").textContent = `Check ${em} for a 6-digit code.`; $("code").focus();
};
$("verify").onclick = async () => {
  $("verify").disabled = true;
  const { data, error } = await sb.auth.verifyOtp({ email: $("em").value.trim(), token: $("code").value.trim(), type: "email" });
  $("verify").disabled = false;
  if (error) return $("siMsg").textContent = "That code didn't work. Check it, or send a new one.";
  S.user = data.user; await afterSignIn();
};
$("mfaGo").onclick = async () => {
  const code = $("mfaCode").value.trim(); if (!/^\d{6}$/.test(code)) return $("mfaMsg").textContent = "Enter the 6 digits from your authenticator.";
  $("mfaGo").disabled = true; $("mfaMsg").textContent = "Checking…";
  const err = await verifyTotp(code);
  $("mfaGo").disabled = false;
  if (err) return $("mfaMsg").textContent = err;
  $("mfaMsg").textContent = ""; await afterSignIn();
};
$("mfaCode").onkeydown = (e) => { if (e.key === "Enter") $("mfaGo").click(); };
$("mfaOut").onclick = async () => { await sb.auth.signOut({ scope: "local" }); location.reload(); };
$("back").onclick = () => { $("siCode").classList.add("hide"); $("siEmail").classList.remove("hide"); $("siMsg").textContent = ""; };
$("wsMake").onclick = async () => {
  $("wsMake").disabled = true; $("wsMsg").textContent = "";
  const r = await call({ action: "workspace_create", name: $("wsName").value });
  $("wsMake").disabled = false;
  if (r.error) return $("wsMsg").textContent = r.error;
  localStorage.setItem("st.ws", r.id); S.newWs = r.id; await afterSignIn();
};

// ---------- shell ----------
// Four tabs, each with its sub-sections. S.view is always the leaf view, so a view saved before the four tabs
// (stock, sourcing, wholesale, cash, products, duties, ship, pl, people, import, settings) still opens in its new place.
const TOOLS = [["cash", "Cash ahead"], ["duties", "Duties"], ["ship", "Shipping compare"], ["pl", "3PL check"]];
const NAV = [
  ["orders", "Orders", [["orders", "Orders"]]],
  ["stock", "Stock", [["stock", "Reorders"], ["products", "Products"], ["wholesale", "Sales"]]],
  ["suppliers", "Suppliers", [["people", "Partners"], ["sourcing", "Quotes and samples"], ["qc", "Quality checks"]]],
  ["plan", "Plan", [["settings", "Plan and settings"], ["tools", "Tools"]]],
];
const VIEWS = ["orders", "stock", "products", "wholesale", "people", "sourcing", "qc", "cash", "duties", "ship", "pl", "settings", "import"];
const isTool = (v) => TOOLS.some(([k]) => k === v);
const allowed = (v) => !(isTeam() && TEAM_HIDDEN.includes(v));
const tools = () => TOOLS.filter(([k]) => allowed(k));
// The sub-section a view sits under. The four tools share one, and Import sits under wherever it was opened from.
const IMHOME = { orders: "orders", products: "products" };
const subOf = (v) => isTool(v) ? "tools" : v === "import" ? (IMHOME[S.imFrom] ?? "settings") : v;
const tabOf = (v) => (NAV.find(([, , subs]) => subs.some(([k]) => k === subOf(v))) ?? NAV[0])[0];
const subsOf = (tab) => NAV.find(([k]) => k === tab)[2].filter(([k]) => k === "tools" ? tools().length : allowed(k));
function go(v) {
  if (v === "tools") v = isTool(S.last.tools) && allowed(S.last.tools) ? S.last.tools : tools()[0]?.[0] ?? "settings";
  S.view = v; localStorage.setItem("st.view", v);
  if (v !== "import") S.last[tabOf(v)] = v;
  if (isTool(v)) S.last.tools = v;
  drawShell(); draw();
}
function openImport(from, type, only) { S.imFrom = from; IM.start(type, only); go("import"); }
function subNav() {
  const subs = subsOf(tabOf(S.view)), cur = subOf(S.view), seg = (id, list, on) => `<div class="seg sub" id="${id}">${list.map(([k, v]) => `<button data-sub="${k}" class="${on === k ? "on" : ""}">${v}</button>`).join("")}</div>`;
  return (subs.length > 1 && !S.firstRun ? seg("subs", subs, cur) : "") + (isTool(S.view) && tools().length > 1 ? seg("subs2", tools(), S.view) : "")
    + (S.view === "import" ? `<p class="note" style="margin:0 0 6px"><button class="link" id="imBack">Back to ${S.firstRun ? "setup" : { orders: "Orders", products: "Products" }[S.imFrom] ?? "Plan and settings"}</button></p>` : "");
}
function wireNav() {
  for (const id of ["subs", "subs2"]) if ($(id)) $(id).onclick = (e) => { const b = e.target.closest("[data-sub]"); if (b) go(b.dataset.sub); };
  if ($("imBack")) $("imBack").onclick = () => { if (S.firstRun) { S.view = "orders"; draw(); return; } go(IMHOME[S.imFrom] ?? "settings"); };
  if ($("suHide")) $("suHide").onclick = () => { setupSet({ dismissed: true }); draw(); };
  $("view").querySelectorAll("[data-step]").forEach((el) => el.onclick = () => frStep(+el.dataset.step));
}
function drawShell() {
  $("demoBar").classList.toggle("hide", !S.demo);
  $("wsPick").innerHTML = S.wss.map((w) => `<option value="${esc(w.id)}" ${w.id === S.ws ? "selected" : ""}>${esc(w.name)}</option>`).join("") + (S.demo ? "" : `<option value="__new">Add a brand…</option>`);
  $("wsPick").onchange = async (e) => {
    if (e.target.value === "__new") {
      // Free, Starter, and Growth run one brand. With Pro on any brand you own, you can add more, and Pro covers them all.
      const owned = S.wss.filter((w) => w.role === "owner");
      if (owned.length && !owned.some((w) => w.plan === "pro")) {
        e.target.value = S.ws;
        openDrawer(`<div class="evtop"><div><h3>All your brands, <i>one plan</i></h3><div class="evsum">Running more than one brand comes with Pro, which covers all your brands. ${esc(W()?.name ?? "Your brand")} is on the ${PLAN_NAME[W()?.plan] ?? "Free"} plan.</div></div>${xBtn}</div><div class="btns"><button class="btn" id="toPro">See Pro</button></div>`);
        $("toPro").onclick = () => { closeDrawer(); go("settings"); };
        return;
      }
      $("wsName").value = ""; show("newws"); return;
    }
    S.ws = e.target.value; localStorage.setItem("st.ws", S.ws); drawShell(); $("view").innerHTML = `<div class="empty">Loading…</div>`; await load(); draw();
  };
  const w = W();
  $("planPill").className = "pill " + (w?.plan === "free" ? "" : "kraft");
  $("planPill").textContent = PLAN_NAME[w?.plan] ?? "Free";
  if (!VIEWS.includes(S.view) || !allowed(S.view)) S.view = "orders";
  const tab = tabOf(S.view);
  $("tabs").innerHTML = NAV.map(([k, v]) => `<button data-v="${k}" class="${tab === k ? "on" : ""}">${v}</button>`).join("");
  $("tabs").onclick = (e) => { const b = e.target.closest("[data-v]"); if (!b) return; const t = b.dataset.v, was = S.last[t]; go(was && allowed(was) && tabOf(was) === t ? was : subsOf(t)[0][0]); };
}

// ---------- data ----------
const pageAll = async (mk) => { const out = []; for (let from = 0; ; from += 1000) { const { data, error } = await mk().range(from, from + 999); if (error) throw error; out.push(...(data ?? [])); if (!data || data.length < 1000) return out; } };
async function load() {
  if (S.demo) return;
  const ws = S.ws, team = isTeam(), viaP = (t, cols = "*") => pageAll(() => sb.from(t).select(cols + ", profitist_purchases!inner(workspace_id)").eq("profitist_purchases.workspace_id", ws));
  const purchP = pageAll(() => sb.from("profitist_purchases").select("*").eq("workspace_id", ws).order("ordered_on", { ascending: false }));
  const [prods, purch, plines, j, ev, links, partners, quotes, hts, layers, members, invites] = await Promise.all([
    team ? teamItems(ws) : pageAll(() => sb.from("profitist_products").select("*").eq("workspace_id", ws).order("product_title")),
    purchP,
    team ? purchP.then(teamOrderItems) : viaP("profitist_purchase_lines"), viaP("profitist_journey"), viaP("profitist_journey_events"),
    viaP("profitist_supplier_links", "purchase_id,expires_at,revoked,last_used_at,created_at"),
    pageAll(() => sb.from("profitist_partners").select("*").eq("workspace_id", ws).order("name")),
    team ? [] : pageAll(() => sb.from("profitist_freight_quotes").select("*").eq("workspace_id", ws).order("quoted_on", { ascending: false })),
    team ? [] : pageAll(() => sb.from("profitist_hts").select("*, profitist_products!inner(workspace_id)").eq("profitist_products.workspace_id", ws)),
    sb.from("profitist_duty_layers").select("*").or(`workspace_id.is.null,workspace_id.eq.${ws}`).then((r) => r.data ?? []),
    sb.from("stockist_members").select("user_id,role,added_at").eq("workspace_id", ws).then((r) => r.data ?? []),
    sb.from("stockist_invites").select("id,email,role,created_at").eq("workspace_id", ws).then((r) => r.data ?? []),
  ]);
  Object.assign(S, { prods, purch, plines, j, ev: ev.sort((a, b) => String(b.at).localeCompare(String(a.at))), links, partners, quotes, hts, layers, members, invites });
  // Sales: only the home brand has store orders today (from The Profitist's store sync). Others connect stores later.
  S.sales = [];
  if (W()?.is_home) {
    const r = await pageAll(() => sb.from("profitist_order_lines").select("business_id,day,channel,kind,sku,qty,variant_id,net").gte("day", addDays(today(), -60))).catch(() => []);
    S.sales = r;
  }
  await X.load();
  S.loaded = true;
}

// Team role: item names and counts come from two functions that leave out every cost.
async function teamItems(ws) {
  const { data, error } = await sb.rpc("stockist_team_items", { p_ws: ws });
  if (error) throw error;
  return (data ?? []).map((p) => ({ ...p, workspace_id: ws })).sort((a, b) => String(a.product_title).localeCompare(String(b.product_title)));
}
async function teamOrderItems(purch) {
  const out = [];
  for (let i = 0; i < purch.length; i += 8) {
    const part = await Promise.all(purch.slice(i, i + 8).map(async (b) => {
      const { data, error } = await sb.rpc("stockist_team_order_items", { p_purchase: b.id });
      if (error) throw error;
      return (data ?? []).map((l) => ({ ...l, purchase_id: b.id, kind: "product", amount: 0 }));
    }));
    out.push(...part.flat());
  }
  return out;
}

// ---------- derived ----------
const jOf = (bid) => S.j.find((x) => x.purchase_id === bid) ?? { purchase_id: bid, stage: "production", spread: "value" };
const linesOf = (bid) => S.plines.filter((l) => l.purchase_id === bid);
const unitsOf = (bid) => linesOf(bid).filter((l) => l.kind === "product").reduce((a, l) => a + Number(l.qty || 0), 0);
const prodName = (id) => { const p = S.prods.find((x) => x.id === id); return p ? p.product_title + (p.variant_title ? " · " + p.variant_title : "") : ""; };
const partner = (id) => S.partners.find((p) => p.id === id);
const htsOf = (pid) => S.hts.find((h) => h.product_id === pid);
const live = () => S.purch.filter((b) => b.status !== "canceled");
const landedFor = (bid) => { const b = S.purch.find((x) => x.id === bid); return spreadLanded(linesOf(bid), { fx: Number(b?.fx_to_usd) || 1, how: jOf(bid).spread || "value" }); };
const openCount = () => live().filter((b) => OPEN.includes(jOf(b.id).stage)).length;
function salesPace() {
  const per = new Map(), ch = new Map(), since30 = addDays(today(), -30);
  for (const l of S.sales) {
    if (!(l.kind === "sale" || l.kind === "chewy")) continue;
    const k = l.variant_id || ("sku:" + l.business_id + ":" + l.sku), q = Number(l.qty) || 0;
    per.set(k, (per.get(k) ?? 0) + q);
    if (l.day >= since30) { const c = ch.get(k) ?? {}; const n = l.kind === "chewy" ? "Chewy" : (l.channel || "Store"); c[n] = (c[n] ?? 0) + q; ch.set(k, c); }
  }
  return { daily: (k) => (per.get(k) ?? 0) / 60, channels: (k) => ch.get(k) ?? {} };
}

// ---------- drawer ----------
const xBtn = `<button class="x" id="evX" aria-label="Close">×</button>`;
// Delete sits at the bottom of every edit drawer, and always asks first.
const delBtn = (id, label = "Delete") => `<div class="btns del"><button class="btn ghost danger" id="${id}">${label}</button></div>`;
function openDrawer(html) { $("ev").innerHTML = html; $("evBg").classList.remove("hide"); document.body.style.overflow = "hidden"; $("ev").scrollTop = 0; $("evX").onclick = closeDrawer; }
function closeDrawer() { $("evBg").classList.add("hide"); document.body.style.overflow = ""; }
// Sourcing, payments, and cash, QC, receiving, bills, wholesale, and smarter reorders (scope-web.js)
const X = install({ S, $, esc, usd, int, today, addDays, fmtDay, tip, openDrawer, closeDrawer, xBtn, canEdit, isTeam, W, sb, call, TIPS,
  live, jOf, linesOf, unitsOf, prodName, partner, salesPace, leadTime, load, draw, drawShell, openPartner, go, delBtn });
const IM = installImport({ S, $, esc, today, canEdit, W, sb, call, load, draw });
// Sales channels: Shopify stores, and Etsy, Amazon, Faire, and the rest from their sales reports (channels-web.js)
async function switchBrand(id) { S.ws = id; localStorage.setItem("st.ws", id); await refreshMe(); S.view = "settings"; drawShell(); await load(); draw(); }
const CH = installChannels({ S, $, esc, int, fmtDay, tip, openDrawer, closeDrawer, xBtn, canEdit, W, call, load, draw, switchBrand });
installDatePicks();
// "Add an Alibaba order": the order reader on its own, for the order PDF, a screenshot, or the pasted order email.
function openAlibaba() { S.imFrom = "orders"; IM.start("read", ["read"], { ali: true }); go("import"); }
$("evBg").onclick = (e) => { if (e.target === $("evBg")) closeDrawer(); };
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDrawer(); });
const stagePill = (s) => `<span class="pill ${s === "selling" || s === "at_warehouse" ? "up" : s === "at_port" || s === "in_transit" ? "warn" : ""}">${esc(STAGE[s] ?? s)}</span>`;
async function save(table, fn) { if (S.demo) return null; const r = await fn(sb.from(table)); return r.error ? r.error.message : null; }

// ---------- views ----------
function draw() {
  const v = $("view");
  if (S.firstRun === 2 && live().length > (S.frOrders ?? 0)) S.firstRun = 3; // step 2 is done the moment the order is in
  $("tabs").classList.toggle("hide", !!S.firstRun);
  if (S.firstRun && S.view !== "import") { v.innerHTML = vFirstRun(); wireFirstRun(); return; }
  setupSync();
  const views = { orders: vOrders, stock: vStock, products: vProducts, duties: vDuties, ship: vShip, pl: vPL, people: vPeople, settings: vSettings, ...X.views, import: IM.view };
  v.innerHTML = subNav() + (S.view === "orders" || S.view === "stock" ? setupCard() : "") + (views[S.view] ?? vOrders)();
  v.querySelectorAll("[data-open]").forEach((el) => el.onclick = () => {
    const [k, id] = el.dataset.open.split(":");
    ({ order: openOrder, hts: openHts, partner: openPartnerView, product: openProduct, fquote: openFreight })[k]?.(id);
  });
  ({ orders: wireOrders, ship: wireShip, pl: wirePL, people: wirePeople, settings: wireSettings, products: wireProducts, duties: wireDuties, ...X.wires, import: IM.wire })[S.view]?.();
  if (S.view === "orders") X.wireNeeds();
  wireNav();
}

// ---------- guided setup: three steps right after a brand is named, then a slim checklist until done or hidden ----------
// Kept per brand in localStorage under "st.setup." + the brand's id.
const SETUP0 = { store: null, stock: false, dismissed: false }, STEPS = ["Add where you sell", "Add your open supplier order", "See your reorder list"];
function setupGet() {
  if (S.demo) return S.demoSetup ?? null;
  try { const x = JSON.parse(localStorage.getItem("st.setup." + S.ws) ?? "null"); return x && typeof x === "object" ? { ...SETUP0, ...x } : null; } catch { return null; }
}
function setupSet(patch) { const x = { ...SETUP0, ...setupGet(), ...patch }; if (S.demo) S.demoSetup = x; else localStorage.setItem("st.setup." + S.ws, JSON.stringify(x)); return x; }
// For owners and admins of any brand but the home brand. Sample mode shows it only when the link asks (&setup=1 or &checklist=1).
const setupOn = () => canEdit() && !!W() && !W().is_home && (!S.demo || !!S.demoSetup);
const setupDone = (st) => [CH.list().length > 0 || !!W()?.shopify_shop || st.store === "export", live().length > 0, !!st.stock];
function setupSync() {
  const st = setupOn() ? setupGet() : null; if (!st) return;
  if ((W()?.shopify_shop || CH.list().length) && st.store !== "connected" && st.store !== "export") setupSet({ store: "connected" });
  if (S.view === "stock" && !st.stock) setupSet({ stock: true }); // step 3: they opened Stock > Reorders after setup started
}
function setupCard() {
  if (!setupOn()) return "";
  const st = setupGet() ?? setupSet({}), done = setupDone(st), n = done.filter(Boolean).length;
  if (st.dismissed || n === 3) return "";
  return `<div class="card chk"><div class="chktop"><b>Finish setting up</b><span>${n} of 3 done</span><button class="link" id="suHide">Hide</button></div><div class="prog"><i style="width:${Math.round(n / 3 * 100)}%"></i></div>
  <div class="chks">${STEPS.map((t, i) => `<button class="chkstep${done[i] ? " done" : ""}" ${done[i] ? "disabled" : `data-step="${i + 1}"`}><span>${done[i] ? "✓" : i + 1}</span>${t}</button>`).join("")}</div></div>`;
}
function frStep(n) { S.firstRun = n; S.frErr = ""; if (n === 2) S.frOrders = live().length; if (S.view === "import") S.view = "orders"; closeDrawer(); draw(); scrollTo(0, 0); }
// yourstore, https://yourstore.myshopify.com/admin, and Shop.YourBrand.com all end up as a bare, lowercase domain.
const shopDomain = (v) => { let d = String(v ?? "").trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/[/?#].*$/, ""); if (d && !d.includes(".")) d += ".myshopify.com"; return d; };
function vFirstRun() {
  const n = S.firstRun;
  const body = n === 1 ? CH.firstRun(setupGet())
    : n === 2 ? `<h2 class="sec">Add your open supplier <i>order</i></h2><p class="sub">Start with one order that is being made or on its way. Type it in, or let us read the proforma invoice (PI) or order PDF your factory sent. Ordered on Alibaba? Add the order PDF, a screenshot, or the order email.</p>
    <div class="btns"><button class="btn" id="frType">Type it in</button><button class="btn ghost" id="frRead">Read the PI or order PDF</button><button class="btn ghost" id="frAli">Add your first Alibaba order</button>${tip("alibaba")}</div>`
    : `<h2 class="sec">See your reorder <i>list</i></h2><p class="sub">Your reorder list shows what is in stock, what is on the way, and when to order again.</p>
    <div class="btns"><button class="btn" id="frDone">See your reorder list</button></div>`;
  return `<div class="card setup"><div class="chktop"><b>Step ${n} of 3</b><span>${esc(W()?.name ?? "")}</span></div><div class="prog"><i style="width:${Math.round(n / 3 * 100)}%"></i></div>${body}
  <p class="skip">${[n > 1 ? `<button class="link" id="frBack">Back</button>` : "", n < 3 ? `<button class="link" id="frSkip">Skip for now</button>` : ""].filter(Boolean).join(" · ")}</p></div>`;
}
function wireFirstRun() {
  const st = setupGet() ?? setupSet({});
  if ($("frNext")) $("frNext").onclick = () => frStep(2);
  CH.wireFirstRun();
  if ($("frExport")) $("frExport").onclick = () => { setupSet({ store: "export" }); S.firstRun = 2; S.frErr = ""; S.frOrders = live().length; openImport("products", "products", ["products", "orders"]); };
  if ($("frType")) $("frType").onclick = () => openNewOrder();
  if ($("frRead")) $("frRead").onclick = () => openImport("orders", "read", ["orders", "read"]);
  if ($("frAli")) $("frAli").onclick = openAlibaba;
  if ($("frDone")) $("frDone").onclick = () => { setupSet({ stock: true }); S.firstRun = 0; go("stock"); };
  if ($("frBack")) $("frBack").onclick = () => frStep(S.firstRun - 1);
  if ($("frSkip")) $("frSkip").onclick = () => { if (S.firstRun === 1 && !st.store) setupSet({ store: "skipped" }); frStep(S.firstRun + 1); };
}

function vOrders() {
  const L = live(), onWay = L.filter((b) => OPEN.includes(jOf(b.id).stage));
  const units = onWay.reduce((a, b) => a + unitsOf(b.id), 0);
  const value = onWay.reduce((a, b) => a + landedFor(b.id).reduce((x, y) => x + y.total, 0), 0);
  const nextDue = onWay.map((b) => jOf(b.id).eta).filter(Boolean).sort()[0];
  const head = `<h2 class="sec">Your <i>orders</i></h2><p class="sub">Every supplier order, from the factory to your shelf. ${TAP} one to update where it is, its sizes, and its shipping details.</p>${X.needsYou()}
  <div class="kpis"><div class="kpi"><b>${int(onWay.length)}</b><span>On the way${tip("open")}</span></div><div class="kpi"><b>${int(units)}</b><span>Units on the way</span></div>${canEdit() ? `<div class="kpi"><b>${usd(value)}</b><span>Landed value${tip("landed")}</span></div>` : ""}<div class="kpi"><b>${nextDue ? fmtDay(nextDue) : "None"}</b><span>Next arrival</span></div></div>
  ${canEdit() ? `<div class="btns" style="margin:0 0 12px"><button class="btn" id="addOrder">Add a supplier order</button><button class="btn ghost" id="impOrders">Import orders</button><button class="btn ghost" id="aliOrder">Add an Alibaba order</button>${tip("alibaba")}</div>` : ""}`;
  if (!L.length) return head + `<div class="card empty"><h3>No orders <i>yet</i></h3>Add your first supplier order with what you bought and what you paid. Freight and duties can come later.</div>`;
  const order = ["at_port", "in_transit", "ready", "production", "at_warehouse", "selling", "sold_out"];
  const rows = [...L].sort((a, b) => order.indexOf(jOf(a.id).stage) - order.indexOf(jOf(b.id).stage) || String(b.ordered_on).localeCompare(String(a.ordered_on)));
  return head + `<div class="card tw"><table class="rt"><tr><th>Order</th><th>Where</th><th class="num">Units</th>${canEdit() ? `<th class="num">Landed per unit${tip("landed")}</th>` : ""}<th>Next</th></tr>${rows.slice(0, 200).map((b) => {
    const j = jOf(b.id), Lc = landedFor(b.id), u = Lc.reduce((a, x) => a + x.qty, 0), tot = Lc.reduce((a, x) => a + x.total, 0);
    const next = j.stage === "at_port" && j.last_free_day ? `Pick up by ${fmtDay(j.last_free_day)}` : j.eta && ["ready", "in_transit"].includes(j.stage) ? `Due ${fmtDay(j.eta)}` : j.ready_on && j.stage === "production" ? `Ready ${fmtDay(j.ready_on)}` : j.last_event || "";
    return `<tr data-open="order:${esc(b.id)}"><td>${esc(b.supplier || "Supplier")}<small>${fmtDay(b.ordered_on)}${b.order_ref ? " · " + esc(b.order_ref) : ""}</small></td><td>${stagePill(j.stage)}</td><td class="num" data-l="Units">${int(u)}</td>${canEdit() ? `<td class="num" data-l="Per unit">${u ? usd(tot / u, 2) : "–"}${j.landed_final ? "" : `<small>Estimate</small>`}</td>` : ""}<td><small style="color:var(--ink)">${esc(next)}</small></td></tr>`;
  }).join("")}</table></div>`;
}
function wireOrders() {
  if ($("addOrder")) $("addOrder").onclick = () => openNewOrder();
  if ($("impOrders")) $("impOrders").onclick = () => openImport("orders", "orders", ["orders", "read"]);
  if ($("aliOrder")) $("aliOrder").onclick = openAlibaba;
}

// ---------- order lines ----------
const LKINDS = [["product", "Product"], ["freight", "Freight"], ["duty", "Duty"], ["fees", "Fees"], ["sample", "Samples"], ["packaging", "Packaging"], ["other", "Other"]], LKIND = Object.fromEntries(LKINDS);
const lineProdOpts = (sel) => `<option value="">Pick a product</option>` + pickerProducts(S.prods, sel).map((p) => `<option value="${esc(p.id)}" ${p.id === sel ? "selected" : ""}>${esc(p.product_title + (p.variant_title ? " · " + p.variant_title : ""))}</option>`).join("");
const lineName = (l) => l.kind === "product" ? (prodName(l.product_id) || l.description || "Product") : (l.description || LKIND[l.kind] || "Line");
const lineMoney = (n, cy) => cy && cy !== "USD" ? esc(cy) + " " + (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : usd(n, 2);
// What a line saves as. A carton volume (cbm) on the line is kept whenever lines are written again.
const lineRow = (l, bid) => ({ purchase_id: bid, kind: l.kind, product_id: l.kind === "product" ? (l.product_id || null) : null, description: l.kind === "product" ? (prodName(l.product_id) || l.description || "") : (l.description ?? ""), qty: Number(l.qty) || 0, amount: Number(l.amount) || 0, ...(l.cbm != null && l.cbm !== "" ? { cbm: Number(l.cbm) } : {}) });
// One line added, changed, or deleted (row null). By its id when the loaded line has one; otherwise the order's lines are written again.
async function saveLine(bid, i, row) {
  const all = linesOf(bid), old = i == null ? null : all[i], T = "profitist_purchase_lines";
  if (S.demo) { S.plines = !old ? [...S.plines, { ...row, id: "l" + Date.now() }] : row ? S.plines.map((x) => x === old ? { ...old, ...row } : x) : S.plines.filter((x) => x !== old); return null; }
  let r;
  if (!old) r = await sb.from(T).insert(row);
  else if (old.id) r = row ? await sb.from(T).update(row).eq("id", old.id) : await sb.from(T).delete().eq("id", old.id);
  else {
    return await replaceLines(sb, bid, all.flatMap((x, k) => k !== i ? [lineRow(x, bid)] : row ? [row] : [])) || null;
  }
  return r.error ? r.error.message : null;
}
function openLine(bid, i) {
  const b = S.purch.find((x) => x.id === bid); if (!b || !canEdit()) return;
  const l = i == null ? { kind: "product", product_id: "", description: "", qty: "", amount: "" } : { ...linesOf(bid)[i] };
  const keep = () => { for (const [id, k] of [["lnP", "product_id"], ["lnD", "description"], ["lnQ", "qty"], ["lnA", "amount"]]) if ($(id)) l[k] = $(id).value; };
  const drawIt = () => {
    openDrawer(`<div class="evtop"><div><h3>${i == null ? "Add a <i>line</i>" : "Edit a <i>line</i>"}</h3><div class="evsum">${esc(b.supplier || "Supplier order")}${b.order_ref ? " · " + esc(b.order_ref) : ""}</div></div>${xBtn}</div>
    <div class="row2"><label class="f">Kind<select id="lnK">${LKINDS.map(([k, v]) => `<option value="${k}" ${l.kind === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>${l.kind === "product" ? `<label class="f">Product<select id="lnP">${lineProdOpts(l.product_id)}</select></label>` : `<label class="f">What it was for<input id="lnD" value="${esc(l.description ?? "")}"></label>`}</div>
    ${l.kind === "product" && !l.product_id && l.description ? `<p class="note">On the order as "${esc(l.description)}". Pick a product to link it, or leave it as it is.</p>` : ""}
    <div class="row2"><label class="f">Units<input id="lnQ" type="number" min="0" value="${l.qty ?? ""}"></label><label class="f">Line total (${esc(b.currency || "USD")})<input id="lnA" type="number" min="0" step="0.01" value="${l.amount ?? ""}"></label></div>
    <div class="btns"><button class="btn" id="lnSave">Save</button><button class="btn ghost" id="lnBack">Back to the order</button></div><div class="msg" id="lnMsg"></div>${i == null ? "" : delBtn("lnDel")}`);
    $("lnK").onchange = () => { keep(); l.kind = $("lnK").value; drawIt(); };
    $("lnBack").onclick = () => openOrder(bid);
    const done = async (row) => { const err = await saveLine(bid, i, row); if (err) return $("lnMsg").textContent = err; await load(); draw(); openOrder(bid); };
    $("lnSave").onclick = () => { keep(); const row = lineRow(l, bid); if (!(row.qty > 0 || row.amount > 0)) return $("lnMsg").textContent = "Add units or a line total."; done(row); };
    if ($("lnDel")) $("lnDel").onclick = () => { if (confirm("Delete this line? This can't be undone.")) done(null); };
  };
  drawIt();
}

function openNewOrder(bid) {
  const b = bid ? { ...S.purch.find((x) => x.id === bid) } : { supplier: "", order_ref: "", ordered_on: today(), currency: "USD", fx_to_usd: 1, notes: "" };
  const L = bid ? linesOf(bid).map((l) => ({ ...l })) : [{ kind: "product", product_id: "", description: "", qty: "", amount: "" }];
  const cap = { free: 2, starter: 10 }[W()?.plan ?? "free"];
  if (!bid && cap && openCount() >= cap && !S.demo) {
    const st = W()?.plan === "starter";
    openDrawer(`<div class="evtop"><div><h3>${st ? "Ten" : "Two"} open <i>orders</i></h3><div class="evsum">${st ? "The Starter plan follows 10 open orders at a time" : "The free plan follows 2 open orders at a time"}${tip("open")}. Mark one as selling once it arrives, or ${st ? "move to Growth for unlimited open orders" : "see the plans"}.</div></div>${xBtn}</div><div class="btns"><button class="btn" id="toPlans">See plans</button></div>`);
    $("toPlans").onclick = () => { closeDrawer(); go("settings"); }; return;
  }
  const drawIt = () => {
    openDrawer(`<div class="evtop"><div><h3>${bid ? "Edit <i>order</i>" : "New supplier <i>order</i>"}</h3><div class="evsum">What you bought and what you paid. Add freight, duty, and fee bills as they arrive.</div></div>${xBtn}</div>
    <div class="row2"><label class="f">Factory or seller<input id="oSup" value="${esc(b.supplier)}"></label><label class="f">Order number<input id="oRef" value="${esc(b.order_ref)}"></label></div>
    <div class="row2"><label class="f">Ordered<input id="oDay" type="date" value="${b.ordered_on ?? ""}"></label><label class="f">Currency and rate to USD<span style="display:flex;gap:6px"><input id="oCur" value="${esc(b.currency)}" maxlength="3" style="max-width:80px"><input id="oFx" type="number" step="0.0001" min="0" value="${b.fx_to_usd}"></span></label></div>
    <h4>Lines</h4>${L.map((l, i) => `<div class="item" data-li="${i}"><div class="row2" style="margin-top:0"><select data-f="kind">${LKINDS.map(([k, v]) => `<option value="${k}" ${l.kind === k ? "selected" : ""}>${v}</option>`).join("")}</select>${l.kind === "product" ? `<select data-f="product_id">${lineProdOpts(l.product_id)}</select>` : `<input data-f="description" placeholder="What it was for" value="${esc(l.description)}">`}</div><div class="row2"><label class="f">Units<input data-f="qty" type="number" min="0" value="${l.qty}"></label><label class="f">Line total (${esc(b.currency)})<input data-f="amount" type="number" min="0" step="0.01" value="${l.amount}"></label></div><button class="link" data-del="${i}" style="font-size:13px;margin-top:6px">Remove line</button></div>`).join("")}
    <div class="btns"><button class="btn ghost" id="oAdd">Add a line</button>${S.prods.length ? "" : `<button class="btn ghost" id="oNewP">Add a product first</button>`}</div>
    <div class="btns"><button class="btn" id="oSave">Save</button></div><div class="msg" id="oMsg"></div>${bid ? delBtn("oDel", "Delete order") : ""}`);
    $("oAdd").onclick = () => { keep(); L.push({ kind: "freight", description: "", qty: 0, amount: "" }); drawIt(); };
    if ($("oNewP")) $("oNewP").onclick = () => openProduct();
    $("ev").querySelectorAll("[data-del]").forEach((x) => x.onclick = () => { keep(); L.splice(+x.dataset.del, 1); drawIt(); });
    $("ev").querySelectorAll('[data-f="kind"]').forEach((x) => x.onchange = () => { keep(); drawIt(); });
    $("oSave").onclick = async () => {
      keep();
      const row = { supplier: $("oSup").value.trim(), order_ref: $("oRef").value.trim(), ordered_on: $("oDay").value || null, currency: ($("oCur").value.trim() || "USD").toUpperCase(), fx_to_usd: Number($("oFx").value) || 1, workspace_id: S.ws, platform: "manual" };
      if (W()?.is_home) row.entity_id = b.entity_id ?? "fur_elise";
      const lines = L.filter((l) => Number(l.amount) > 0 || Number(l.qty) > 0).map((l) => { const { purchase_id, ...x } = lineRow(l); return x; });
      if (!row.supplier) return $("oMsg").textContent = "Add the factory or seller.";
      // Sample mode: the change shows on screen and is gone on reload.
      if (S.demo) {
        const did = bid ?? "b" + Date.now();
        S.purch = bid ? S.purch.map((x) => x.id === bid ? { ...x, ...row } : x) : [{ ...row, id: did, status: "ordered" }, ...S.purch];
        S.plines = [...S.plines.filter((l) => l.purchase_id !== did), ...lines.map((l, k) => ({ ...l, purchase_id: did, id: "l" + Date.now() + "-" + k }))];
        draw(); openOrder(did); return;
      }
      let id = bid;
      if (bid) { const { workspace_id, platform, ...upd } = row; const r = await sb.from("profitist_purchases").update(upd).eq("id", bid); if (r.error) return $("oMsg").textContent = r.error.message; const err = await replaceLines(sb, bid, lines); if (err) return $("oMsg").textContent = err; }
      else { const r = await sb.from("profitist_purchases").insert(row).select("id").single(); if (r.error) return $("oMsg").textContent = r.error.message; id = r.data.id; await sb.from("profitist_journey").insert({ purchase_id: id }); }
      if (!bid && lines.length) { const r = await sb.from("profitist_purchase_lines").insert(lines.map((l) => ({ ...l, purchase_id: id }))); if (r.error) return $("oMsg").textContent = r.error.message; }
      await load(); draw(); openOrder(id);
    };
    // Deleting keeps the row as canceled, which takes the order, its lines, payments, and checks out of every list and total.
    if ($("oDel")) $("oDel").onclick = async () => { if (!confirm("Delete this order? Its lines, payments, and checks go with it. This can't be undone.")) return; const err = await save("profitist_purchases", (t) => t.update({ status: "canceled" }).eq("id", bid)); if (err) return $("oMsg").textContent = err; if (S.demo) S.purch = S.purch.map((x) => x.id === bid ? { ...x, status: "canceled" } : x); await load(); draw(); closeDrawer(); };
  };
  const keep = () => $("ev").querySelectorAll("[data-li]").forEach((el) => { const l = L[+el.dataset.li]; el.querySelectorAll("[data-f]").forEach((f) => l[f.dataset.f] = f.value); });
  drawIt();
}

function openOrder(bid) {
  const b = S.purch.find((x) => x.id === bid); if (!b) return;
  const j = { ...jOf(bid) }, Lc = landedFor(bid), ev = S.ev.filter((e) => e.purchase_id === bid).slice(0, 15), pl = linesOf(bid), fx = Number(b.fx_to_usd) || 1;
  const extra = (k) => pl.filter((l) => l.kind === k).reduce((a, l) => a + Number(l.amount || 0), 0) * fx;
  const items = pl.filter((l) => l.kind === "product" && l.product_id).map((l) => { const h = htsOf(l.product_id); return h ? { value: Number(l.amount) * fx, base_rate: Number(h.base_rate), s301_list: h.s301_list, hts: h.hts_code, origin: h.origin } : null; });
  const dEst = items.length && items.every(Boolean) ? dutyEstimate(items, { mode: j.ship_mode || "sea_lcl", day: j.shipped_on || today(), layers: S.layers }) : null;
  const opt = (kinds, sel) => `<option value="">Not set</option>` + S.partners.filter((p) => kinds.includes(p.kind)).map((p) => `<option value="${esc(p.id)}" ${p.id === sel ? "selected" : ""}>${esc(p.name)}</option>`).join("");
  const ed = canEdit(), team = isTeam();
  openDrawer(`<div class="evtop"><div><h3>${esc(b.supplier || "Supplier order")}</h3><div class="evsum">${b.ordered_on ? "Ordered " + fmtDay(b.ordered_on) : ""}${b.order_ref ? " · " + esc(b.order_ref) : ""} · ${int(unitsOf(bid))} units</div></div>${xBtn}</div>
  <h4>What's in it</h4>${pl.length ? pl.map((l, i) => `<div class="item${ed ? " tap" : ""}"${ed ? ` data-line="${i}"` : ""}><b>${esc(lineName(l))}</b> <small>${esc(LKIND[l.kind] ?? l.kind)}${Number(l.qty) ? " · " + int(l.qty) + " units" : ""}${team ? "" : " · " + lineMoney(l.amount, b.currency)}</small></div>`).join("") : `<div class="item">Nothing on this order yet.</div>`}
  ${ed ? `<div class="btns" style="margin-top:8px"><button class="btn ghost" id="jAddLine">Add a line</button></div>` : ""}
  <h4>Where it is</h4><div class="seg" id="jSt">${STAGES.map(([k, v]) => `<button data-s="${k}" class="${j.stage === k ? "on" : ""}">${v}</button>`).join("")}</div>
  ${j.last_event ? `<div class="item">${esc(j.last_event)}${j.last_free_day ? ` · last free day ${fmtDay(j.last_free_day)}${tip("lfd")}` : ""}</div>` : ""}
  <div class="row2"><label class="f">Shipping${tip("lcl")}<select id="jMode"><option value="">Not set</option>${Object.entries(MODES).map(([k, v]) => `<option value="${k}" ${j.ship_mode === k ? "selected" : ""}>${v}</option>`).join("")}</select></label><label class="f">Spread extra costs by<select id="jSpread">${[["value", "Value"], ["units", "Units"], ["volume", "Volume (needs carton sizes)"]].map(([k, v]) => `<option value="${k}" ${j.spread === k ? "selected" : ""}>${v}</option>`).join("")}</select></label></div>
  <div class="row2"><label class="f">Factory or seller<select id="jFac">${opt(["factory", "trading_company", "agent"], j.factory_id)}</select></label><label class="f">Forwarder<select id="jFwd">${opt(["forwarder"], j.forwarder_id)}</select></label></div>
  <div class="row2"><label class="f">Ready<input id="jReady" type="date" value="${j.ready_on ?? ""}"></label><label class="f">Shipped<input id="jShip" type="date" value="${j.shipped_on ?? ""}"></label></div>
  <div class="row2"><label class="f">Due<input id="jEta" type="date" value="${j.eta ?? ""}"></label><label class="f">Arrived<input id="jArr" type="date" value="${j.arrived_on ?? ""}"></label></div>
  <div class="row2"><label class="f">Cartons<input id="jCt" type="number" min="0" value="${j.cartons ?? ""}"></label><label class="f">Volume (m³) and weight (kg)<span style="display:flex;gap:6px"><input id="jCbm" type="number" min="0" step="0.01" value="${j.cbm ?? ""}" placeholder="m³"><input id="jKg" type="number" min="0" step="0.1" value="${j.weight_kg ?? ""}" placeholder="kg"></span></label></div>
  <div class="row2"><label class="f">Bill of lading${tip("bol")} or container<span style="display:flex;gap:6px"><input id="jBl" value="${esc(j.bill_of_lading ?? "")}" placeholder="Bill of lading"><input id="jCn" value="${esc(j.container_no ?? "")}" placeholder="Container"></span></label><label class="f">Line code${tip("scac")} and courier tracking<span style="display:flex;gap:6px"><input id="jScac" value="${esc(j.carrier_scac ?? "")}" placeholder="SCAC" maxlength="4" style="max-width:84px"><input id="jTrk" value="${esc(j.tracking_no ?? "")}" placeholder="Tracking number"></span></label></div>
  <label class="f">Notes<input id="jNotes" value="${esc(j.notes ?? "")}"></label>
  ${team ? `<label class="f">Add an update<input id="jUpd" maxlength="300" placeholder="For example: cartons packed, or booked on a ship"></label>` : ""}
  ${ed ? `<label class="f" style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="jFinal" ${j.landed_final ? "checked" : ""} style="width:auto">All freight, duty, and fee bills are in, so landed cost is final</label>` : ""}
  <div class="btns"><button class="btn" id="jSave">${team ? "Add update" : "Save"}</button>${ed ? `<button class="btn ghost" id="jLink">Copy supplier link</button>` : ""}${TRACKING_LIVE ? `<button class="btn ghost" id="jTrack">Track container</button>` : ""}${ed ? `<button class="btn ghost" id="jCosts">Edit order</button>` : ""}</div><div class="msg" id="jMsg"></div>
  ${X.orderSummary(bid)}${X.orderBtns(bid)}
  ${ed ? `<h4>Landed cost per unit${tip("landed")}</h4>${Lc.length ? `<div class="tw"><table><tr><th>Product</th><th class="num">Units</th><th class="num">Per unit</th><th class="num">Total</th></tr>${Lc.map((x) => `<tr><td>${esc(prodName(x.product_id) || x.description || "Product")}</td><td class="num">${int(x.qty)}</td><td class="num">${usd(x.unit_cost, 2)}</td><td class="num">${usd(x.total, 2)}</td></tr>`).join("")}</table></div>` : `<div class="item">Add product lines with Edit order to see landed cost.</div>`}
  <div class="item">Freight ${usd(extra("freight"), 2)} · Duties ${usd(extra("duty"), 2)} · Fees ${usd(extra("fees"), 2)}<small>${dEst ? `Duty estimate from your HTS codes${tip("hts")}: ${usd(dEst.total, 2)} (duty ${usd(dEst.duty, 2)}, processing fee ${usd(dEst.mpf, 2)}${dEst.hmf ? `, harbor fee ${usd(dEst.hmf, 2)}` : ""}). It's an estimate, so confirm with your broker.` : "Set HTS codes under Plan, in Tools, to see a duty estimate."}</small></div>` : ""}
  ${ev.length ? `<h4>History</h4>${ev.map((e) => `<div class="item">${esc(e.note || STAGE[e.stage] || "")}<small>${fmtDay(String(e.at).slice(0, 10))} · ${e.source === "supplier" ? "From the supplier" : e.source === "tracking" ? "From tracking" : "Your team"}</small></div>`).join("")}` : ""}`);
  X.wireOrderExtras();
  // Team members add updates to the history. Only owners and admins change the order's details.
  if (team) for (const id of ["jMode", "jSpread", "jFac", "jFwd", "jReady", "jShip", "jEta", "jArr", "jCt", "jCbm", "jKg", "jBl", "jCn", "jScac", "jTrk", "jNotes"]) $(id).disabled = true;
  $("jSt").onclick = (e) => { const x = e.target.closest("[data-s]"); if (!x) return; j.stage = x.dataset.s; $("jSt").querySelectorAll("[data-s]").forEach((y) => y.classList.toggle("on", y === x)); };
  if ($("jCosts")) $("jCosts").onclick = () => openNewOrder(bid);
  if ($("jAddLine")) $("jAddLine").onclick = () => openLine(bid);
  $("ev").querySelectorAll("[data-line]").forEach((el) => el.onclick = () => openLine(bid, +el.dataset.line));
  $("jSave").onclick = async () => {
    if (team) {
      const note = $("jUpd").value.trim(), moved = j.stage !== jOf(bid).stage;
      if (!note && !moved) return $("jMsg").textContent = "Pick where it is now, or write an update.";
      const e = { purchase_id: bid, stage: j.stage, source: "owner", note: note || STAGE[j.stage] };
      const r = await sb.from("profitist_journey_events").insert(e);
      if (r.error) return $("jMsg").textContent = r.error.message;
      S.ev.unshift({ ...e, at: new Date().toISOString() });
      openOrder(bid); $("jMsg").textContent = "Update added.";
      return;
    }
    const v = (id) => $(id).value.trim(), n = (id) => v(id) === "" ? null : Number(v(id));
    const row = { purchase_id: bid, stage: j.stage, ship_mode: v("jMode") || null, spread: v("jSpread"), factory_id: v("jFac") || null, forwarder_id: v("jFwd") || null, ready_on: v("jReady") || null, shipped_on: v("jShip") || null, eta: v("jEta") || null, arrived_on: v("jArr") || null, cartons: n("jCt"), cbm: n("jCbm"), weight_kg: n("jKg"), bill_of_lading: v("jBl").toUpperCase(), container_no: v("jCn").toUpperCase(), carrier_scac: v("jScac").toUpperCase(), tracking_no: v("jTrk"), notes: v("jNotes"), updated_at: new Date().toISOString() };
    if ($("jFinal")) row.landed_final = $("jFinal").checked;
    const was = jOf(bid).stage;
    if (!S.demo) {
      const exists = S.j.some((x) => x.purchase_id === bid);
      const r = exists ? await sb.from("profitist_journey").update(row).eq("purchase_id", bid) : await sb.from("profitist_journey").insert(row);
      if (r.error) return $("jMsg").textContent = r.error.message;
      if (was !== row.stage) await sb.from("profitist_journey_events").insert({ purchase_id: bid, stage: row.stage, source: "owner", note: STAGE[row.stage] });
    }
    S.j = [{ ...jOf(bid), ...row }, ...S.j.filter((x) => x.purchase_id !== bid)];
    if (was !== row.stage) S.ev.unshift({ purchase_id: bid, at: new Date().toISOString(), stage: row.stage, source: "owner", note: STAGE[row.stage] });
    draw(); openOrder(bid); $("jMsg").textContent = "Saved.";
  };
  if ($("jLink")) $("jLink").onclick = async () => {
    if (S.demo) return $("jMsg").textContent = "In sample mode we don't make links.";
    $("jMsg").textContent = "Making a link…";
    const r = await call({ action: "link_create", purchase_id: bid });
    if (r.error) return $("jMsg").textContent = r.error;
    try { await navigator.clipboard.writeText(r.url); $("jMsg").innerHTML = `Copied. Send it to your supplier${tip("supplier_link")}. It works for 120 days with no sign-in.`; }
    catch { $("jMsg").innerHTML = `Send this link to your supplier: <input value="${esc(r.url)}" readonly onclick="this.select()">`; }
  };
  if ($("jTrack")) $("jTrack").onclick = async () => {
    if (S.demo) return $("jMsg").textContent = "In sample mode we don't track containers.";
    $("jMsg").textContent = "Starting tracking…";
    const r = await call({ action: "track", purchase_id: bid });
    $("jMsg").textContent = r.error ? r.error : r.status === "pending" ? "Tracking requested. We'll update this order once the shipping line confirms." : "Tracking started. Arrival dates and port pickup deadlines now update on their own.";
  };
}

function vStock() {
  const P = salesPace(), lead = leadTime(live());
  const making = new Map(), way = new Map();
  for (const b of live()) {
    const st = jOf(b.id).stage; if (!OPEN.includes(st)) continue;
    for (const l of linesOf(b.id)) if (l.kind === "product" && l.product_id) { const m = st === "production" || st === "ready" ? making : way; m.set(l.product_id, (m.get(l.product_id) ?? 0) + Number(l.qty || 0)); }
  }
  const rows = stockedProducts(S.prods).map((p) => {
    const k = String(p.shopify_variant_id).startsWith("manual:") ? "" : p.shopify_variant_id, d = k ? P.daily(k) : 0, oh = Number(p.on_hand) || 0;
    return { p, d, oh, make: making.get(p.id) ?? 0, way: way.get(p.id) ?? 0, ch: P.channels(k), r: reorder({ onHand: oh, inbound: (making.get(p.id) ?? 0) + (way.get(p.id) ?? 0), dailySales: d, leadDays: lead }) };
  }).filter((x) => x.d > 0 || x.make || x.way || x.oh);
  const rank = { order_now: 0, order_soon: 1, ok: 2, no_sales: 3 };
  rows.sort((a, b) => rank[a.r.status] - rank[b.r.status] || (a.r.daysLeft ?? 1e9) - (b.r.daysLeft ?? 1e9));
  const tag = (s) => s === "order_now" ? `<span class="pill down">Order now</span>` : s === "order_soon" ? `<span class="pill warn">Order soon</span>` : s === "ok" ? `<span class="pill up">Fine</span>` : "";
  const head = `<h2 class="sec">Stock and <i>reorders</i></h2><p class="sub">Where your units are, how fast they sell, and when to order again. Your orders take about ${lead} days from order to arrival, plus 14 days of cushion.</p>`;
  if (!rows.length) return head + `<div class="card empty"><h3>Nothing to <i>count</i> yet</h3>Products show here once they have stock, sales, or an order on the way.${W()?.is_home ? "" : " Add a product, then type how many you have and about how many you sell a month."}</div>`;
  return head + `<div class="card tw"><table class="rt"><tr><th>Product</th><th class="num">Being made</th><th class="num">On the way</th><th class="num">In stock</th><th class="num">Sold, 30 days</th><th class="num">Days left</th><th></th></tr>${rows.slice(0, 200).map((x) => {
    const chs = Object.entries(x.ch).sort((a, b) => b[1] - a[1]), sold = chs.reduce((a, c) => a + c[1], 0);
    return `<tr><td>${esc(x.p.product_title)}<small>${esc(x.p.variant_title || "")}</small></td><td class="num" data-l="Being made">${x.make ? int(x.make) : ""}</td><td class="num" data-l="On the way">${x.way ? int(x.way) : ""}</td><td class="num" data-l="In stock">${int(x.oh)}</td><td class="num" data-l="Sold, 30 days">${int(sold)}${chs.length ? `<small>${chs.slice(0, 3).map(([c, q]) => esc(c) + " " + int(q)).join(", ")}</small>` : ""}</td><td class="num" data-l="Days left">${x.r.daysLeft ?? "–"}</td><td>${tag(x.r.status)}${["order_now", "order_soon"].includes(x.r.status) ? `<small>About ${int(Math.max(0, x.r.suggestUnits))} units</small>` : ""}</td></tr>`;
  }).join("")}</table></div><p class="note">Days left counts stock plus orders on the way at the last 60 days' pace. Units on wholesale shelves aren't counted.</p>`;
}

function vProducts() {
  const head = `<h2 class="sec">Your <i>products</i></h2><p class="sub">${W()?.is_home ? `These come from your stores through The Profitist${tip("profitist")}.` : "Add the products you order from suppliers. Then set each one's on-hand count and monthly pace in Reorders."}</p>${canEdit() ? `<div class="btns" style="margin:0 0 12px"><button class="btn" id="addProd">Add a product</button><button class="btn ghost" id="impProds">Import products</button></div>` : ""}`;
  if (!S.prods.length) return head + `<div class="card empty"><h3>No products <i>yet</i></h3>Add one, then use it on a supplier order.</div>`;
  const shown = shownProducts(S.prods), hidden = hiddenProducts(S.prods);
  const table = (list) => `<div class="card tw"><table><tr><th>Product</th><th>SKU</th>${isTeam() ? "" : `<th class="num">Price</th>`}<th class="num">In stock</th>${isTeam() ? "" : `<th>HTS code${tip("hts")}</th>`}</tr>${list.slice(0, 400).map((p) => `<tr data-open="product:${esc(p.id)}"><td>${esc(p.product_title)}<small>${esc(p.variant_title || "")}</small></td><td>${esc(p.sku || "")}</td>${isTeam() ? "" : `<td class="num">${p.price != null ? usd(p.price, 2) : ""}</td>`}<td class="num">${((v) => v != null ? int(v) : "")(X.usesTyped(p) ? X.typedOnHand(p.id) : p.on_hand)}</td>${isTeam() ? "" : `<td>${esc(htsOf(p.id)?.hts_code ?? "")}</td>`}</tr>`).join("")}</table></div>`;
  return head + (shown.length ? table(shown) : `<div class="card empty"><h3>Every product is <i>hidden</i></h3>Open one under Show hidden to bring it back.</div>`)
    + (hidden.length ? `<p class="note" style="margin:0 0 14px"><button class="link" id="pShowHidden" aria-expanded="${!!S.showHidden}">${S.showHidden ? "Hide the hidden products" : `Show hidden (${int(hidden.length)})`}</button>${tip("hidden")}</p>${S.showHidden ? table(hidden) : ""}` : "");
}
function wireProducts() {
  if ($("addProd")) $("addProd").onclick = () => openProduct();
  if ($("impProds")) $("impProds").onclick = () => openImport("products", "products", ["products"]);
  if ($("pShowHidden")) $("pShowHidden").onclick = () => { S.showHidden = !S.showHidden; draw(); };
}
function openProduct(id) {
  const p = id ? S.prods.find((x) => x.id === id) : { product_title: "", variant_title: "", sku: "", price: "" };
  const manual = !id || String(p.shopify_variant_id).startsWith("manual:");
  openDrawer(`<div class="evtop"><div><h3>${id ? esc(p.product_title) : "Add a <i>product</i>"}</h3><div class="evsum">${manual ? "Name it the way you'd find it on an order." : "This one comes from your store, so its name and price change there."}</div></div>${xBtn}</div>
  <label class="f">Name<input id="pT" value="${esc(p.product_title)}" ${manual ? "" : "disabled"}></label>
  <div class="row2"><label class="f">Variant<input id="pV" value="${esc(p.variant_title ?? "")}" ${manual ? "" : "disabled"}></label><label class="f">SKU<input id="pS" value="${esc(p.sku ?? "")}" ${manual ? "" : "disabled"}></label></div>
  ${isTeam() ? "" : `<label class="f">Selling price ($)<input id="pP" type="number" step="0.01" min="0" value="${p.price ?? ""}" ${manual ? "" : "disabled"}></label>`}
  <div class="btns">${manual && canEdit() ? `<button class="btn" id="pSave">Save</button>` : ""}${id && !isTeam() ? `<button class="btn ghost" id="pHts">Set duty code</button>` : ""}</div><div class="msg" id="pMsg"></div><div id="pHideBox"></div>`);
  if (id && canEdit()) hideBox(id);
  if ($("pHts")) $("pHts").onclick = () => openHts(id);
  if ($("pSave")) $("pSave").onclick = async () => {
    if (S.demo) return $("pMsg").textContent = "In sample mode nothing is saved.";
    const r = await call({ action: "product_save", workspace_id: S.ws, id: id || undefined, product_title: $("pT").value, variant_title: $("pV").value, sku: $("pS").value, price: $("pP").value === "" ? null : Number($("pP").value) });
    if (r.error) return $("pMsg").textContent = r.error;
    await load(); draw(); closeDrawer();
  };
}
// Hide a product you no longer sell, or show it again (owners and admins). Only this part of the drawer is drawn again,
// so anything typed above it stays.
function hideBox(id) {
  const box = $("pHideBox"), off = isHidden(S.prods.find((x) => x.id === id));
  box.innerHTML = `<div class="btns del"><button class="btn ghost" id="pHide">${off ? "Show product" : "Hide product"}</button></div>${off ? `<p class="note">Hidden: it's off Stock and new orders, and still on past ones.</p>` : ""}`;
  $("pHide").onclick = async () => {
    if (!off && !confirm(`Hide ${prodName(id)}? It leaves Stock and the product pickers. Past orders and costs keep it, and you can bring it back under Show hidden on Products.`)) return;
    $("pHide").disabled = true; $("pMsg").textContent = "";
    if (!S.demo) { const r = await call({ action: "product_hide", workspace_id: S.ws, product_id: id, hidden: !off }); if (r.error) { $("pHide").disabled = false; return $("pMsg").textContent = r.error; } }
    S.prods = S.prods.map((x) => x.id === id ? { ...x, hidden_at: off ? null : new Date().toISOString() } : x);
    draw();
    if (!box.isConnected) return; // another drawer opened meanwhile
    hideBox(id); $("pMsg").textContent = off ? "It's back on Stock and in the product pickers." : "Hidden. It's under Show hidden on Products.";
  };
}

function vDuties() {
  const on = new Set(live().map((b) => b.id)), used = new Set(S.plines.filter((l) => l.kind === "product" && l.product_id && on.has(l.purchase_id)).map((l) => l.product_id));
  const prods = S.prods.filter((p) => used.has(p.id) || htsOf(p.id));
  const layerTxt = S.layers.length ? S.layers.map((l) => `${esc(l.label)} ${pct(l.rate)}`).join(", ") : "none yet";
  return `<h2 class="sec">Duties, <i>explained</i></h2><p class="sub">Duty on goods from China stacks in layers${tip("layers")}: the base rate for the product's HTS code${tip("hts")}, extra layers that change with trade news, any Section 301${tip("s301")} list, plus a customs processing fee and a harbor fee on sea shipments. Every number is an estimate, so confirm codes and rates with your customs broker.</p>
  <div class="card"><b>Layers in use:</b> ${layerTxt}${canEdit() ? ` <button class="link" id="dLayers">Edit</button>` : ""}</div>
  ${prods.length ? `<div class="card tw"><table><tr><th>Product</th><th>HTS code</th><th class="num">Base</th><th>Section 301</th><th class="num">Total rate</th><th>Checked</th></tr>${prods.slice(0, 300).map((p) => { const h = htsOf(p.id); const d = h ? dutyEstimate([{ value: 100, base_rate: Number(h.base_rate), s301_list: h.s301_list, hts: h.hts_code, origin: h.origin }], { layers: S.layers, day: today() }) : null; return `<tr data-open="hts:${esc(p.id)}"><td>${esc(p.product_title)}<small>${esc(p.variant_title || "")}</small></td><td>${h ? esc(h.hts_code) : `<span class="link">Set code</span>`}</td><td class="num">${h ? pct(h.base_rate) : ""}</td><td>${h ? (h.s301_list !== "none" ? "List " + esc(h.s301_list) : "None") : ""}</td><td class="num">${d ? pct(d.rows[0].rate) : ""}</td><td><small>${fmtDay(h?.checked_on)}</small></td></tr>`; }).join("")}</table></div>` : `<div class="card empty"><h3>No products on orders <i>yet</i></h3>Products show here once they're on a supplier order.</div>`}
  <p class="note">Sources: the <a href="https://hts.usitc.gov" target="_blank" rel="noopener">USITC tariff schedule</a> for base rates and <a href="https://zonos.com/us-tariff-updates" target="_blank" rel="noopener">Zonos tariff updates</a> for the China layers. Total rate leaves out the two per-shipment fees.</p>`;
}
function wireDuties() { if ($("dLayers")) $("dLayers").onclick = openLayers; }
function openHts(pid) {
  const p = S.prods.find((x) => x.id === pid); if (!p) return;
  const h = { ...(htsOf(pid) ?? { product_id: pid, hts_code: "", hts_text: "", base_rate: 0, s301_list: "none", origin: "CN" }) };
  openDrawer(`<div class="evtop"><div><h3>Duty for ${esc(p.product_title)}</h3><div class="evsum">Pick the HTS code${tip("hts")} once. The base rate comes from the US tariff schedule. The Section 301 list${tip("s301")} is on your broker's entry summary.</div></div>${xBtn}</div>
  <label class="f">Search the tariff schedule<span style="display:flex;gap:6px"><input id="hQ" placeholder="For example dog toy, pet bed, or 9503"><button class="btn ghost" id="hGo">Search</button></span></label><div id="hRes"></div>
  <div class="row2"><label class="f">HTS code<input id="hCode" value="${esc(h.hts_code)}" placeholder="0000.00.0000"></label><label class="f">Base rate (%)<input id="hRate" type="number" step="0.1" min="0" value="${Math.round(Number(h.base_rate) * 1000) / 10}"></label></div>
  <div class="row2"><label class="f">Section 301 list<select id="hList">${[["none", "None"], ["1", "List 1 (25%)"], ["2", "List 2 (25%)"], ["3", "List 3 (25%)"], ["4A", "List 4A (7.5%)"]].map(([k, v]) => `<option value="${k}" ${h.s301_list === k ? "selected" : ""}>${v}</option>`).join("")}</select></label><label class="f">Made in<select id="hOrig">${[["CN", "China"], ["VN", "Vietnam"], ["IN", "India"], ["US", "United States"], ["OT", "Somewhere else"]].map(([k, v]) => `<option value="${k}" ${h.origin === k ? "selected" : ""}>${v}</option>`).join("")}</select></label></div>
  <label class="f">What the code covers<input id="hText" value="${esc(h.hts_text)}"></label>
  ${canEdit() ? `<div class="btns"><button class="btn" id="hSave">Save</button></div>` : ""}<div class="msg" id="hMsg"></div>`);
  $("hGo").onclick = async () => {
    if (S.demo) return $("hRes").innerHTML = `<div class="msg">In sample mode we don't search.</div>`;
    $("hRes").innerHTML = `<div class="msg">Searching…</div>`;
    const r = await call({ action: "hts_search", q: $("hQ").value });
    if (r.error) return $("hRes").innerHTML = `<div class="msg">${esc(r.error)}</div>`;
    $("hRes").innerHTML = (r.results ?? []).map((x, i) => `<div class="item" data-hi="${i}" style="cursor:pointer"><b>${esc(x.hts)}</b> · ${esc(x.general || "rate varies")}<small>${esc(x.text)}</small></div>`).join("") || `<div class="msg">Nothing found. Try a simpler word.</div>`;
    $("hRes").querySelectorAll("[data-hi]").forEach((el) => el.onclick = () => { const x = r.results[+el.dataset.hi]; $("hCode").value = x.hts; $("hText").value = x.text; if (x.base_rate != null) $("hRate").value = Math.round(x.base_rate * 1000) / 10; else $("hMsg").textContent = "This code's rate isn't a simple percentage, so enter it by hand."; });
  };
  if ($("hSave")) $("hSave").onclick = async () => {
    const row = { product_id: pid, hts_code: $("hCode").value.trim(), hts_text: $("hText").value.trim(), base_rate: (Number($("hRate").value) || 0) / 100, s301_list: $("hList").value, origin: $("hOrig").value, checked_on: today(), updated_at: new Date().toISOString() };
    const err = await save("profitist_hts", (t) => t.upsert(row, { onConflict: "product_id" }));
    if (err) return $("hMsg").textContent = err;
    S.hts = [row, ...S.hts.filter((x) => x.product_id !== pid)]; draw(); closeDrawer();
  };
}
function openLayers() {
  const L = S.layers.filter((l) => l.workspace_id === S.ws || S.demo).map((l) => ({ ...l })), shared = S.layers.filter((l) => !l.workspace_id && !S.demo);
  const keep = () => $("ev").querySelectorAll("[data-li]").forEach((el) => { const l = L[+el.dataset.li]; el.querySelectorAll("[data-f]").forEach((f) => l[f.dataset.f] = f.dataset.f === "rate" ? (Number(f.value) || 0) / 100 : f.value.trim()); });
  const drawIt = () => {
    openDrawer(`<div class="evtop"><div><h3>Duty <i>layers</i></h3><div class="evsum">Extra duties on top of the base rate${tip("layers")}. We keep the shared ones current; add your own if your broker tells you about another.</div></div>${xBtn}</div>
    ${shared.map((l) => `<div class="item">${esc(l.label)} · ${pct(l.rate)}<small>Kept by The Supplyist · checked ${fmtDay(l.checked_on)}${l.source_url ? ` · <a href="${esc(l.source_url)}" target="_blank" rel="noopener">source</a>` : ""}</small></div>`).join("")}
    ${L.map((l, i) => `<div class="item" data-li="${i}"><div class="row2" style="margin-top:0"><label class="f">Name<input data-f="label" value="${esc(l.label)}"></label><label class="f">Rate (%)<input data-f="rate" type="number" step="0.1" value="${Math.round(Number(l.rate) * 1000) / 10}"></label></div><div class="row2"><label class="f">Codes starting with (blank for all)<input data-f="hts_prefix" value="${esc(l.hts_prefix ?? "")}"></label><label class="f">Country<input data-f="origin" value="${esc(l.origin ?? "CN")}"></label></div><div class="row2"><label class="f">Starts<input data-f="starts_on" type="date" value="${l.starts_on ?? ""}"></label><label class="f">Ends<input data-f="ends_on" type="date" value="${l.ends_on ?? ""}"></label></div><label class="f">Source link<input data-f="source_url" value="${esc(l.source_url ?? "")}"></label>${!l.id || S.demo || canDeleteLayer(l, S.ws) ? `<button class="link" data-ldel="${i}" style="font-size:13px;margin-top:6px">${l.id ? "Delete layer" : "Remove this layer"}</button>` : ""}</div>`).join("")}
    <div class="btns"><button class="btn ghost" id="lAdd">Add a layer</button><button class="btn" id="lSave">Save, checked today</button></div><div class="msg" id="lMsg"></div>`);
    $("lAdd").onclick = () => { keep(); L.push({ label: "", origin: "CN", hts_prefix: "", rate: 0, starts_on: today() }); drawIt(); };
    // Your own layers only. One that isn't saved yet just leaves the list.
    $("ev").querySelectorAll("[data-ldel]").forEach((el) => el.onclick = async () => {
      keep();
      const i = +el.dataset.ldel, l = L[i];
      if (l.id) {
        if (!confirm(`Delete ${l.label || "this layer"}? Duty estimates stop counting it. This can't be undone.`)) return;
        el.disabled = true;
        const err = await save("profitist_duty_layers", (t) => t.delete().eq("id", l.id).eq("workspace_id", S.ws));
        if (err) { el.disabled = false; return $("lMsg").textContent = err; }
        S.layers = S.layers.filter((x) => x.id !== l.id); draw();
      }
      L.splice(i, 1); drawIt(); if (l.id) $("lMsg").textContent = "Deleted.";
    });
    $("lSave").onclick = async () => {
      keep();
      if (S.demo) S.layers = L.filter((x) => x.label).map((l, k) => ({ ...l, id: l.id ?? "l" + Date.now() + "-" + k, checked_on: today() }));
      if (!S.demo) for (const l of L.filter((x) => x.label)) {
        const { id, created_at, ...x } = { ...l, rate: Number(l.rate) || 0, starts_on: l.starts_on || null, ends_on: l.ends_on || null, checked_on: today(), workspace_id: S.ws };
        const q = id ? await sb.from("profitist_duty_layers").update(x).eq("id", id) : await sb.from("profitist_duty_layers").insert(x);
        if (q.error) return $("lMsg").textContent = q.error.message;
      }
      await load(); draw(); closeDrawer();
    };
  };
  drawIt();
}

const SHIPIN = JSON.parse(localStorage.getItem("st.ship") || '{"units":500,"value":2500,"cbm":2,"weight_kg":250}');
// Shipping compare comes with Growth and Pro. Free and Starter see what it does and the way to the plans.
const hasGrowth = () => ["growth", "pro"].includes(W()?.plan);
function vShip() {
  if (!hasGrowth()) return `<h2 class="sec">Shipping <i>compare</i></h2><p class="sub">Compare express, air, and sea for a planned order, from your own past quotes and bills.</p>
  <div class="card"><h3 style="font:400 26px/1.1 'Instrument Serif',Georgia,serif">Comes with <i>Growth</i></h3><p class="note" style="font-size:14px">Shipping compare is part of the Growth and Pro plans. ${esc(W()?.name ?? "Your brand")} is on the ${PLAN_NAME[W()?.plan] ?? "Free"} plan.${canEdit() ? "" : " Ask the brand owner to change the plan."}</p>
  ${canEdit() ? `<div class="btns"><button class="btn" id="shPlans">See plans</button></div>` : ""}</div>`;
  return `<h2 class="sec">Shipping <i>compare</i></h2><p class="sub">Compare express, air, and sea for a planned order${tip("lcl")}${tip("fcl")}. Costs come from your own past quotes and bills, scaled to this order's size. Cash cost counts the money tied up while goods travel, at about 1% a month.</p>
  <div class="card"><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px">${[["units", "Units"], ["value", "Goods value ($)"], ["cbm", "Volume (m³)"], ["weight_kg", "Weight (kg)"]].map(([k, v]) => `<label class="f" style="margin:0">${v}<input data-sh="${k}" type="number" min="0" value="${SHIPIN[k] ?? ""}"></label>`).join("")}</div><div id="shOut"></div></div>
  <div class="card"><b>Your quotes and bills</b>
  ${S.quotes.length ? `<div class="tw"><table><tr><th>Date</th><th>Mode</th><th class="num">Total</th><th>Size</th><th class="num">Days</th></tr>${S.quotes.map((q) => `<tr data-open="fquote:${esc(q.id)}"><td>${fmtDay(q.quoted_on)}</td><td>${esc(MODES[q.mode])}</td><td class="num">${usd(q.total)}</td><td>${q.cbm ? q.cbm + " m³" : ""}${q.cbm && q.weight_kg ? ", " : ""}${q.weight_kg ? q.weight_kg + " kg" : ""}</td><td class="num">${q.days ?? ""}</td></tr>`).join("")}</table></div>${canEdit() ? `<p class="note">${TAP} a quote to change or delete it.</p>` : ""}` : `<p class="note">No quotes yet. Add the ones you have, even old ones. Each one makes the compare sharper.</p>`}
  ${canEdit() ? `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:6px;align-items:end;margin-top:10px"><select id="qMode">${Object.entries(MODES).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select><input id="qTot" type="number" min="0" placeholder="Total $"><input id="qCbm" type="number" min="0" step="0.01" placeholder="m³"><input id="qKg" type="number" min="0" placeholder="kg"><input id="qDays" type="number" min="0" placeholder="Days"><button class="btn ghost" id="qAdd">Add</button></div>` : ""}</div>`;
}
function wireShip() {
  if (!hasGrowth()) { if ($("shPlans")) $("shPlans").onclick = () => go("settings"); return; }
  const out = () => {
    const rows = compareShippers(S.quotes, { units: Number(SHIPIN.units) || 0, value: Number(SHIPIN.value) || 0, cbm: Number(SHIPIN.cbm) || 0, weight_kg: Number(SHIPIN.weight_kg) || 0 });
    $("shOut").innerHTML = rows.length ? `<div class="tw" style="margin-top:12px"><table><tr><th>Option</th><th class="num">Freight</th><th class="num">Days</th><th class="num">Cash cost</th><th class="num">Total</th><th class="num">Per unit</th></tr>${rows.map((r, i) => `<tr><td>${esc(MODES[r.mode])}${i === 0 ? ` <span class="pill up">Cheapest</span>` : ""}</td><td class="num">${usd(r.freight)}</td><td class="num">${r.days}</td><td class="num">${usd(r.cash)}</td><td class="num"><b>${usd(r.total)}</b></td><td class="num">${r.per_unit == null ? "–" : usd(r.per_unit, 2)}</td></tr>`).join("")}</table></div>` : `<p class="note">Add a quote below to compare.</p>`;
  };
  $("view").querySelectorAll("[data-sh]").forEach((el) => el.oninput = () => { SHIPIN[el.dataset.sh] = Number(el.value) || 0; localStorage.setItem("st.ship", JSON.stringify(SHIPIN)); out(); });
  if ($("qAdd")) $("qAdd").onclick = async () => {
    const n = (id) => $(id).value === "" ? null : Number($(id).value);
    const row = { mode: $("qMode").value, total: n("qTot"), cbm: n("qCbm"), weight_kg: n("qKg"), days: n("qDays"), quoted_on: today(), workspace_id: S.ws };
    if (row.total == null || row.total < 0) return;
    let id = "q" + Date.now();
    if (!S.demo) { const r = await sb.from("profitist_freight_quotes").insert(row).select("id").single(); if (r.error) return alert(r.error.message); id = r.data.id; }
    S.quotes.unshift({ ...row, id }); draw();
  };
  out();
}

function openFreight(id) {
  const q = S.quotes.find((x) => x.id === id); if (!q) return;
  const ed = canEdit(), num = (k, ph, step) => `<input id="${k}" type="number" min="0" ${step ? `step="${step}"` : ""} placeholder="${ph}" value="${{ fqT: q.total, fqC: q.cbm, fqK: q.weight_kg, fqD: q.days }[k] ?? ""}">`;
  openDrawer(`<div class="evtop"><div><h3>Freight <i>quote</i></h3><div class="evsum">A quote or bill for shipping. Shipping compare scales it to the order you're planning.</div></div>${xBtn}</div>
  <div class="row2"><label class="f">Mode<select id="fqM">${Object.entries(MODES).map(([k, v]) => `<option value="${k}" ${q.mode === k ? "selected" : ""}>${v}</option>`).join("")}</select></label><label class="f">Total ($)${num("fqT", "Total $", "0.01")}</label></div>
  <div class="row2"><label class="f">Volume (m³)${num("fqC", "m³", "0.01")}</label><label class="f">Weight (kg)${num("fqK", "kg", "0.1")}</label></div>
  <div class="row2"><label class="f">Days${num("fqD", "Days")}</label><label class="f">Quoted on<input id="fqO" type="date" value="${q.quoted_on ?? ""}"></label></div>
  ${ed ? `<div class="btns"><button class="btn" id="fqSave">Save</button></div>` : ""}<div class="msg" id="fqMsg"></div>${ed ? delBtn("fqDel") : ""}`);
  if ($("fqSave")) $("fqSave").onclick = async () => {
    const n = (k) => $(k).value === "" ? null : Number($(k).value);
    const row = { mode: $("fqM").value, total: n("fqT"), cbm: n("fqC"), weight_kg: n("fqK"), days: n("fqD"), quoted_on: $("fqO").value || q.quoted_on || today() };
    if (row.total == null || row.total < 0) return $("fqMsg").textContent = "Add the total.";
    const err = await save("profitist_freight_quotes", (t) => t.update(row).eq("id", id)); if (err) return $("fqMsg").textContent = err;
    S.quotes = S.quotes.map((x) => x.id === id ? { ...x, ...row } : x); draw(); closeDrawer();
  };
  if ($("fqDel")) $("fqDel").onclick = async () => {
    if (!confirm("Delete this freight quote? This can't be undone.")) return;
    const err = await save("profitist_freight_quotes", (t) => t.delete().eq("id", id)); if (err) return $("fqMsg").textContent = err;
    S.quotes = S.quotes.filter((x) => x.id !== id); draw(); closeDrawer();
  };
}

const PLIN = JSON.parse(localStorage.getItem("st.3pl") || '{"orders":300,"unitsPerOrder":1.3,"hoursPerOrder":0.12,"hourValue":35,"homeSupplies":0.6,"plPick":3.25,"plExtraUnit":0.75,"plStorage":120,"plReceiving":45,"plMonthlyMin":0}');
function vPL() {
  const f = [["orders", "Orders a month"], ["unitsPerOrder", "Units per order"], ["hoursPerOrder", "Your hours per order"], ["hourValue", "What your hour is worth ($)"], ["homeSupplies", "Boxes and tape per order ($)"], ["plPick", "3PL per order ($)"], ["plExtraUnit", "3PL per extra unit ($)"], ["plStorage", "3PL storage a month ($)"], ["plReceiving", "3PL receiving a month ($)"], ["plMonthlyMin", "3PL monthly minimum ($)"]];
  return `<h2 class="sec">3PL <i>check</i></h2><p class="sub">Packing orders yourself versus a 3PL${tip("3pl")}, per month. Fill in a 3PL's quote. Shipping labels cost about the same either way, so they're left out.</p>
  <div class="card"><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:8px">${f.map(([k, v]) => `<label class="f" style="margin:0">${v}<input data-pl="${k}" type="number" min="0" step="any" value="${PLIN[k]}"></label>`).join("")}</div></div><div id="plOut" class="card"></div>`;
}
function wirePL() {
  const out = () => { const r = threePL(PLIN); $("plOut").innerHTML = `Packing yourself: <b>${usd(r.self)}</b> a month · 3PL: <b>${usd(r.pl)}</b> a month<p class="note">${r.saves > 0 ? `A 3PL saves about ${usd(r.saves)} a month at this volume.` : `Packing yourself costs ${usd(-r.saves)} less at this volume.`} ${r.breakEven ? `A 3PL starts paying off at about ${int(r.breakEven)} orders a month.` : "At these rates a 3PL doesn't pay off on cost alone, though time back and faster shipping may still be worth it."}</p>`; };
  $("view").querySelectorAll("[data-pl]").forEach((el) => el.oninput = () => { PLIN[el.dataset.pl] = Number(el.value) || 0; localStorage.setItem("st.3pl", JSON.stringify(PLIN)); out(); });
  out();
}

function vPeople() {
  const stats = (p) => {
    const bs = live().filter((b) => jOf(b.id).factory_id === p.id || jOf(b.id).forwarder_id === p.id || (b.supplier && b.supplier.toLowerCase() === p.name.toLowerCase()));
    const spent = bs.reduce((a, b) => a + linesOf(b.id).reduce((x, l) => x + Number(l.amount || 0), 0) * (Number(b.fx_to_usd) || 1), 0);
    return { n: bs.length, spent, lead: bs.some((b) => b.received_on) ? leadTime(bs, null) : null };
  };
  const known = new Set(S.partners.map((p) => p.name.toLowerCase()));
  const unlisted = [...new Set(live().map((b) => b.supplier).filter((s) => s && !known.has(s.toLowerCase())))];
  return `<h2 class="sec">Your <i>people</i></h2><p class="sub">Factories, trading companies, agents, forwarders, and 3PLs${tip("3pl")}: who made what, what they charged, and how long their orders took. Click one to see its orders.</p>
  ${canEdit() ? `<div class="btns" style="margin:0 0 12px"><button class="btn" id="addP">Add a partner</button><button class="btn ghost" id="aliOrder">Add an Alibaba order</button>${tip("alibaba")}</div>` : ""}
  ${S.partners.length ? `<div class="card tw"><table><tr><th>Name</th><th>Kind</th><th>Where</th><th class="num">Orders</th>${canEdit() ? `<th class="num">Spent</th>` : ""}<th class="num">Days to arrive</th><th class="num">Score${tip("score")}</th></tr>${S.partners.map((p) => { const s = stats(p); return `<tr data-open="partner:${esc(p.id)}"><td>${esc(p.name)}<small>${esc(p.makes || "")}</small></td><td>${esc(PKIND[p.kind] ?? p.kind)}</td><td>${esc([p.city, p.country].filter(Boolean).join(", "))}</td><td class="num">${s.n || ""}</td>${canEdit() ? `<td class="num">${s.spent ? usd(s.spent) : ""}</td>` : ""}<td class="num">${s.lead ?? ""}</td><td class="num">${(() => { const sc = X.partnerScore(p); return sc == null ? "" : sc; })()}</td></tr>`; }).join("")}</table></div>` : `<div class="card empty"><h3>No partners <i>yet</i></h3>Add the factories and forwarders you work with.</div>`}
  ${unlisted.length && canEdit() ? `<p class="note">Suppliers on your orders that aren't listed yet: ${unlisted.slice(0, 12).map((s) => `<button class="link" data-newp="${esc(s)}">${esc(s)}</button>`).join(", ")}</p>` : ""}`;
}
function wirePeople() {
  if ($("addP")) $("addP").onclick = () => openPartner();
  if ($("aliOrder")) $("aliOrder").onclick = openAlibaba;
  $("view").querySelectorAll("[data-newp]").forEach((el) => el.onclick = () => openPartner("new:" + el.dataset.newp));
}
// One partner: their orders with you (newest first), spend, time to arrive, score, and samples. Same match as the list.
// Team members see counts and stages, never money. Edit opens the partner form.
function openPartnerView(id) {
  const p = partner(id);
  if (!p) return openPartner(id);
  const bs = live().filter((b) => jOf(b.id).factory_id === p.id || jOf(b.id).forwarder_id === p.id || (b.supplier && b.supplier.toLowerCase() === p.name.toLowerCase()))
    .sort((a, b) => String(b.ordered_on ?? "").localeCompare(String(a.ordered_on ?? "")));
  const spent = bs.reduce((a, b) => a + linesOf(b.id).reduce((x, l) => x + Number(l.amount || 0), 0) * (Number(b.fx_to_usd) || 1), 0);
  const lead = bs.some((b) => b.received_on) ? leadTime(bs, null) : null;
  const score = X.partnerScore(p);
  const samples = (S.samples ?? []).filter((s) => s.partner_id === p.id);
  const where = [PKIND[p.kind] ?? p.kind, [p.city, p.country].filter(Boolean).join(", ")].filter(Boolean).join(" · ");
  const rows = bs.map((b) => {
    const j = jOf(b.id), u = linesOf(b.id).filter((l) => l.kind === "product").reduce((a, l) => a + Number(l.qty || 0), 0);
    const tot = linesOf(b.id).reduce((x, l) => x + Number(l.amount || 0), 0) * (Number(b.fx_to_usd) || 1);
    return `<tr data-po="${esc(b.id)}" style="cursor:pointer"><td>${fmtDay(b.ordered_on)}<small>${esc(b.order_ref || "")}</small></td><td>${stagePill(j.stage)}</td><td class="num" data-l="Units">${int(u)}</td>${canEdit() ? `<td class="num" data-l="Total">${usd(tot)}</td>` : ""}</tr>`;
  }).join("");
  openDrawer(`<div class="evtop"><div><h3>${esc(p.name)}</h3><div class="evsum">${esc(where)}${p.makes ? "<br>" + esc(p.makes) : ""}</div></div>${xBtn}</div>
  <div class="kpis"><div class="kpi"><b>${int(bs.length)}</b><span>Orders</span></div>${canEdit() && spent ? `<div class="kpi"><b>${usd(spent)}</b><span>Spent with them</span></div>` : ""}${lead != null ? `<div class="kpi"><b>${lead} days</b><span>Order to arrival</span></div>` : ""}<div class="kpi"><b>${score == null ? "Not yet" : score}</b><span>Score${tip("score")}</span></div></div>
  <h4>Their orders</h4>${bs.length ? `<div class="card tw"><table class="rt"><tr><th>Ordered</th><th>Where it is</th><th class="num">Units</th>${canEdit() ? `<th class="num">Total</th>` : ""}</tr>${rows}</table></div>` : `<p class="note">No orders with them yet. Orders show here when this partner is the supplier, factory, or forwarder.</p>`}
  ${samples.length ? `<h4>Samples</h4><div class="card tw"><table class="rt">${samples.map((s) => `<tr><td>${esc(s.item || "Sample")}<small>${fmtDay(s.received_on || s.requested_on)}</small></td><td class="num">${s.rating ? s.rating + " of 5" : ""}</td></tr>`).join("")}</table></div>` : ""}
  ${p.contact || p.notes ? `<div>${p.contact ? `<div class="item"><b>Contact</b> ${esc(p.contact)}</div>` : ""}${p.notes ? `<p class="note">${esc(p.notes)}</p>` : ""}</div>` : ""}
  ${canEdit() ? `<div class="btns"><button class="btn ghost" id="pvEdit">Edit partner</button></div>` : ""}`);
  $("ev").querySelectorAll("[data-po]").forEach((el) => el.onclick = () => openOrder(el.dataset.po));
  if ($("pvEdit")) $("pvEdit").onclick = () => openPartner(p.id);
}
function openPartner(id) {
  const p = id && !String(id).startsWith("new:") ? { ...partner(id) } : { kind: "factory", name: id ? String(id).slice(4) : "", contact: "", city: "", country: "CN", makes: "", notes: "" };
  openDrawer(`<div class="evtop"><div><h3>${p.id ? esc(p.name) : "Add a <i>partner</i>"}</h3><div class="evsum">Who makes, sells, ships, or stores your goods.</div></div>${xBtn}</div>
  <div class="row2"><label class="f">Name<input id="ppN" value="${esc(p.name)}"></label><label class="f">Kind<select id="ppK">${Object.entries(PKIND).map(([k, v]) => `<option value="${k}" ${p.kind === k ? "selected" : ""}>${v}</option>`).join("")}</select></label></div>
  <div class="row2"><label class="f">City<input id="ppC" value="${esc(p.city)}"></label><label class="f">Country<input id="ppCo" value="${esc(p.country)}"></label></div>
  <label class="f">What they make or do<input id="ppM" value="${esc(p.makes)}"></label><label class="f">Contact<input id="ppCt" value="${esc(p.contact)}"></label><label class="f">Notes<input id="ppNo" value="${esc(p.notes)}"></label>
  ${canEdit() ? `<div class="btns"><button class="btn" id="ppSave">Save</button></div>` : ""}<div class="msg" id="ppMsg"></div>${canEdit() && p.id ? delBtn("ppDel") : ""}`);
  if ($("ppSave")) $("ppSave").onclick = async () => {
    const row = { name: $("ppN").value.trim(), kind: $("ppK").value, city: $("ppC").value.trim(), country: $("ppCo").value.trim() || "CN", makes: $("ppM").value.trim(), contact: $("ppCt").value.trim(), notes: $("ppNo").value.trim() };
    if (!row.name) return $("ppMsg").textContent = "Add a name.";
    let nid = p.id ?? "p" + Date.now();
    if (!S.demo) { const r = p.id ? await sb.from("profitist_partners").update(row).eq("id", p.id) : await sb.from("profitist_partners").insert({ ...row, workspace_id: S.ws }).select("id").single(); if (r.error) return $("ppMsg").textContent = r.error.message; if (!p.id) nid = r.data.id; }
    S.partners = [{ ...row, id: nid }, ...S.partners.filter((x) => x.id !== nid)]; draw(); closeDrawer();
  };
  if ($("ppDel")) $("ppDel").onclick = async () => { if (!confirm("Delete this partner? Orders keep their history. This can't be undone.")) return; const err = await save("profitist_partners", (t) => t.delete().eq("id", p.id)); if (err) return $("ppMsg").textContent = err; S.partners = S.partners.filter((x) => x.id !== p.id); draw(); closeDrawer(); };
}

// ---------- plan and settings ----------
const PLANS = [
  ["Open orders", "2 at a time", "10 at a time", "Unlimited", "Unlimited"],
  ["Landed cost and duties", "yes", "yes", "yes", "yes"],
  ["Stock and reorder dates", "yes", "yes", "yes", "yes"],
  ["Supplier links", "yes", "yes", "yes", "yes"],
  ...(TRACKING_LIVE ? [["Container tracking", "", "", "yes", "yes"]] : []),
  ["Shipping compare", "", "", "yes", "yes"],
  ["Order and bill reads", "10 a month", "10 a month", "200 a month", "200 a month"],
  ["Brands", "1 brand", "1 brand", "1 brand", "All your brands, one plan"],
  ["Team seats", "", "", "", "yes"],
];
const PAID = ["starter", "growth", "pro"];
// Where a brand's plan is billed: "stripe" is this site, "appstore" is the App Store, "profitist" comes with The Profitist.
const planSource = (w) => String(w?.plan_source ?? "").toLowerCase();
// The Monthly and Yearly toggle, the three plans with prices, and who can choose one.
function planCards(w) {
  const src = planSource(w), per = S.period, unit = per === "monthly" ? "a month" : "a year";
  const thanks = S.paid ? `<p class="note ok">Thanks, your plan is updating. This page refreshes on its own in a few seconds.</p>` : "";
  if (w.is_home || src === "profitist") return thanks;
  let how = "", choose = false;
  if (src === "stripe" && w.plan !== "free") how = canEdit() ? `<p class="note">Your plan is billed here on thesupplyist.app. Change it, update your card, or cancel in billing.</p><div class="btns"><button class="btn" id="plManage">Manage billing</button></div>` : `<p class="note">Ask the brand owner to change the plan.</p>`;
  else if (src === "appstore" && w.plan !== "free") how = `<p class="note">This plan is billed through the App Store. Change or cancel it on your iPhone, in Settings &gt; Apple ID &gt; Subscriptions.</p>`;
  else if (!canEdit()) how = `<p class="note">Ask the brand owner to change the plan.</p>`;
  else choose = true;
  const cards = PAID.map((k) => `<div class="pcard ${w.plan === k ? "mine" : ""}"><div class="pname">${k === "pro" ? "<i>Pro</i>" : PLAN_NAME[k]}${w.plan === k ? ` <span class="pill kraft">Yours</span>` : ""}</div>
    <div class="pprice">${price(PRICES[k][per])}<small>${unit}</small></div><p>${esc(PLAN_LINES[k])}</p>
    ${choose && w.plan !== k ? `<button class="btn ${k === "growth" ? "" : "ghost"}" data-choose="${k}">Choose</button>` : ""}</div>`).join("");
  return `${thanks}<div class="seg" id="plPer"><button data-per="monthly" class="${per === "monthly" ? "on" : ""}">Monthly</button><button data-per="yearly" class="${per === "yearly" ? "on" : ""}">Yearly</button>${yearlySavingPercent() > 0 ? `<span class="pill ${per === "yearly" ? "up" : ""}" style="align-self:center">Save ${yearlySavingPercent()}%</span>` : ""}</div>
  <div class="pcards">${cards}</div><p class="note">Starter and Growth are for one brand. Pro covers every brand you own.</p>${how}<div class="msg" id="plMsg"></div>
  ${choose ? `<p class="note">Plans renew automatically until canceled. Cancel anytime under Manage billing. The Free plan stays free.</p>` : ""}`;
}
const SUITE = [
  ["The Profitist", "Money and business numbers in one dashboard.", "https://theprofitist.app", "profitist"],
  ["The Hourist", "Plan your day, week, and year in one place.", "https://apps.apple.com/app/id6842365926"],
  ["The Gatherist", "Host the gathering, not the group chat.", "https://apps.apple.com/app/id6843156288"],
  ["The Contentist", "Plan, shoot, and post your content.", "https://apps.apple.com/app/id6842286868"],
  ["The Collabist", "Brand reps, challenges, and rewards.", "https://apps.apple.com/app/id6843147248"],
  ["The Recipist", "Save recipes, plan meals, shop the list.", "https://apps.apple.com/app/id6843519981"],
  ["The Okayist", "A daily check-in that tells your people you're okay.", "https://apps.apple.com/app/id6843539868"],
  ["Furplay", "Playdates and friends for your dog.", "https://apps.apple.com/app/id6842365030"],
  ["The Developist", "Custom apps for small businesses.", "https://apps.apple.com/app/id6843532584"],
  ["Fur Elise", "Shop toys, walk gear, and apparel for your pet.", "https://furelisepets.com"],
  ["Elise Galleria", "Curated pet brands in one shop.", "https://elisegalleria.com"],
];
function vSettings() {
  const w = W() ?? { plan: "free", role: "owner", name: "Sample brand" };
  const cols = ["free", "starter", "growth", "pro"];
  // The filled column is the brand's own plan once it pays. On Free it's Growth, the plan we suggest above.
  const fill = cols.indexOf(PAID.includes(w.plan) ? w.plan : "growth");
  const cell = (v) => v === "yes" ? `<span class="yes">✓</span>` : v ? esc(v) : `<span style="color:var(--line)">–</span>`;
  const myRole = { owner: "Owner", admin: "Admin", team: "Team" };
  return `<h2 class="sec">Plan and <i>settings</i></h2><p class="sub">${esc(w.name)} is on the ${PLAN_NAME[w.plan] ?? "Free"} plan${w.is_home ? `, included with The Profitist${tip("profitist")}` : ""}. You're ${w.role === "admin" ? "an" : "the"} ${myRole[w.role]?.toLowerCase() ?? "owner"}.</p>
  ${CH.card()}
  ${planCards(w)}
  <div class="card tw"><table class="plans"><tr><th></th>${cols.map((c, i) => `<th class="${i === 3 ? "top-plan" : ""}${i === fill ? " fill" : ""}">${PLAN_NAME[c]}${w.plan === c ? `<br><span class="pill kraft">Yours</span>` : ""}</th>`).join("")}</tr>${PLANS.map((r) => `<tr><td>${esc(r[0])}${r[0] === "Open orders" ? tip("open") : r[0] === "Team seats" ? tip("team") : ""}</td>${r.slice(1).map((v, i) => `<td${i === fill ? ` class="fill"` : ""}>${cell(v)}</td>`).join("")}</tr>`).join("")}</table>
  <p class="note">The Free plan stays free.</p></div>
  ${w.plan === "pro" && canEdit() && !S.demo ? `<div class="card"><b>Team${tip("team")}</b>
    ${S.members.map((m) => `<div class="item">${m.user_id === S.user?.id ? "You" : "Teammate"} · ${w.role === "owner" && m.user_id !== S.user?.id && m.role !== "owner" ? `<select data-role="${esc(m.user_id)}" aria-label="Role" style="width:auto;padding:5px 8px;margin:0 6px">${["team", "admin"].map((r) => `<option value="${r}" ${m.role === r ? "selected" : ""}>${myRole[r]}</option>`).join("")}</select>` : myRole[m.role]}${w.role === "owner" && m.user_id !== S.user?.id ? ` <button class="link" data-rm="${esc(m.user_id)}">Remove</button>` : ""}</div>`).join("")}
    ${S.invites.map((i) => `<div class="item">${esc(i.email)} · ${myRole[i.role]} <button class="link" data-inv="${esc(i.id)}">Cancel invite</button><small>Invited, joins at first sign-in</small></div>`).join("")}
    <div class="row2"><input id="invEm" type="email" placeholder="Their email"><select id="invRole"><option value="team">Team: follows orders, adds updates</option><option value="admin">Admin: also sees and edits costs</option></select></div><div class="btns"><button class="btn ghost" id="invGo">Invite</button></div><div class="msg" id="invMsg"></div></div>` : ""}
  ${canEdit() && !S.demo ? `<div class="card"><b>Brand name</b><input id="wsRename" maxlength="80" value="${esc(w.name)}" aria-label="Brand name" style="margin-top:10px"><div class="btns"><button class="btn ghost" id="wsRenameGo">Save name</button></div><div class="msg" id="wsRenameMsg"></div></div>` : ""}
  ${canEdit() && !isTeam() ? `<div class="card"><b>Import from a file</b><p class="note" style="margin-top:4px">Bring in partners, payments, and factory quotes from a spreadsheet. Products and supplier orders work here too.</p><div class="btns"><button class="btn ghost" id="imOpen">Import from a file</button></div></div>` : ""}
  <div class="card"><b>More from us</b><div class="suite" style="margin-top:10px">${SUITE.map(([n, l, u, t]) => `<a href="${u}" target="_blank" rel="noopener"><b>${esc(n)}${t ? tip(t) : ""}</b><span>${esc(l)}</span></a>`).join("")}</div></div>
  ${S.demo ? `<div class="card"><b>Your account</b><div class="btns"><button class="btn ghost" id="emChange">Change email</button><button class="btn ghost danger" id="delAcct">Delete account</button></div></div>` : `<div class="card"><b>Your account</b>
    <div class="item" style="overflow-wrap:anywhere">Email<small>${esc(S.user?.email ?? "")}</small></div>
    <div class="item">Two-step sign-in<small id="mfaState">Checking…</small></div>
    <div class="btns"><button class="btn ghost" id="emChange">Change email</button><button class="btn ghost hide" id="mfaAdd">Add an authenticator</button><button class="btn ghost hide" id="mfaDel">Remove the authenticator</button><button class="btn ghost danger" id="delAcct">Delete account</button></div><div class="msg" id="acctMsg"></div></div>`}
  <div class="card"><div class="btns" style="margin:0"><button class="btn ghost" id="wnOpen">What's new</button><a class="btn ghost" href="mailto:hello@thesupplyist.app" style="text-decoration:none">Write to us</a>${S.demo ? "" : `<button class="btn ghost" id="signOut">Sign out</button>`}</div></div>`;
}
function wireSettings() {
  CH.wire();
  $("wnOpen").onclick = () => whatsNew(true);
  if ($("imOpen")) $("imOpen").onclick = () => openImport("settings", "partners");
  if ($("plPer")) $("plPer").onclick = (e) => { const b = e.target.closest("[data-per]"); if (!b) return; S.period = b.dataset.per; draw(); };
  const go = async (btn, body) => {
    if (S.demo) return $("plMsg").textContent = "This is sample data. Start free with your own brand to choose a plan.";
    btn.disabled = true; $("plMsg").textContent = "One moment…";
    const r = await billing({ ...body, workspace_id: S.ws });
    if (r.error || !/^https:\/\//.test(r.url ?? "")) { btn.disabled = false; return $("plMsg").textContent = r.error ?? "That didn't work just now. Try again in a moment."; }
    location.href = r.url;
  };
  $("view").querySelectorAll("[data-choose]").forEach((el) => el.onclick = () => go(el, { action: "checkout", plan: el.dataset.choose, period: S.period }));
  if ($("plManage")) $("plManage").onclick = () => go($("plManage"), { action: "portal" });
  $("emChange").onclick = openChangeEmail; $("delAcct").onclick = openDeleteAccount;
  if ($("mfaAdd")) { $("mfaAdd").onclick = openMfaEnroll; $("mfaDel").onclick = openMfaRemove; drawMfaState(); }
  if ($("wsRenameGo")) $("wsRenameGo").onclick = async () => {
    const btn = $("wsRenameGo"); btn.disabled = true; $("wsRenameMsg").textContent = "";
    const r = await call({ action: "workspace_rename", workspace_id: S.ws, name: $("wsRename").value });
    btn.disabled = false;
    if (r.error) return $("wsRenameMsg").textContent = r.error;
    const w = S.wss.find((x) => x.id === S.ws); if (w) w.name = r.name;
    drawShell(); draw(); $("wsRenameMsg").textContent = "Saved.";
  };
  if ($("signOut")) $("signOut").onclick = async () => { await sb.auth.signOut({ scope: "local" }); localStorage.removeItem("st.ws"); location.reload(); };
  if ($("invGo")) $("invGo").onclick = async () => { const r = await call({ action: "invite", workspace_id: S.ws, email: $("invEm").value, role: $("invRole").value }); $("invMsg").textContent = r.error ?? r.note; if (!r.error) { await load(); draw(); } };
  $("view").querySelectorAll("[data-rm]").forEach((el) => el.onclick = async () => { if (!confirm("Remove this person from the brand?")) return; const r = await call({ action: "member_remove", workspace_id: S.ws, user_id: el.dataset.rm }); if (r.error) return alert(r.error); await load(); draw(); });
  $("view").querySelectorAll("[data-inv]").forEach((el) => el.onclick = async () => {
    const i = S.invites.find((x) => x.id === el.dataset.inv);
    if (!i || !confirm(`Cancel the invite for ${i.email}? They won't be able to join with it.`)) return;
    el.disabled = true;
    const r = await call({ action: "invite_cancel", workspace_id: S.ws, invite_id: i.id });
    if (r.error) { el.disabled = false; return $("invMsg").textContent = r.error; }
    S.invites = S.invites.filter((x) => x.id !== i.id); draw(); $("invMsg").textContent = "Invite canceled.";
  });
  // The owner makes a teammate an admin, or back to team. The server checks who's asking.
  $("view").querySelectorAll("[data-role]").forEach((el) => el.onchange = async () => {
    const uid = el.dataset.role, role = el.value;
    el.disabled = true;
    const r = await call({ action: "member_role", workspace_id: S.ws, user_id: uid, role });
    if (!r.error) S.members = S.members.map((m) => m.user_id === uid ? { ...m, role } : m);
    draw(); $("invMsg").textContent = r.error ?? "Role changed.";
  });
}

// ---------- your account: two-step sign-in and deleting the account ----------
async function verifiedTotp() { const { data } = await sb.auth.mfa.listFactors(); return (data?.totp ?? []).find((f) => f.status === "verified") ?? null; }
async function drawMfaState() {
  const f = await verifiedTotp();
  if (!$("mfaState")) return;
  $("mfaState").textContent = f ? "On. We ask for a code from your authenticator app when you sign in." : "Off. Add an authenticator app for a code at each sign-in.";
  $("mfaAdd").classList.toggle("hide", !!f); $("mfaDel").classList.toggle("hide", !f);
}
// A code step inside the drawer, for actions that need a fresh two-step check (aal2).
const codeStep = (id) => `<label class="f">Code from your authenticator<input id="${id}" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6-digit code"></label>`;
async function openMfaEnroll() {
  $("acctMsg").textContent = "";
  // Clear any half-finished setup first, so a new one can start.
  const { data: list } = await sb.auth.mfa.listFactors();
  for (const f of (list?.all ?? []).filter((x) => x.factor_type === "totp" && x.status !== "verified")) await sb.auth.mfa.unenroll({ factorId: f.id });
  const { data, error } = await sb.auth.mfa.enroll({ factorType: "totp", friendlyName: "Authenticator " + Date.now() });
  if (error) return $("acctMsg").textContent = error.message;
  openDrawer(`<div class="evtop"><div><h3>Two-step <i>sign-in</i></h3><div class="evsum">Scan this with an authenticator app, like Google Authenticator or 1Password. Then enter the code it shows.</div></div>${xBtn}</div>
  <div style="text-align:center;margin:12px 0"><img id="mfaQr" alt="QR code for your authenticator app" width="180" height="180" style="background:#fff;padding:8px;border-radius:12px"></div>
  <div class="item">Can't scan it? Enter this key instead<small style="word-break:break-all;user-select:all">${esc(data.totp.secret)}</small></div>
  ${codeStep("enCode")}<div class="btns"><button class="btn" id="enGo">Turn it on</button></div><div class="msg" id="enMsg"></div>`);
  $("mfaQr").src = data.totp.qr_code;
  $("enGo").onclick = async () => {
    $("enGo").disabled = true;
    const r = await sb.auth.mfa.challengeAndVerify({ factorId: data.id, code: $("enCode").value.trim() });
    $("enGo").disabled = false;
    if (r.error) return $("enMsg").textContent = "That code didn't work. Check your authenticator and try again.";
    closeDrawer(); drawMfaState(); $("acctMsg").textContent = "Two-step sign-in is on.";
  };
}
async function openMfaRemove() {
  const f = await verifiedTotp(); if (!f) return drawMfaState();
  const { data: aal } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  const ask = aal?.currentLevel !== "aal2";
  openDrawer(`<div class="evtop"><div><h3>Remove the <i>authenticator</i></h3><div class="evsum">You'll sign in with just the emailed code again.</div></div>${xBtn}</div>
  ${ask ? codeStep("rmCode") : ""}<div class="btns"><button class="btn" id="rmGo">Remove it</button></div><div class="msg" id="rmMsg"></div>`);
  $("rmGo").onclick = async () => {
    $("rmGo").disabled = true;
    if (ask) { const err = await verifyTotp($("rmCode").value); if (err) { $("rmGo").disabled = false; return $("rmMsg").textContent = err; } }
    const r = await sb.auth.mfa.unenroll({ factorId: f.id });
    $("rmGo").disabled = false;
    if (r.error) return $("rmMsg").textContent = r.error.message;
    closeDrawer(); drawMfaState(); $("acctMsg").textContent = "Two-step sign-in is off.";
  };
}
// The new email only takes over once its link is opened, so a typo never locks anyone out.
function openChangeEmail() {
  const top = (sum) => `<div class="evtop"><div><h3>Your <i>email</i></h3><div class="evsum">${sum}</div></div>${xBtn}</div>`;
  if (S.demo) return openDrawer(top("This is sample data, so there's no email to change."));
  openDrawer(`${top("The new email signs you in from then on, on every device. We send a link to confirm it first.")}
  <div class="item">Current email<small style="overflow-wrap:anywhere">${esc(S.user?.email ?? "")}</small></div>
  <label class="f">New email<input id="ceNew" type="email" autocomplete="email" placeholder="you@yourbrand.com"></label>
  <p class="note">It's also how you sign in to any of our other apps you use with this account, so it changes there too.</p>
  <div class="btns"><button class="btn" id="ceGo">Send a link to confirm</button></div><div class="msg" id="ceMsg"></div>`);
  $("ceNew").onkeydown = (e) => { if (e.key === "Enter" && !$("ceGo").disabled) $("ceGo").click(); };
  $("ceGo").onclick = async () => {
    const email = cleanEmail($("ceNew").value), bad = emailProblem(email, S.user?.email);
    if (bad) return $("ceMsg").textContent = bad;
    $("ceGo").disabled = true; $("ceMsg").textContent = "Sending…";
    const { error } = await sb.auth.updateUser({ email }, { emailRedirectTo: "https://thesupplyist.app/app/" });
    if (!$("ceGo")) return;
    if (error) { $("ceGo").disabled = false; return $("ceMsg").textContent = emailError(error); }
    openDrawer(`${top("Check your inbox to finish.")}
    <div class="item" style="overflow-wrap:anywhere">Check ${esc(email)} for a link to confirm. If one comes to your current email too, open both. Until then, keep signing in with the email you use now.</div>`);
  };
}
async function openDeleteAccount() {
  if (S.demo) return openDrawer(`<div class="evtop"><div><h3>Delete your <i>account</i></h3><div class="evsum">This is sample data, so there's no account to delete.</div></div>${xBtn}</div>`);
  const ask = await needsMfa();
  openDrawer(`<div class="evtop"><div><h3>Delete your <i>account</i></h3><div class="evsum">This can't be undone.</div></div>${xBtn}</div>
  <div class="item">We'll delete the brands you own and everything in them: orders, products, costs, partners, bills, and history. Teammates lose access to those brands too.</div>
  <div class="item">You'll also be taken out of any teams you joined. Those brands stay with their owners.</div>
  ${S.wss.some((w) => w.role === "owner" && w.plan !== "free" && planSource(w)) ? `<div class="item">Deleting doesn't stop a paid plan. If you pay by card, choose Manage billing on the Plan tab first. If you pay through the App Store, cancel in your iPhone's Settings, then your name, then Subscriptions.</div>` : ""}
  ${ask ? codeStep("daCode") : ""}
  <label class="f">Type DELETE to confirm<input id="daType" autocomplete="off"></label>
  <div class="btns"><button class="btn danger" id="daGo">Delete account</button><button class="btn ghost" id="daNo">Keep account</button></div><div class="msg" id="daMsg"></div>`);
  $("daNo").onclick = closeDrawer;
  $("daGo").onclick = async () => {
    if ($("daType").value.trim().toUpperCase() !== "DELETE") return $("daMsg").textContent = "Type DELETE to confirm.";
    $("daGo").disabled = true; $("daMsg").textContent = "Deleting…";
    const fail = (t) => { $("daGo").disabled = false; $("daMsg").textContent = t; };
    if (ask) { const err = await verifyTotp($("daCode").value); if (err) return fail(err); }
    const { data: { session } } = await sb.auth.getSession();
    let r;
    try {
      const res = await fetch(SB + "/functions/v1/account-delete", { method: "POST", headers: { authorization: "Bearer " + (session?.access_token ?? ""), apikey: KEY, "content-type": "application/json" }, body: JSON.stringify({ app: "stockist" }) });
      r = await res.json().catch(() => ({ error: "Something went wrong. Try again, or email hello@thesupplyist.app." }));
      if (!res.ok && !r.error) r.error = "Something went wrong. Try again, or email hello@thesupplyist.app.";
    } catch { r = { error: "Network problem. Try again." }; }
    if (r.error || !r.ok) return fail(r.error ?? "Something went wrong. Try again, or email hello@thesupplyist.app.");
    await sb.auth.signOut({ scope: "local" }).catch(() => {});
    for (const k of Object.keys(localStorage)) if (k.startsWith("st.") || k.startsWith("stockist.")) localStorage.removeItem(k);
    closeDrawer(); S.user = null; S.wss = []; show("bye");
  };
}

// ---------- what's new: once per update (fresh accounts see nothing) ----------
const WHATS_NEW = [
  // Add the newest update at the top: { v: "1.1", items: ["…", "…", "…"] }
  { v: "1.3", items: [
    "Sales channels: connect more than one Shopify store, and add Etsy, Amazon, Faire, TikTok Shop, and wholesale by uploading each one's sales report. Find them under Plan and settings.",
    "Your reorder dates now use the sales from every channel, added up. Stock counts from the channels you choose.",
    "Add an Alibaba order from its Trade Assurance PDF, a screenshot of the order page, or the order email.",
  ] },
  { v: "1.2", items: [
    "Paid plans are here: Starter, Growth, and Pro, billed monthly or yearly. Choose one under Plan and settings. The Free plan stays free.",
    "Growth and Pro follow unlimited open orders, add shipping compare, and read 200 orders and bills a month.",
    "All your brands, one plan: one Pro plan covers every brand you own, and adds team seats with costs kept to owners and admins.",
  ] },
  { v: "1.1", items: [
    "Sourcing: compare factory quotes side by side, and track samples from asked for to approved.",
    "Cash: see deposits, balances, freight, and duty due week by week, with a payment plan for each order.",
    "Quality checks, receiving counts, and bills we read for you, so landed cost ends up exact.",
    "Smarter reorders with MOQs, case packs, seasons, and launch mode, plus a Wholesale tab for your shops.",
  ] },
];
function whatsNew(force) {
  const seen = localStorage.getItem("st.wn");
  const cmp = (a, b) => a.split(".").map(Number).reduce((r, x, i) => r || x - (Number(b.split(".")[i]) || 0), 0);
  const show = force ? WHATS_NEW[0] : (seen ? WHATS_NEW.find((e) => cmp(e.v, seen) > 0 && cmp(e.v, VERSION) <= 0) : null);
  localStorage.setItem("st.wn", VERSION);
  if (force && !show) return openDrawer(`<div class="evtop wn"><h3>What's <i>new</i></h3>${xBtn}</div><p class="sub">This is our first version. Updates will show here, once, after each one ships.</p>`);
  if (!show) return;
  openDrawer(`<div class="evtop wn"><div><h3>What's <i>new</i></h3><div class="evsum">Version ${esc(show.v)}</div></div>${xBtn}</div><ul class="wn">${show.items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul><div class="btns"><button class="btn" onclick="document.getElementById('evX').click()">Got it</button></div>`);
}

// ---------- sample mode ----------
function startDemo() {
  S.demo = true; S.user = null;
  const t = today();
  S.wss = [{ id: "demo", name: "Cami's Pet Co.", plan: "growth", role: "owner" }]; S.ws = "demo";
  S.prods = [
    { id: "p1", product_title: "Cloud plush bed", variant_title: "Oat", sku: "BED-OAT", price: 89, on_hand: 42, shopify_variant_id: "d1", status: "ACTIVE" },
    { id: "p2", product_title: "Biscuit squeaky toy", variant_title: "", sku: "TOY-BIS", price: 18, on_hand: 130, shopify_variant_id: "d2", status: "ACTIVE" },
    { id: "p3", product_title: "Walk leash", variant_title: "Sand", sku: "LSH-SND", price: 38, on_hand: 9, shopify_variant_id: "d3", status: "ACTIVE" },
    { id: "p4", product_title: "Travel water bowl", variant_title: "", sku: "BWL-TRV", price: 14, shopify_variant_id: "manual:demo-p4", status: "ACTIVE" },
  ];
  S.partners = [{ id: "f1", kind: "factory", name: "Yiwu Brightpet Co.", city: "Yiwu", country: "CN", makes: "Plush toys and beds" }, { id: "w1", kind: "forwarder", name: "Harbor Line Logistics", city: "Shenzhen", country: "CN", makes: "" }];
  S.purch = [
    { id: "b1", supplier: "Yiwu Brightpet Co.", order_ref: "PO-2041", ordered_on: addDays(t, -48), status: "shipped", fx_to_usd: 1, currency: "USD" },
    { id: "b2", supplier: "Ningbo Leashworks", order_ref: "PO-2044", ordered_on: addDays(t, -20), status: "ordered", fx_to_usd: 1, currency: "USD" },
    { id: "b3", supplier: "Yiwu Brightpet Co.", order_ref: "PO-1987", ordered_on: addDays(t, -140), received_on: addDays(t, -82), status: "received", fx_to_usd: 1, currency: "USD" },
  ];
  S.plines = [
    { purchase_id: "b1", kind: "product", product_id: "p1", qty: 120, amount: 2280 }, { purchase_id: "b1", kind: "product", product_id: "p2", qty: 400, amount: 960 }, { purchase_id: "b1", kind: "freight", qty: 0, amount: 610 },
    { purchase_id: "b2", kind: "product", product_id: "p3", qty: 200, amount: 1400 },
    { purchase_id: "b3", kind: "product", product_id: "p1", qty: 100, amount: 1900 }, { purchase_id: "b3", kind: "freight", qty: 0, amount: 520 }, { purchase_id: "b3", kind: "duty", qty: 0, amount: 310 },
  ];
  S.plines.forEach((l, i) => { l.id = "l" + (i + 1); });
  S.j = [
    { purchase_id: "b1", stage: "at_port", ship_mode: "sea_lcl", factory_id: "f1", forwarder_id: "w1", ready_on: addDays(t, -34), shipped_on: addDays(t, -30), eta: addDays(t, 3), last_free_day: addDays(t, 5), cartons: 24, cbm: 2.1, weight_kg: 260, spread: "value", container_no: "MSKU1234565", carrier_scac: "MAEU", last_event: "At the port, clearing customs" },
    { purchase_id: "b2", stage: "production", ready_on: addDays(t, 9), spread: "value" },
    { purchase_id: "b3", stage: "selling", spread: "value", landed_final: true },
  ];
  S.ev = [{ purchase_id: "b1", at: addDays(t, -1) + "T15:00:00Z", stage: "at_port", source: "supplier", note: "Arrived at the port, clearing customs" },
    { purchase_id: "b1", at: addDays(t, -30) + "T08:00:00Z", stage: "in_transit", source: "supplier", note: "Loaded at Ningbo, 24 cartons" }];
  S.quotes = [{ id: "q1", mode: "air", total: 520, weight_kg: 180, days: 10, quoted_on: addDays(t, -150) }, { id: "q2", mode: "sea_lcl", total: 610, cbm: 1.4, days: 38, quoted_on: addDays(t, -60) }, { id: "q3", mode: "express", total: 980, weight_kg: 180, days: 6, quoted_on: addDays(t, -60) }];
  S.hts = [{ product_id: "p2", hts_code: "9503.00.0073", hts_text: "Stuffed toys", base_rate: 0, s301_list: "4A", origin: "CN", checked_on: t }];
  S.layers = [{ id: "l1", label: "Section 301 base layer", origin: "CN", hts_prefix: "", rate: 0.125, starts_on: "2026-07-24", source_url: "https://zonos.com/us-tariff-updates", checked_on: "2026-12-07" }];
  S.sales = [];
  const pace = { d1: [1.3, "Online store"], d2: [3.2, "Faire"], d3: [4, "Amazon"] };
  for (let d = 1; d <= 60; d++) for (const [v, [q, ch]] of Object.entries(pace)) S.sales.push({ day: addDays(t, -d), kind: "sale", variant_id: v, channel: d % 3 ? "Online store" : ch, qty: Math.round(q * (0.6 + ((d * 7) % 9) / 10)) });
  X.demo();
  // The guided setup can be previewed in sample mode: &setup=1 opens the three steps, &checklist=1 shows the card.
  const q = new URLSearchParams(location.search);
  if (q.has("setup") || q.has("checklist")) S.demoSetup = { ...SETUP0 };
  else S.wss[0].channels = CH.sample(addDays, t); // the first-run preview starts with no channels, like a new brand
  if (q.has("setup")) { S.firstRun = 1; S.frErr = ""; S.view = "orders"; }
  S.loaded = true; show("app"); drawShell(); draw();
}

boot();
