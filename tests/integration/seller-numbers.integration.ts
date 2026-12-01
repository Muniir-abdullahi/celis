import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import postgres from "postgres";

// Standalone disposable fixture only; never uses DATABASE_URL or project .env.
const url = process.env.CELIS_SELLER_TEST_URL;
if (!url || new URL(url).hostname !== "127.0.0.1" || new URL(url).port !== "55440" || new URL(url).pathname !== "/celis_seller_test") throw new Error("Use the isolated seller-number fixture on port 55440.");
test("seller-number migration repairs existing sellers and covers both provisioning orders and concurrent upgrades", async () => {
  const sql = postgres(url, { max: 10, onnotice: () => {} });
  try {
    const [marker] = await sql`SELECT shobj_description(oid, 'pg_database') AS value FROM pg_database WHERE datname=current_database()`;
    assert.equal(marker.value, "codex-celis-seller-disposable");
    await sql.unsafe(`CREATE TABLE users (id uuid PRIMARY KEY, role text DEFAULT 'buyer', is_internal boolean DEFAULT false, is_super_admin boolean DEFAULT false);
      CREATE TABLE profiles (id uuid PRIMARY KEY REFERENCES users(id), display_name text NOT NULL, seller_number varchar(20) UNIQUE, updated_at timestamptz DEFAULT now());`);
    const existing = crypto.randomUUID(), missing = crypto.randomUUID(), staff = crypto.randomUUID(), buyer = crypto.randomUUID();
    for (const [id, role, internal] of [[existing, "seller", false], [missing, "seller", false], [staff, "seller", true], [buyer, "buyer", false]] as const) {
      await sql`INSERT INTO users(id,role,is_internal) VALUES (${id},${role},${internal})`;
      await sql`INSERT INTO profiles(id,display_name,seller_number) VALUES (${id},'Fixture',${id === existing ? "10000000" : null})`;
    }
    const migration = readFileSync("drizzle/0046_seller_number_assignment.sql", "utf8");
    await sql.begin(async (tx) => { for (const statement of migration.split("--> statement-breakpoint")) if (statement.trim()) await tx.unsafe(statement); });
    const [preserved] = await sql`SELECT seller_number FROM profiles WHERE id=${existing}`;
    assert.equal(preserved.seller_number, "10000000");
    const [repaired] = await sql`SELECT seller_number FROM profiles WHERE id=${missing}`;
    assert.match(repaired.seller_number, /^\d{8}$/); assert.notEqual(repaired.seller_number, preserved.seller_number);
    const excluded = await sql`SELECT seller_number FROM profiles WHERE id IN (${staff},${buyer})`;
    assert.ok(excluded.every((row) => row.seller_number === null));
    await sql`UPDATE users SET role='seller' WHERE id=${buyer}`;
    assert.match((await sql`SELECT seller_number FROM profiles WHERE id=${buyer}`)[0].seller_number, /^\d{8}$/);
    const newSeller = crypto.randomUUID();
    await sql`INSERT INTO users(id,role) VALUES (${newSeller},'seller')`;
    await sql`INSERT INTO profiles(id,display_name) VALUES (${newSeller},'New seller')`;
    const number = (await sql`SELECT seller_number FROM profiles WHERE id=${newSeller}`)[0].seller_number;
    assert.match(number, /^\d{8}$/);
    await sql`UPDATE profiles SET display_name='Renamed', seller_number=NULL WHERE id=${newSeller}`;
    assert.equal((await sql`SELECT seller_number FROM profiles WHERE id=${newSeller}`)[0].seller_number, number);
    await Promise.all(Array.from({ length: 16 }, async () => {
      const id = crypto.randomUUID();
      await sql`INSERT INTO users(id) VALUES (${id})`;
      await sql`INSERT INTO profiles(id,display_name) VALUES (${id},'Concurrent')`;
      await sql`UPDATE users SET role='seller' WHERE id=${id}`;
    }));
    const [counts] = await sql`SELECT count(*)::int AS n, count(DISTINCT p.seller_number)::int AS unique_n FROM profiles p JOIN users u USING(id) WHERE u.role='seller' AND NOT u.is_internal`;
    assert.equal(counts.n, counts.unique_n);
  } finally { await sql.end(); }
});
