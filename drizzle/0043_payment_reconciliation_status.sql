ALTER TABLE "wallet_payments" ALTER COLUMN "status" SET DATA TYPE varchar(32);--> statement-breakpoint
ALTER TABLE "wallet_payments" ALTER COLUMN "status" SET DEFAULT 'pending';--> statement-breakpoint
CREATE INDEX "marketing_commissions_created_payment" ON "marketing_commissions" USING btree ("created_at","payment_id");