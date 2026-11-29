import assert from "node:assert/strict";
import { before, beforeEach, after, test } from "node:test";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { eq } from "drizzle-orm";

const testUrl = process.env.CELIS_TEST_DATABASE_URL;
if (!testUrl) throw new Error("Set CELIS_TEST_DATABASE_URL to the marked disposable marketing fixture.");
const target = new URL(testUrl);
if (target.hostname !== "127.0.0.1" || target.port !== "55439" || target.pathname !== "/celis_marketing_test") throw new Error("Refusing a non-fixture database.");
Object.assign(process.env, { DATABASE_URL: testUrl, DATABASE_POOL_SIZE: "10", NODE_ENV: "test", SUPABASE_URL: "https://auth.example.test", SUPABASE_ANON_KEY: "fixture", SUPABASE_SERVICE_ROLE_KEY: "fixture" });
const sql = postgres(testUrl, { max: 2, onnotice: () => {} });
const { db } = await import("../../app/db");
const { users, roles, listings, walletPayments, salesRepresentatives: reps, customerAttributions: attributions, marketingCommissions: commissions, marketingCommissionEvents: events } = await import("../../app/db/schema");
const { snapshotPaidListingCommission, earnApprovedListingCommissions, cancelUnapprovedRepresentativeCommissions } = await import("../../app/server/marketing-commission-ledger.server");
const { applyCommissionRefund } = await import("../../app/server/marketing-commission-admin.server");
const { queryCommissionReport, queryCommissionHistory } = await import("../../app/server/marketing-commission-queries.server");
const quote = (value: string) => '"' + value.replaceAll('"', '""') + '"';

