// No stragglers: keep the last two words of each line of copy together, so a paragraph,
// note, message, or heading never ends with one word on its own line. Also keeps hyphenated
// words like "6-digit" or "10-digit" from breaking at the hyphen. Runs on load and on anything
// the app draws or rewrites later. Skips short bits (under 4 words) and form fields.
(() => {
  const SEL = "p,div,li,h1,h2,h3,h4,label,figcaption,dd,td,small,footer";
  const SKIP = "input,textarea,select,button,[contenteditable]";
  const NBSP = " ", NBHY = "‑";
  const bind = (el) => {
    if (el.closest(SKIP)) return;
    const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let last = null, prev = null, n;
    while ((n = tw.nextNode())) {
      if (n.parentElement.closest(SKIP)) continue;
      const s = n.textContent;
      if (/\d-[a-z]/i.test(s) && !/@|https?:/.test(s)) n.textContent = s.replace(/(\d)-(?=[a-z])/gi, "$1" + NBHY);
      if (n.textContent.trim()) { prev = last; last = n; }
    }
    if (!last || el.textContent.trim().split(/\s+/).length < 4) return;
    const t = last.textContent, m = t.match(/(\S+) (\S+\s*)$/);
    if (m) { last.textContent = t.slice(0, m.index) + m[1] + NBSP + m[2]; return; }
    // The last bit is one word in its own tag (a link, say): tie it to what comes before.
    if (prev && /\s$/.test(prev.textContent)) prev.textContent = prev.textContent.replace(/\s+$/, NBSP);
  };
  const run = (root) => {
    if (root.matches?.(SEL)) bind(root);
    root.querySelectorAll?.(SEL).forEach(bind);
  };
  const start = () => {
    run(document.body);
    new MutationObserver((ms) => {
      for (const m of ms) for (const a of m.addedNodes) {
        if (a.nodeType === 1) run(a);
        else if (a.nodeType === 3) { const host = a.parentElement?.closest(SEL); if (host) bind(host); }
      }
    }).observe(document.body, { childList: true, subtree: true });
  };
  if (document.body) start(); else document.addEventListener("DOMContentLoaded", start);
})();
