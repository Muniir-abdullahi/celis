import assert from "node:assert/strict";
import { test } from "node:test";
import { db, sql, fixture } from "./marketing-commissions.integration";
import { insertRepresentativeWithCode, updateRepresentativeCodeTransaction as edit } from "../../app/server/marketing-code.server";
import { captureRegistrationAttribution, resolveRegistrationRepresentative } from "../../app/server/marketing-registration.server";
import { users, profiles, salesRepresentatives as reps } from "../../app/db/schema";
import { eq } from "drizzle-orm";
async function unused(code = "REP-012345ABCDEF") {
  const userId = crypto.randomUUID();
  await db.insert(users).values({ id: userId, email: userId + "@example.test", role: "finance", isInternal: true });
  await db.insert(profiles).values({ id: userId, displayName: "Representative" });
  const [rep] = await db.insert(reps).values({ userId, code, createdBy: userId }).returning();
  return rep;
}
test("unused legacy codes can be shortened with one audited change", async () => {
  const rep = await unused();
  await db.transaction((tx) => edit(tx, rep.userId, { id: rep.id, code: "REP-A108CD" }));
  const [row] = await db.select().from(reps).where(eq(reps.id, rep.id)); assert.equal(row.code, "REP-A108CD");
  assert.equal((await resolveRegistrationRepresentative(" rep-a108cd "))?.id, rep.id);
  await assert.rejects(resolveRegistrationRepresentative(rep.code), /invalid or inactive/);
  const [audit] = await sql`SELECT metadata FROM audit_logs WHERE action='sales_representative_code_changed'`;
  assert.deepEqual(audit.metadata, { previousCode: rep.code, code: "REP-A108CD" });
});
test("customer counts are checked in the transaction, not trusted from the UI", async () => {
  const f = await fixture();
  await assert.rejects(db.transaction((tx) => edit(tx, f.staffId, { id: f.representativeId, code: "REP-A108CD" })), /attributed customers/);
  const [rep] = await db.select().from(reps).where(eq(reps.id, f.representativeId)); assert.equal(rep.code, "REP-ABCDEF123456");
});
test("duplicate edits fail without overwriting either representative", async () => {
  const a = await unused(); const b = await unused("REP-A108CD");
  await assert.rejects(db.transaction((tx) => edit(tx, a.userId, { id: a.id, code: b.code })), /already in use/);
  const [rep] = await db.select().from(reps).where(eq(reps.id, a.id)); assert.equal(rep.code, a.code);
});
test("simultaneous edits cannot claim the same code", async () => {
  const a = await unused(); const b = await unused("REP-ABCDEF123456");
  const result = await Promise.allSettled([a, b].map((rep) => db.transaction((tx) => edit(tx, rep.userId, { id: rep.id, code: "REP-A108CD" }))));
  assert.equal(result.filter((item) => item.status === "fulfilled").length, 1);
  assert.equal((await db.select().from(reps).where(eq(reps.code, "REP-A108CD"))).length, 1);
});
test("short-code generation retries collisions and still rejects duplicate staff profiles", async () => {
  const existing = await unused("REP-A108CD"); const newId = crypto.randomUUID();
  await db.insert(users).values({ id: newId, email: newId + "@example.test", role: "finance", isInternal: true });
  let attempts = 0;
  const created = await db.transaction((tx) => insertRepresentativeWithCode(tx, newId, existing.userId, () => ++attempts === 1 ? existing.code : "REP-123456"));
  assert.equal(created.code, "REP-123456"); assert.equal(attempts, 2);
  await assert.rejects(db.transaction((tx) => insertRepresentativeWithCode(tx, newId, existing.userId)), /already has/);
});
test("code edits racing the first assignment serialize safely", async () => {
  const rep = await unused(); const customer = crypto.randomUUID();
  await db.insert(users).values({ id: customer, email: customer + "@example.test", role: "seller" });
  const assignment = captureRegistrationAttribution(customer, { celis_registration_source: "web-marketing-v1", celis_representative_id: rep.id });
  const outcomes = await Promise.allSettled([assignment, db.transaction((tx) => edit(tx, rep.userId, { id: rep.id, code: "REP-A108CD" }))]);
  assert.equal(outcomes[0].status, "fulfilled");
  const [row] = await db.select().from(reps).where(eq(reps.id, rep.id));
  assert.equal(row.code, outcomes[1].status === "fulfilled" ? "REP-A108CD" : rep.code);
  await assert.rejects(db.transaction((tx) => edit(tx, rep.userId, { id: rep.id, code: "REP-123456" })), /attributed customers/);
});
test("audit failure rolls back a code edit", async () => {
  const rep = await unused();
  await sql.unsafe("CREATE FUNCTION fixture_code_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture audit failure'; END $$; CREATE TRIGGER fixture_code_audit_failure BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION fixture_code_audit_failure()");
  try { await assert.rejects(db.transaction((tx) => edit(tx, rep.userId, { id: rep.id, code: "REP-A108CD" })), /Failed query|fixture audit failure/); }
  finally { await sql.unsafe("DROP TRIGGER fixture_code_audit_failure ON audit_logs; DROP FUNCTION fixture_code_audit_failure()"); }
  const [row] = await db.select().from(reps).where(eq(reps.id, rep.id)); assert.equal(row.code, rep.code);
});
