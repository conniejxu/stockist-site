// No stragglers: keep the last two words of each line of copy together, so a paragraph,
// note, or heading never ends with one word on its own line. Runs on load and on anything
// the app draws later. Skips short bits (under 4 words) and form fields.
(() => {
  const SEL = "p,li,h1,h2,h3,h4,.sub,.note,.item,.evsum,.tip,label,figcaption,dd,td";
  const bind = (el) => {
    if (el.closest("input,textarea,select,button,[contenteditable]")) return;
    if (el.textContent.trim().split(/\s+/).length < 4) return;
    const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let last = null, n;
    while ((n = tw.nextNode())) if (n.textContent.trim() && !n.parentElement.closest("input,textarea,select,button")) last = n;
    if (!last) return;
    const t = last.textContent, m = t.match(/(\S+) (\S+\s*)$/);
    if (m) last.textContent = t.slice(0, m.index) + m[1] + " " + m[2];
  };
  const run = (root) => {
    if (root.matches?.(SEL)) bind(root);
    root.querySelectorAll?.(SEL).forEach(bind);
  };
  const start = () => {
    run(document.body);
    new MutationObserver((ms) => { for (const m of ms) for (const a of m.addedNodes) if (a.nodeType === 1) run(a); })
      .observe(document.body, { childList: true, subtree: true });
  };
  if (document.body) start(); else document.addEventListener("DOMContentLoaded", start);
})();
