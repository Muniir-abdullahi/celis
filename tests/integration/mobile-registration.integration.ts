import assert from "node:assert/strict";
import { test } from "node:test";
import { db, sql, fixture } from "./marketing-commissions.integration";
import { registrationTransaction } from "../../app/server/mobile-registration.server";
import { users, profiles, customerAttributions as attributions, mobileRegistrationClaims as claims } from "../../app/db/schema";
import { eq } from "drizzle-orm";
import type { RegistrationAction, RegistrationIdentity } from "../../app/lib/mobile-registration";
import { captureRegistrationAttribution } from "../../app/server/marketing-registration.server";
async function account() {
  await sql`UPDATE mobile_registration_policy SET started_at='2020-01-01'`;
  const id = crypto.randomUUID();
  await db.insert(users).values({ id, email: id + "@example.test", role: "seller" });
  return { id, authCreatedAt: new Date().toISOString(), verified: true, webRegistration: false } satisfies RegistrationIdentity;
}
const run = (identity: RegistrationIdentity, action?: RegistrationAction) => db.transaction((tx) => registrationTransaction(tx, identity, action));
const complete = (representativeCode = ""): RegistrationAction => ({ action: "complete", representativeCode, confirmed: true });
async function representative() {
  const f = await fixture();
  await db.insert(profiles).values({ id: f.staffId, displayName: "Public representative" });
  return f;
}
test("registration marker is created for customers, not internal staff; clients cannot access it", async () => {
  const user = await account(); const f = await representative();
  assert.equal((await db.select().from(claims).where(eq(claims.userId, user.id))).length, 1);
  assert.equal((await db.select().from(claims).where(eq(claims.userId, f.staffId))).length, 0);
  await assert.rejects(sql.begin(async (tx) => { await tx.unsafe("SET LOCAL ROLE authenticated"); await tx`SELECT * FROM mobile_registration_claims`; }), /permission denied/);
  await assert.rejects(sql`UPDATE mobile_registration_claims SET created_at=created_at-interval '1 day' WHERE user_id=${user.id}`, /immutable/);
});
test("concurrent completion and changed-code retries retain one original association and audit", async () => {
  const user = await account(); const f = await representative();
  assert.equal((await run(user)).data?.state, "pending");
  const replies = await Promise.all(Array.from({ length: 8 }, () => run(user, complete("REP-ABCDEF123456"))));
  for (const reply of replies) assert.equal((reply.data as any).representative.code, "REP-ABCDEF123456");
  assert.equal((await run(user, complete())).data?.state, "completed");
  const [row] = await db.select().from(attributions).where(eq(attributions.customerId, user.id)); assert.equal(row.representativeId, f.representativeId);
  const [audit] = await sql`SELECT count(*)::int AS n FROM audit_logs WHERE actor_id=${user.id} AND action='customer_attribution_registered'`; assert.equal(audit.n, 1);
});
test("organic completion is final and admin-corrected attribution is preserved", async () => {
  const user = await account(); const f = await representative();
  await run(user, complete());
  assert.equal((await run(user, complete("REP-ABCDEF123456"))).data?.representative, null);
  await db.update(attributions).set({ representativeId: f.representativeId }).where(eq(attributions.customerId, user.id));
  assert.equal(((await run(user, complete())).data as any).representative.code, "REP-ABCDEF123456");
});
test("old Auth birth, missing marker, expired, unverified and trusted web users cannot claim", async () => {
  for (const kind of ["old", "marker", "expired", "unverified", "web"]) {
    const user = await account();
    if (kind === "old") user.authCreatedAt = "2019-01-01";
    if (kind === "marker") await db.delete(claims).where(eq(claims.userId, user.id));
    if (kind === "expired") user.authCreatedAt = new Date(Date.now() - 86401000).toISOString();
    if (kind === "unverified") user.verified = false;
    if (kind === "web") user.webRegistration = true;
    assert.equal((await run(user, complete())).status, 403, kind);
    assert.equal((await db.select().from(attributions).where(eq(attributions.customerId, user.id))).length, 0);
  }
});
test("invalid code attempts commit under concurrency, cap at twenty, and allow organic completion", async () => {
  const user = await account();
  const replies = await Promise.all(Array.from({ length: 24 }, () => run(user, { action: "check", representativeCode: "REP-FFFFFFFFFFFF" })));
  assert.equal(replies.filter((r) => r.status === 400).length, 20);
  assert.equal(replies.filter((r) => r.status === 429).length, 4);
  const [claim] = await db.select().from(claims).where(eq(claims.userId, user.id)); assert.equal(claim.attempts, 20);
  assert.equal((await run(user, complete())).data?.state, "completed");
});
test("deactivated representatives fail final completion after a successful preview", async () => {
  const user = await account(); const f = await representative();
  assert.equal((await run(user, { action: "check", representativeCode: "REP-ABCDEF123456" })).status, undefined);
  await sql`UPDATE sales_representatives SET is_active=false WHERE id=${f.representativeId}`;
  assert.equal((await run(user, complete("REP-ABCDEF123456"))).status, 400);
  assert.equal((await db.select().from(attributions).where(eq(attributions.customerId, user.id))).length, 0);
});
test("audit failure rolls back attribution and completion together", async () => {
  const user = await account();
  await sql.unsafe("CREATE FUNCTION fixture_reject_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture audit failure'; END $$; CREATE TRIGGER fixture_reject_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION fixture_reject_audit()");
  try { await assert.rejects(run(user, complete()), /Failed query|fixture audit failure/); }
  finally { await sql.unsafe("DROP TRIGGER fixture_reject_audit ON audit_logs; DROP FUNCTION fixture_reject_audit()"); }
  assert.equal((await db.select().from(attributions).where(eq(attributions.customerId, user.id))).length, 0);
  const [claim] = await db.select().from(claims).where(eq(claims.userId, user.id)); assert.equal(claim.completedAt, null);
});
test("new provisioning marker does not short-circuit trusted web signup intent", async () => {
  const user = await account(); const f = await representative();
  const metadata = { celis_registration_source: "web-marketing-v1", celis_representative_id: f.representativeId };
  await captureRegistrationAttribution(user.id, metadata);
  await captureRegistrationAttribution(user.id, { ...metadata, celis_representative_id: null });
  const [row] = await db.select().from(attributions).where(eq(attributions.customerId, user.id));
  assert.equal(row.representativeId, f.representativeId);
  assert.equal(((await run({ ...user, webRegistration: true }, complete())).data as any).representative.code, "REP-ABCDEF123456");
});
