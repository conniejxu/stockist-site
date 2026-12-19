// Run: node app/manage-lib.test.mjs
import assert from "node:assert/strict";
import { shownProducts, hiddenProducts, stockedProducts, pickerProducts, canDeleteLayer, shelfExpired, shelfOn, emailProblem, emailError, replaceLines } from "./manage-lib.js";

// hidden products
const P = [{ id: "a", status: "ACTIVE" }, { id: "b", status: "ACTIVE", hidden_at: "2026-12-14T10:00:00Z" }, { id: "c", status: "archived", hidden_at: null }, { id: "d" }];
const ids = (l) => l.map((p) => p.id).join("");
assert.equal(ids(shownProducts(P)), "acd");
assert.equal(ids(hiddenProducts(P)), "b");
assert.equal(ids(stockedProducts(P)), "ad");
assert.equal(ids(pickerProducts(P)), "acd");
assert.equal(ids(pickerProducts(P, "b")), "abcd"); // an old line keeps its hidden product
assert.equal(ids(pickerProducts(P, "")), "acd");
assert.deepEqual(shownProducts(undefined), []);

// duty layers: only this brand's own saved ones
assert.equal(canDeleteLayer({ id: "l", workspace_id: "w" }, "w"), true);
assert.equal(canDeleteLayer({ id: "l", workspace_id: null }, "w"), false);
assert.equal(canDeleteLayer({ id: "l" }, undefined), false);
assert.equal(canDeleteLayer({ id: "l", workspace_id: "x" }, "w"), false);
assert.equal(canDeleteLayer({ workspace_id: "w" }, "w"), false);

// shelf links: only an expired one gets a new date
const now = Date.parse("2026-12-19T15:00:00Z");
assert.equal(shelfExpired({ expires_at: "2026-12-18T00:00:00Z" }, now), true);
assert.deepEqual(shelfOn({ expires_at: "2027-01-10T00:00:00Z" }, "2026-12-19", now), { revoked: false });
assert.deepEqual(shelfOn({ expires_at: "2026-12-01T00:00:00Z" }, "2026-12-19", now), { revoked: false, expires_at: "2027-02-02T23:59:59Z" });

// email
assert.equal(emailProblem(" New@Brand.com ", "old@brand.com"), "");
assert.match(emailProblem("new@brand", "old@brand.com"), /look right/);
assert.match(emailProblem("OLD@brand.com", "old@brand.com"), /already your email/);
assert.match(emailError({ code: "email_exists", status: 422 }), /Another account/);
assert.match(emailError({ status: 429 }), /Too many/);
assert.match(emailError({ code: "insufficient_aal", status: 401 }), /two-step/);
assert.match(emailError({ status: 500 }), /just now/);

// order lines: one call when the server has it, two steps on a 404, and no fallback on anything else
const fake = (rpc, del = {}, ins = {}) => {
  const log = [];
  return { log, rpc: async (n, a) => { log.push(["rpc", n, a]); return rpc; },
    from: (t) => ({ delete: () => ({ eq: async (k, v) => { log.push(["delete", t, k, v]); return del; } }), insert: async (r) => { log.push(["insert", t, r]); return ins; } }) };
};
const rows = [{ purchase_id: "x", kind: "product", qty: 2, amount: 9 }], steps = (s) => s.log.map((x) => x[0]).join();
let s = fake({ error: null, status: 200 });
assert.equal(await replaceLines(s, "o1", rows), "");
assert.deepEqual(s.log, [["rpc", "stockist_replace_lines", { p_purchase: "o1", p_lines: [{ kind: "product", qty: 2, amount: 9 }] }]]);
s = fake({ error: { message: "missing" }, status: 404 });
assert.equal(await replaceLines(s, "o1", rows), ""); assert.equal(steps(s), "rpc,delete,insert");
assert.deepEqual(s.log[2][2], [{ kind: "product", qty: 2, amount: 9, purchase_id: "o1" }]);
s = fake({ error: { message: "missing" }, status: 404 });
assert.equal(await replaceLines(s, "o1", []), ""); assert.equal(steps(s), "rpc,delete");
s = fake({ error: { message: "missing" }, status: 404 }, { error: { message: "no" } });
assert.equal(await replaceLines(s, "o1", rows), "no"); assert.equal(steps(s), "rpc,delete");
for (const status of [0, 400, 403, 500]) { s = fake({ error: { message: "nope" }, status }); assert.equal(await replaceLines(s, "o1", rows), "nope"); assert.equal(steps(s), "rpc"); }

console.log("manage-lib: all checks passed");
