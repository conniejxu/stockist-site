// Quick picks for every date field, matching the iPhone app's date sheet (Kit.swift DayPicks).
// Focus a date field and a row of four picks opens under it, plus Clear once it has a date.
// Fields for things that already happened look back (Today, Yesterday, 1 week ago, 2 weeks ago);
// due dates and plans look ahead (Today, In 1 week, In 2 weeks, In 30 days). The browser's own calendar still works.

// Same labels the iPhone app gives `picks: .behind`. Anything else looks ahead.
const BEHIND = new Set(["paid", "quoted", "quoted on", "shipped", "arrived", "ordered", "ordered on", "checked on", "asked for", "received"]);
const AHEAD = [["Today", 0], ["In 1 week", 7], ["In 2 weeks", 14], ["In 30 days", 30]];
const BACK = [["Today", 0], ["Yesterday", -1], ["1 week ago", -7], ["2 weeks ago", -14]];

/** Which way a field's picks go, from its label text. */
export const picksFor = (label) => BEHIND.has(String(label ?? "").trim().toLowerCase()) ? "behind" : "ahead";

/** The four picks for a direction, as [title, days from today]. */
export const pickOptions = (dir) => (dir === "behind" ? BACK : AHEAD);

/** Today in the person's own time zone, as YYYY-MM-DD. */
export const localDay = (now = new Date()) => new Intl.DateTimeFormat("en-CA").format(now);

/** A YYYY-MM-DD day moved by n days (calendar days, no time zone drift). */
export const shiftDay = (day, n) => new Date(Date.parse(day + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

/** Short label under each pick, like "Dec 26". */
export const shortDay = (day) => new Date(day + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

// ---------- page side ----------

const labelText = (input) => {
  const label = input.closest("label");
  if (!label) return "";
  for (const n of label.childNodes) if (n.nodeType === 3 && n.textContent.trim()) return n.textContent.trim();
  return "";
};

function enhance(input) {
  if (input.dataset.dp) return;
  input.dataset.dp = "1";
  const host = input.closest("label") ?? input.parentElement;
  if (!host) return;
  const dir = picksFor(labelText(input));
  const panel = document.createElement("div");
  panel.className = "dpk";
  panel.hidden = true;
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", "Quick dates");
  input.insertAdjacentElement("afterend", panel);

  const set = (value) => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const draw = () => {
    const today = localDay();
    panel.innerHTML = "";
    const grid = document.createElement("div");
    grid.className = "dpk-grid";
    for (const [title, n] of pickOptions(dir)) {
      const day = shiftDay(today, n);
      const b = document.createElement("button");
      b.type = "button";
      b.className = "dpk-pick" + (input.value === day ? " on" : "");
      b.setAttribute("aria-pressed", String(input.value === day));
      b.append(Object.assign(document.createElement("b"), { textContent: title }), Object.assign(document.createElement("span"), { textContent: shortDay(day) }));
      b.addEventListener("click", (e) => { e.preventDefault(); set(day); close(); input.focus({ preventScroll: true }); });
      grid.append(b);
    }
    panel.append(grid);
    if (input.value && !input.required) {
      const c = document.createElement("button");
      c.type = "button";
      c.className = "link dpk-clear";
      c.textContent = "Clear date";
      c.addEventListener("click", (e) => { e.preventDefault(); set(""); close(); input.focus({ preventScroll: true }); });
      panel.append(c);
    }
  };
  let shut = false; // set when a pick closes the panel, so focusing the field again doesn't reopen it at once
  const open = () => { if (shut) { shut = false; return; } draw(); panel.hidden = false; };
  const close = () => { shut = true; panel.hidden = true; };
  input.addEventListener("focus", open);
  input.addEventListener("click", () => { if (panel.hidden) { shut = false; open(); } });
  input.addEventListener("change", () => { if (!panel.hidden) draw(); });
  host.addEventListener("focusout", (e) => { if (!host.contains(e.relatedTarget)) { panel.hidden = true; shut = false; } });
  host.addEventListener("keydown", (e) => { if (e.key === "Escape" && !panel.hidden) { e.stopPropagation(); close(); input.focus({ preventScroll: true }); } });
}

/** Adds quick picks to every date field now on the page and any drawn later. */
export function installDatePicks(root = document.body) {
  const scan = (el) => el.querySelectorAll?.('input[type="date"]:not([data-dp])').forEach(enhance);
  scan(root);
  new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.matches?.('input[type="date"]')) enhance(n); else scan(n); } })
    .observe(root, { childList: true, subtree: true });
}