before(async () => {
  const [marker] = await sql`SELECT shobj_description(oid, 'pg_database') AS value FROM pg_database WHERE datname = current_database()`;
  if (marker.value !== "codex-celis-marketing-disposable") throw new Error("Refusing an unmarked database.");
  await sql.unsafe("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
  await sql.unsafe("DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$; DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$");
  await sql.unsafe("GRANT USAGE ON SCHEMA public TO anon, authenticated");
  // Minimal pre-0041 base tables retain the real snapshot's columns/defaults.
  // Apply the actual shipped 0041/0042 SQL, including grants, checks and triggers.
  const snapshot = JSON.parse(readFileSync("drizzle/meta/0041_snapshot.json", "utf8"));
  for (const item of Object.values(snapshot.enums) as { name: string; values: string[] }[]) {
    await sql.unsafe(`CREATE TYPE ${quote(item.name)} AS ENUM (${item.values.map((value) => "'" + value.replaceAll("'", "''") + "'").join(",")})`);
  }
  for (const name of ["users", "roles", "profiles", "wallet_payments", "listings", "audit_logs", "permissions", "role_permissions", "notifications"]) {
    const columns = Object.values(snapshot.tables[`public.${name}`].columns) as { name: string; type: string; primaryKey: boolean; notNull: boolean; default?: string | number }[];
    const ddl = columns.map((column) => `${quote(column.name)} ${column.type}${column.default !== undefined ? " DEFAULT " + column.default : ""}${column.notNull ? " NOT NULL" : ""}${column.primaryKey ? " PRIMARY KEY" : ""}`);
    await sql.unsafe(`CREATE TABLE ${quote(name)} (${ddl.join(",")})`);
  }
  await sql.unsafe("CREATE UNIQUE INDEX fixture_roles_key ON roles(key); CREATE UNIQUE INDEX fixture_permissions_key ON permissions(key); CREATE UNIQUE INDEX fixture_role_permission ON role_permissions(role, permission_id)");
  for (const file of ["drizzle/0041_marketed_by_attribution.sql", "drizzle/0042_marketing_commission_ledger.sql", "drizzle/0043_payment_reconciliation_status.sql", "drizzle/0044_marketing_monthly_settlements.sql", "drizzle/0045_mobile_registration_guard.sql"]) {
    const legacyId = "00000000-0000-4000-8000-000000000045";
    if (file.endsWith("0045_mobile_registration_guard.sql")) {
      await db.insert(roles).values({ key: "seller", label: "Seller", domain: "customer" }).onConflictDoNothing();
      await db.insert(users).values({ id: legacyId, email: "before-rollout@example.test", role: "seller" });
    }
    await sql.begin(async (tx) => { for (const statement of readFileSync(file, "utf8").split("--> statement-breakpoint").filter((part) => part.trim())) await tx.unsafe(statement); });
    if (file.endsWith("0045_mobile_registration_guard.sql")) {
      const [legacy] = await sql`SELECT count(*)::int AS n FROM mobile_registration_claims WHERE user_id=${legacyId}`;
      assert.equal(legacy.n, 0, "Migration must not backfill existing users");
    }
  }
});
beforeEach(async () => {
  await sql.unsafe("TRUNCATE marketing_commission_events, marketing_commissions, customer_attributions, sales_representatives, wallet_payments, listings, audit_logs, profiles, users, notifications CASCADE");
  await sql`UPDATE marketing_commission_settings SET rate_bps=1500, started_at='2020-01-01'`;
  await db.insert(roles).values([{ key: "seller", label: "Seller", domain: "customer" }, { key: "finance", label: "Finance", domain: "internal" }]).onConflictDoNothing();
});
after(async () => { await sql.end(); await db.$client.end(); });

async function fixture(amount = 250, code = "REP-ABCDEF123456") {
  const sellerId = crypto.randomUUID(), staffId = crypto.randomUUID(), listingId = crypto.randomUUID(), paymentId = crypto.randomUUID();
  await db.insert(users).values([{ id: sellerId, email: "seller@example.test", role: "seller" }, { id: staffId, email: "staff@example.test", role: "finance", isInternal: true }]);
  const [rep] = await db.insert(reps).values({ userId: staffId, code, createdBy: staffId }).returning();
  await db.insert(attributions).values({ customerId: sellerId, representativeId: rep.id, source: "registration" });
  await db.insert(listings).values({ id: listingId, sellerId, title: "Fixture listing", description: "Test listing", categoryId: crypto.randomUUID(), price: 10000, deliveryMethod: "local_pickup", status: "pending_review" });
  const merchantRef = `fixture-${paymentId}`;
  await db.insert(walletPayments).values({ id: paymentId, userId: sellerId, listingId, walletProvider: "evc", amount, status: "completed", purpose: "listing_fee", merchantRef });
  const snapshot = () => db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, sellerId)).for("update");
    await snapshotPaidListingCommission(tx, merchantRef);
  });
  const approve = () => db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, sellerId)).for("update");
    await tx.update(listings).set({ status: "active" }).where(eq(listings.id, listingId));
    await earnApprovedListingCommissions(tx, listingId, staffId);
  });
  const refund = (feeCents: number, reference = "provider-123") => db.transaction((tx) => applyCommissionRefund(tx, { paymentId, feeCents, reference, reason: "Provider-confirmed fixture refund", kind: "refund", confirmed: true }, staffId));
  return { sellerId, staffId, listingId, paymentId, representativeId: rep.id, snapshot, approve, refund };
}
export { db, sql, fixture };

test("concurrent payment snapshots and approval retries produce one earning", async () => {
  const f = await fixture(100);
  await Promise.all(Array.from({ length: 8 }, f.snapshot));
  assert.equal((await db.select().from(commissions)).length, 1);
  assert.equal((await db.select().from(events)).length, 0);
  await Promise.all(Array.from({ length: 8 }, f.approve));
  const rows = await db.select().from(events); assert.equal(rows.length, 1); assert.equal(rows[0].amountCents, 15);
});

