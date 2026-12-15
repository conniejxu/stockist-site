// The one place plan prices live, in US dollars. Change a number here and it changes everywhere:
// the Plan tab in the web app (app.js) and the pricing section on the home page (../index.html).
// The iPhone app doesn't read this. It shows the App Store's own prices.
export const PRICES = {
  starter: { monthly: 19.99, yearly: 199.99 },
  growth: { monthly: 49.99, yearly: 499.99 },
  pro: { monthly: 99.99, yearly: 999.99 },
};
// Container tracking: off until the tracking key is verified. Turn it on here and it shows on the Growth and Pro cards,
// in the plans chart, and in the home page's pricing section. (The iPhone app has its own switch, Features.trackingLive.)
export const TRACKING_LIVE = false;
// One line for each plan's card.
export const PLAN_LINES = {
  free: "2 open orders at a time, with landed cost, duties, stock, and supplier links.",
  starter: "10 open orders at a time.",
  growth: TRACKING_LIVE ? "Unlimited open orders, container tracking, shipping compare, and 200 order and bill reads a month."
    : "Unlimited open orders, shipping compare, and 200 order and bill reads a month.",
  pro: "All your brands, one plan. Everything in Growth, plus team seats.",
};
export const price = (n) => "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// The yearly saving every plan gets at least, rounded down, the same way the iPhone app words it ("Save 16%").
export const yearlySavingPercent = () => Math.min(...Object.values(PRICES).map((p) => Math.floor((1 - p.yearly / (p.monthly * 12)) * 100)));
