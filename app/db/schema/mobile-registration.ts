import { check, integer, pgTable, timestamp, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { users } from "./users";

export const mobileRegistrationPolicy = pgTable("mobile_registration_policy", {
  id: integer("id").primaryKey().default(1), startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({ singleton: check("mobile_registration_policy_singleton", sql`${t.id} = 1`) })).enableRLS();

export const mobileRegistrationClaims = pgTable("mobile_registration_claims", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  attempts: integer("attempts").notNull().default(0), completedAt: timestamp("completed_at", { withTimezone: true }),
}, (t) => ({ attempts: check("mobile_registration_attempts", sql`${t.attempts} BETWEEN 0 AND 20`) })).enableRLS();