test("payment purpose, failures, organic accounts, free fees and pre-rollout collections are excluded", async () => {
  const f = await fixture();
  for (const status of ["failed", "processing", "pending_reconciliation"]) {
    await db.update(walletPayments).set({ status }).where(eq(walletPayments.id, f.paymentId)); await f.snapshot();
  }
  await db.update(walletPayments).set({ status: "completed", purpose: "feature_listing" }).where(eq(walletPayments.id, f.paymentId)); await f.snapshot();
  await db.update(walletPayments).set({ purpose: "listing_fee", amount: 0 }).where(eq(walletPayments.id, f.paymentId)); await f.snapshot();
  await db.update(walletPayments).set({ amount: 250, createdAt: new Date("2019-01-01") }).where(eq(walletPayments.id, f.paymentId)); await f.snapshot();
  await db.update(walletPayments).set({ createdAt: new Date() }).where(eq(walletPayments.id, f.paymentId));
  await db.update(attributions).set({ representativeId: null }).where(eq(attributions.customerId, f.sellerId)); await f.snapshot();
  assert.equal((await db.select().from(commissions)).length, 0);
});

test("rate and attribution changes after payment do not rewrite frozen earnings", async () => {
  const f = await fixture(); await f.snapshot();
  await sql`UPDATE marketing_commission_settings SET rate_bps=9000`;
  await db.update(attributions).set({ representativeId: null }).where(eq(attributions.customerId, f.sellerId));
  await f.approve(); const [row] = await db.select().from(commissions);
  assert.equal(row.rateBps, 1500); assert.equal(row.representativeId, f.representativeId); assert.equal(row.creditedCents, 38);
  await assert.rejects(sql`UPDATE marketing_commissions SET rate_bps=9000`, /immutable/);
});

test("deactivation cancels pending snapshots and reactivation cannot resurrect them", async () => {
  const f = await fixture(); await f.snapshot();
  await db.transaction(async (tx) => {
    await tx.select().from(reps).where(eq(reps.id, f.representativeId)).for("update");
    await tx.update(reps).set({ isActive: false }).where(eq(reps.id, f.representativeId));
    await cancelUnapprovedRepresentativeCommissions(tx, f.representativeId);
  });
  await db.update(reps).set({ isActive: true }).where(eq(reps.id, f.representativeId)); await f.approve();
  const [row] = await db.select().from(commissions); assert.equal(row.status, "cancelled"); assert.equal(row.cancellationReason, "representative_deactivated");
  assert.equal((await db.select().from(events)).length, 0);
});

test("approval racing deactivation serializes without duplicate earnings or deadlocks", async () => {
  const f = await fixture(); await f.snapshot();
  await Promise.all([f.approve(), db.transaction(async (tx) => {
    await tx.select().from(reps).where(eq(reps.id, f.representativeId)).for("update");
    await tx.update(reps).set({ isActive: false }).where(eq(reps.id, f.representativeId));
    await cancelUnapprovedRepresentativeCommissions(tx, f.representativeId);
  })]);
  const [row] = await db.select().from(commissions);
  const entries = await db.select().from(events);
  assert.ok(["earned", "cancelled"].includes(row.status));
  assert.equal(entries.length, row.status === "earned" ? 1 : 0);
  assert.equal(row.creditedCents, row.status === "earned" ? 38 : 0);
});

test("concurrent duplicate refunds reverse once and cumulative partial refunds end at zero", async () => {
  const f = await fixture(); await f.snapshot(); await f.approve();
  await Promise.all(Array.from({ length: 8 }, () => f.refund(100)));
  await f.refund(150, "provider-456");
  const [row] = await db.select().from(commissions); assert.equal(row.refundedFeeCents, 250); assert.equal(row.reversedCents, 38);
  assert.equal((await db.select().from(events)).length, 3);
  const [{ total }] = await sql`SELECT sum(amount_cents)::int total FROM marketing_commission_events`; assert.equal(total, 0);
  await assert.rejects(f.refund(101), /different refund details/);
  await assert.rejects(f.refund(1, "provider-over"), /exceeds/);
});

