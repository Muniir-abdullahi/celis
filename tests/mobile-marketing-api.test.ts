import assert from "node:assert/strict";
import test from "node:test";
import { createMobileMarketingHandler, mobileMarketingQuerySchema } from "../app/lib/mobile-marketing-api";

const actor = { id: crypto.randomUUID(), isInternal: true };
const request = (query = "view=profile", token = "verified-token") => new Request(`https://celis.example/api/mobile/marketing?${query}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });

test("anonymous, malformed and expired sessions never reach representative data", async () => {
  let reads = 0;
  const handler = createMobileMarketingHandler({ authenticate: async () => null, read: async () => { reads++; } });
  assert.equal((await handler(request("view=profile", ""))).status, 401);
  assert.equal((await handler(request())).status, 401);
  assert.equal(reads, 0);
});
test("the handler uses only verified identity and returns uncached responses", async () => {
  let received = "";
  const handler = createMobileMarketingHandler({ authenticate: async (token) => { assert.equal(token, "verified-token"); return actor; }, read: async (verified, query) => { received = verified.id; assert.equal(query.view, "customers"); return { rows: [] }; } });
  const response = await handler(request("view=customers&page=2"));
  assert.equal(response.status, 200); assert.equal(received, actor.id);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("vary"), "Authorization");
  assert.deepEqual(await response.json(), { data: { rows: [] } });
});
test("owner filters, duplicate keys and unsupported operations are rejected", async () => {
  let reads = 0;
  const handler = createMobileMarketingHandler({ authenticate: async () => actor, read: async () => { reads++; } });
  for (const query of [`view=customers&representativeId=${crypto.randomUUID()}`, "view=profile&view=customers", "view=approve", "view=statements&status=deleted", "view=customers&page=0", "view=customers&page=1.5", "view=customers&page=100001", "view=customers&limit=10000", "view=statement-details&id=bad", "view=profile&x=" + "x".repeat(2100)]) assert.equal((await handler(request(query))).status, 400, query.slice(0, 100));
  assert.equal(reads, 0);
});
test("customer accounts can check capability but cannot read staff financial data", async () => {
  const handler = createMobileMarketingHandler({ authenticate: async () => ({ ...actor, isInternal: false }), read: async () => ({ isRepresentative: false }) });
  assert.equal((await handler(request())).status, 200);
  for (const view of ["customers", "commissions", "statements"]) assert.equal((await handler(request(`view=${view}`))).status, 403);
});
test("downstream ownership checks remain mandatory for payment and statement details", async () => {
  const handler = createMobileMarketingHandler({ authenticate: async () => actor, read: async () => { throw new Error("Forbidden"); } });
  assert.equal((await handler(request(`view=statement-details&id=${crypto.randomUUID()}`))).status, 403);
  assert.equal((await handler(request(`view=commission-history&paymentId=${crypto.randomUUID()}`))).status, 403);
});
test("unexpected database and provider failures expose no internal response", async () => {
  for (const authenticationFailure of [true, false]) {
    const handler = createMobileMarketingHandler({ authenticate: async () => { if (authenticationFailure) throw new Error("secret-provider-response"); return actor; }, read: async () => { throw new Error("secret-database-query"); } });
    const response = await handler(request()); assert.equal(response.status, 500);
    assert.doesNotMatch(await response.text(), /secret|database|provider-response/);
  }
});
test("read contracts default to bounded pages and all own statement statuses", () => {
  assert.deepEqual(mobileMarketingQuerySchema.parse({ view: "customers" }), { view: "customers", page: 1 });
  assert.deepEqual(mobileMarketingQuerySchema.parse({ view: "statements" }), { view: "statements", page: 1, status: "all" });
  assert.equal(mobileMarketingQuerySchema.safeParse({ view: "commissions", from: "not-a-date" }).success, false);
  assert.equal(mobileMarketingQuerySchema.safeParse({ view: "commissions", from: "2026-02-30" }).success, false);
});
test("reversed date filters and end dates before the default month return validation errors", async () => {
  const handler = createMobileMarketingHandler({ authenticate: async () => actor, read: async () => { throw new Error("Must not read"); } });
  assert.equal((await handler(request("view=commissions&from=2026-11-20&to=2026-11-01"))).status, 400);
  assert.equal((await handler(request("view=commissions&to=2000-01-01"))).status, 400);
});
