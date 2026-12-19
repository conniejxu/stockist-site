// The Supplyist: pure rules for hiding products, duty layers, shelf check links, the account email, and saving an
// order's lines in one step. No DOM. Tested in manage-lib.test.mjs. Same rules as the iPhone app (App/Manage.swift).

// ---------- hidden products: off Stock, reorders, forecasts, and pickers, but still on past orders ----------
export const isHidden = (p) => !!p?.hidden_at;
export const shownProducts = (prods) => (prods ?? []).filter((p) => !isHidden(p));
export const hiddenProducts = (prods) => (prods ?? []).filter(isHidden);
/** Products that count toward stock, reorders, and forecasts. */
export const stockedProducts = (prods) => shownProducts(prods).filter((p) => String(p.status).toUpperCase() !== "ARCHIVED");
/** What a product picker offers. One that's already picked stays, even when it's hidden, so saving an old line never drops it. */
export const pickerProducts = (prods, selected) => (prods ?? []).filter((p) => !isHidden(p) || (!!selected && p.id === selected));

// ---------- duty layers ----------
/** A saved layer of this brand's own. Shared layers (no workspace) are kept by The Supplyist and can't be deleted. */
export const canDeleteLayer = (l, ws) => !!l?.id && !!l.workspace_id && l.workspace_id === ws;

// ---------- shelf check links ----------
export const shelfExpired = (s, now = Date.now()) => Date.parse(s?.expires_at) < now;
/** What turning a link back on writes. An expired link gets another 45 days. */
export function shelfOn(s, today, now = Date.now()) {
  if (!shelfExpired(s, now)) return { revoked: false };
  return { revoked: false, expires_at: new Date(Date.parse(today + "T00:00:00Z") + 45 * 864e5).toISOString().slice(0, 10) + "T23:59:59Z" };
}

// ---------- account email ----------
export const cleanEmail = (v) => String(v ?? "").trim().toLowerCase();
/** Why a new email can't be used, or "" when it can. */
export function emailProblem(next, current) {
  const e = cleanEmail(next);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return "That email doesn't look right.";
  return e === cleanEmail(current) ? "That's already your email." : "";
}
/** Supabase's answer to an email change, in plain words. */
export function emailError(err) {
  const code = String(err?.code ?? "").toLowerCase(), status = err?.status;
  if (status === 429 || code === "over_email_send_rate_limit") return "Too many tries. Please wait a minute and try again.";
  if (code === "insufficient_aal") return "Finish two-step sign-in first, then change your email.";
  if (code === "email_exists" || status === 422) return "Another account already uses that email.";
  return "We couldn't change your email just now. Try again in a moment.";
}

// ---------- order lines ----------
/**
 * Swaps an order's lines in one server call, so they're never half saved. Only when the server doesn't have that
 * function (404) does it fall back to two steps: clear the old lines, then add the new ones. Returns "" or what went wrong.
 */
export async function replaceLines(sb, bid, lines) {
  const rows = lines.map(({ purchase_id, ...l }) => l);
  const r = await sb.rpc("stockist_replace_lines", { p_purchase: bid, p_lines: rows });
  if (!r.error) return "";
  if (r.status !== 404) return r.error.message || "Network problem. Try again.";
  const T = "profitist_purchase_lines", x = await sb.from(T).delete().eq("purchase_id", bid);
  if (x.error) return x.error.message;
  if (!rows.length) return "";
  const y = await sb.from(T).insert(rows.map((l) => ({ ...l, purchase_id: bid })));
  return y.error ? y.error.message : "";
}
