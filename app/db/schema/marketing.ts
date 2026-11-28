import { boolean, index, pgTable, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import { users } from "./users";

export const salesRepresentatives = pgTable("sales_representatives", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().unique().references(() => users.id),
  code: varchar("code", { length: 16 }).notNull().unique(),
  isActive: boolean("is_active").notNull().default(true),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({ status: index("sales_representatives_status_created").on(t.isActive, t.createdAt) })).enableRLS();

// A null representative is an explicit organic registration, not an unfilled slot.
export const customerAttributions = pgTable("customer_attributions", {
  customerId: uuid("customer_id").primaryKey().references(() => users.id),
  representativeId: uuid("representative_id").references(() => salesRepresentatives.id),
  source: varchar("source", { length: 20 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({ representative: index("customer_attributions_representative_created").on(t.representativeId, t.createdAt) })).enableRLS();
