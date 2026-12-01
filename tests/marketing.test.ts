import assert from "node:assert/strict";
import test from "node:test";
import { attributionCorrectionSchema, createRepresentativeSchema, marketingQuerySchema, optionalRepresentativeCodeSchema, recordInitialAttribution, registrationAttributionIntent, representativeCodeSchema, representativeStatusSchema, generateRepresentativeCode, representativeCodeChangeSchema } from "../app/lib/marketing";

const customerId = crypto.randomUUID();
const representativeId = crypto.randomUUID();
const staffId = crypto.randomUUID();
function fixture(overrides = {}) {
  const inserted: (string | null)[] = [];
  const dependencies = {
    customerId, isCustomer: true, existing: false,
    async getRepresentative() { return { userId: staffId, isActive: true }; },
    async insert(id: string | null) { inserted.push(id); },
    ...overrides,
  };
  return { inserted, dependencies };
}

test("representative codes normalize case and reject malformed or oversized input", () => {
  assert.equal(representativeCodeSchema.parse(" rep-abcdef123456 "), "REP-ABCDEF123456");
  assert.equal(representativeCodeSchema.parse(" rep-a108cd "), "REP-A108CD");
  for (const code of ["", "REP-123", "REP-ABCDEFGHIJKL", "REP-ABCDEF1234567", "x' OR true --"]) assert.equal(representativeCodeSchema.safeParse(code).success, false);
  assert.equal(optionalRepresentativeCodeSchema.parse(""), "");
  assert.equal(optionalRepresentativeCodeSchema.parse(undefined), undefined);
});

test("new codes are short and edits require a confirmed short-code request", () => {
  for (let i = 0; i < 30; i++) assert.match(generateRepresentativeCode(), /^REP-[A-F0-9]{6}$/);
  assert.equal(representativeCodeChangeSchema.parse({ id: representativeId, code: " rep-a108cd ", confirmed: true }).code, "REP-A108CD");
  for (const body of [{ id: representativeId, code: "REP-A108CD" }, { id: representativeId, code: "REP-ABCDEF123456", confirmed: true }, { id: representativeId, code: "REP-A108CD", confirmed: true, customers: 0 }]) assert.equal(representativeCodeChangeSchema.safeParse(body).success, false);
});

test("admin mutations reject privilege fields and require a bounded correction reason", () => {
  assert.equal(createRepresentativeSchema.parse({ email: " STAFF@Example.com " }).email, "staff@example.com");
  assert.equal(createRepresentativeSchema.safeParse({ email: "staff@example.com", isSuperAdmin: true }).success, false);
  assert.equal(representativeStatusSchema.safeParse({ id: representativeId, isActive: "false" }).success, false);
  const correction = { customerId, representativeCode: "REP-ABCDEF123456", reason: "Original code was entered incorrectly" };
  assert.equal(attributionCorrectionSchema.safeParse(correction).success, true);
  for (const change of [{ reason: "short" }, { reason: "x".repeat(1001) }, { customerId: "bad" }, { representativeId }, { representativeCode: "not-a-code" }]) {
    assert.equal(attributionCorrectionSchema.safeParse({ ...correction, ...change }).success, false);
  }
  assert.equal(attributionCorrectionSchema.safeParse({ ...correction, representativeCode: "" }).success, true);
});

test("query parsing bounds pagination and rejects unsupported filters", () => {
  const query = marketingQuerySchema.parse({ page: -1, customersPage: "2", q: "x".repeat(121), status: "deleted" });
  assert.equal(query.page, 1); assert.equal(query.customersPage, 2); assert.equal(query.q, ""); assert.equal(query.status, "all");
  assert.equal(marketingQuerySchema.parse({ page: 100001 }).page, 1);
});

test("registration intent ignores ordinary client metadata and preserves explicit organic intent", () => {
  assert.equal(registrationAttributionIntent({ representativeId }), undefined);
  assert.equal(registrationAttributionIntent({ celis_representative_id: representativeId }), undefined);
  assert.deepEqual(registrationAttributionIntent({ celis_registration_source: "web-marketing-v1", celis_representative_id: null }), { representativeId: null });
  assert.deepEqual(registrationAttributionIntent({ celis_registration_source: "web-marketing-v1", celis_representative_id: representativeId }), { representativeId });
  assert.throws(() => registrationAttributionIntent({ celis_registration_source: "web-marketing-v1", celis_representative_id: "bad" }), /invalid/);
});

test("new customer is attributed to an active representative once", async () => {
  const { dependencies, inserted } = fixture();
  await recordInitialAttribution({ representativeId }, dependencies);
  assert.deepEqual(inserted, [representativeId]);
});

test("organic signup is explicitly recorded without looking up a representative", async () => {
  const { dependencies, inserted } = fixture({ getRepresentative: async () => { throw new Error("Must not be called"); } });
  await recordInitialAttribution({ representativeId: null }, dependencies);
  assert.deepEqual(inserted, [null]);
});

test("retries cannot overwrite attributed or organic registrations or admin corrections", async () => {
  const { dependencies, inserted } = fixture({ existing: true, getRepresentative: async () => { throw new Error("Must not be called"); } });
  await recordInitialAttribution({ representativeId }, dependencies);
  await recordInitialAttribution({ representativeId: null }, dependencies);
  assert.deepEqual(inserted, []);
});

test("inactive, deleted and self representatives cannot acquire a customer", async () => {
  for (const representative of [undefined, { userId: staffId, isActive: false }, { userId: customerId, isActive: true }]) {
    const { dependencies, inserted } = fixture({ getRepresentative: async () => representative });
    await assert.rejects(recordInitialAttribution({ representativeId }, dependencies), /unavailable/);
    assert.deepEqual(inserted, []);
  }
});

test("staff and superadmin accounts cannot be attributed as customers", async () => {
  const { dependencies, inserted } = fixture({ isCustomer: false });
  await assert.rejects(recordInitialAttribution({ representativeId }, dependencies), /Only customer/);
  assert.deepEqual(inserted, []);
});

test("persistence failure fails registration attribution rather than reporting success", async () => {
  const { dependencies } = fixture({ insert: async () => { throw new Error("Database unavailable"); } });
  await assert.rejects(recordInitialAttribution({ representativeId }, dependencies), /Database unavailable/);
});
