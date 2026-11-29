import assert from "node:assert/strict";
import { test } from "node:test";
import type { User } from "@supabase/supabase-js";
import { registrationEligibility, registrationIdentity, registrationActionSchema } from "../app/lib/mobile-registration";
import { createRegistrationHandler } from "../app/lib/mobile-registration-http";
const now = new Date("2026-11-29T10:00:00Z");
const identity = { id: crypto.randomUUID(), authCreatedAt: now.toISOString(), verified: true, webRegistration: false };
const eligible = { identity, isCustomer: true, policyStartedAt: new Date("2026-11-28"), markerCreatedAt: now, markerCompleted: false, now };
test("eligibility uses trusted birth, a fresh marker and a bounded window", () => {
  assert.equal(registrationEligibility(eligible).state, "pending");
  for (const change of [{ isCustomer: false }, { markerCreatedAt: undefined }, { markerCompleted: true }, { markerCreatedAt: new Date("invalid") }, { identity: { ...identity, verified: false } }, { identity: { ...identity, webRegistration: true } }, { identity: { ...identity, authCreatedAt: "2020-01-01" } }]) assert.equal(registrationEligibility({ ...eligible, ...change }).state, "not_eligible");
  assert.equal(registrationEligibility({ ...eligible, now: new Date(now.getTime() + 86400000) }).state, "expired");
});
test("user metadata cannot forge verification, identity or trusted web intent", () => {
  const result = registrationIdentity({ id: identity.id, created_at: identity.authCreatedAt, app_metadata: {}, user_metadata: { id: "other", verified: true, phone_confirmed_at: now.toISOString(), celis_registration_source: "web-marketing-v1" } } as unknown as User);
  assert.deepEqual(result, { ...identity, verified: false });
  assert.equal(registrationIdentity({ ...({} as User), id: identity.id, created_at: identity.authCreatedAt, email_confirmed_at: now.toISOString(), app_metadata: { celis_registration_source: "web-marketing-v1" } }).webRegistration, true);
});
test("actions require explicit confirmation, bounded codes and no customer selector", () => {
  assert.equal(registrationActionSchema.parse({ action: "check", representativeCode: " rep-abcdef123456 " }).representativeCode, "REP-ABCDEF123456");
  assert.equal(registrationActionSchema.parse({ action: "complete", confirmed: true }).representativeCode, "");
  for (const body of [{ action: "complete" }, { action: "check", representativeCode: "" }, { action: "complete", confirmed: true, customerId: identity.id }, { action: "check", representativeCode: "x".repeat(2048) }]) assert.equal(registrationActionSchema.safeParse(body).success, false);
});
const request = (body?: unknown, token = "valid") => new Request("https://celis.test/api/mobile/registration", { method: body === undefined ? "GET" : "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
test("HTTP verifies bearer and binds writes to verified identity", async () => {
  let calls = 0;
  const handle = createRegistrationHandler({ authenticate: async (token) => token === "valid" ? identity : null, process: async (user, action) => { calls++; assert.equal(user.id, identity.id); assert.equal(action?.action, "complete"); return { data: { state: "completed", representative: null } }; } });
  assert.equal((await handle(request({ action: "complete", confirmed: true }, "bad"))).status, 401);
  const response = await handle(request({ action: "complete", confirmed: true }));
  assert.equal(response.status, 200); assert.equal(calls, 1); assert.match(response.headers.get("cache-control")!, /no-store/);
});
test("HTTP rejects excessive or forged bodies and query selectors before processing", async () => {
  const handle = createRegistrationHandler({ authenticate: async () => identity, process: async () => { throw new Error("must not process"); } });
  for (const body of [{ action: "complete", confirmed: true, customerId: identity.id }, { action: "check", representativeCode: "é".repeat(700) }]) assert.equal((await handle(request(body))).status, 400);
  assert.equal((await handle(new Request("https://celis.test/api/mobile/registration?customerId=other", { headers: { Authorization: "Bearer valid" } }))).status, 400);
});
test("HTTP errors never return database or provider details", async () => {
  const handle = createRegistrationHandler({ authenticate: async () => identity, process: async () => { throw new Error("secret database/provider response"); } });
  const response = await handle(request()); assert.equal(response.status, 500); assert.doesNotMatch(await response.text(), /secret|provider|database/);
});