test("refund before approval reduces the earning; complete refund blocks earning", async () => {
  const f = await fixture(); await f.snapshot(); await f.refund(100); await f.approve();
  const [row] = await db.select().from(commissions); assert.equal(row.creditedCents, 23); assert.equal(row.reversedCents, 0);
  await f.refund(150, "provider-final");
  const [{ total }] = await sql`SELECT sum(amount_cents)::int total FROM marketing_commission_events`; assert.equal(total, 0);
});

test("a full refund before approval cancels the snapshot without creating an earning", async () => {
  const f = await fixture(); await f.snapshot(); await f.refund(250); await f.approve();
  const [row] = await db.select().from(commissions); assert.equal(row.status, "cancelled"); assert.equal(row.creditedCents, 0);
  assert.equal((await db.select().from(events)).filter((event) => event.kind === "earning").length, 0);
});

test("ledger events cannot be edited or deleted and financial checks reject corrupt counters", async () => {
  const f = await fixture(); await f.snapshot(); await f.approve();
  await assert.rejects(sql`UPDATE marketing_commission_events SET amount_cents=999`, /append-only/);
  await assert.rejects(sql`DELETE FROM marketing_commission_events`, /append-only/);
  await assert.rejects(sql`UPDATE marketing_commissions SET refunded_fee_cents=251`, /marketing_commissions_valid/);
  await assert.rejects(sql`UPDATE marketing_commissions SET status='awaiting_listing'`, /Invalid commission status/);
});

test("audit failure rolls back the refund event and financial counters together", async () => {
  const f = await fixture(); await f.snapshot(); await f.approve();
  await sql.unsafe("CREATE FUNCTION fixture_reject_refund_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='marketing_commission_refund_recorded' THEN RAISE EXCEPTION 'fixture audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER fixture_reject_refund_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION fixture_reject_refund_audit()");
  try {
    await assert.rejects(f.refund(100));
    const [row] = await db.select().from(commissions); assert.equal(row.refundedFeeCents, 0); assert.equal(row.reversedCents, 0);
    assert.equal((await db.select().from(events)).length, 1);
  } finally { await sql.unsafe("DROP TRIGGER fixture_reject_refund_audit ON audit_logs; DROP FUNCTION fixture_reject_refund_audit()"); }
});

test("own reports and history cannot expose another representative's payment", async () => {
  const f = await fixture(); await f.snapshot(); await f.approve();
  const range = { from: "2020-01-01", to: "2099-12-31", code: "REP-ABCDEF123456" };
  const owner = { id: f.staffId, isInternal: true }, stranger = { id: crypto.randomUUID(), isInternal: true };
  assert.equal((await queryCommissionReport(range, owner, [], true)).rows.length, 1);
  assert.equal((await queryCommissionReport(range, stranger, [], true)).rows.length, 0);
  await assert.rejects(queryCommissionHistory({ paymentId: f.paymentId }, stranger, []), /Forbidden/);
  assert.equal((await queryCommissionHistory({ paymentId: f.paymentId }, owner, [])).rows.length, 1);
  await assert.rejects(queryCommissionReport(range, owner, [], false), /Forbidden/);
  await assert.rejects(queryCommissionReport(range, { id: f.sellerId, isInternal: false }, [], true), /Forbidden/);
});

test("anonymous and authenticated database roles cannot access attribution or earnings", async () => {
  const f = await fixture(); await f.snapshot(); await f.approve();
  for (const role of ["anon", "authenticated"]) for (const table of ["sales_representatives", "customer_attributions", "marketing_commissions", "marketing_commission_events", "marketing_commission_settings"]) {
    await assert.rejects(sql.begin(async (tx) => { await tx.unsafe(`SET LOCAL ROLE ${quote(role)}`); await tx.unsafe(`SELECT * FROM ${quote(table)}`); }), /permission denied/);
    await sql.unsafe(`GRANT SELECT ON ${quote(table)} TO ${quote(role)}`);
    await sql.begin(async (tx) => { await tx.unsafe(`SET LOCAL ROLE ${quote(role)}`); assert.equal((await tx.unsafe(`SELECT * FROM ${quote(table)}`)).length, 0); });
  }
});
