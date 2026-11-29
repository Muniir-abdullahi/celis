CREATE TABLE "marketing_commission_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payment_id" uuid NOT NULL,
	"event_key" varchar(180) NOT NULL,
	"kind" varchar(20) NOT NULL,
	"amount_cents" integer NOT NULL,
	"fee_refund_cents" integer DEFAULT 0 NOT NULL,
	"reference" varchar(100),
	"reason" text,
	"actor_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketing_commission_events_event_key_unique" UNIQUE("event_key"),
	CONSTRAINT "marketing_commission_events_valid" CHECK (("marketing_commission_events"."kind" = 'earning' AND "marketing_commission_events"."amount_cents" >= 0 AND "marketing_commission_events"."fee_refund_cents" = 0) OR ("marketing_commission_events"."kind" IN ('refund', 'chargeback') AND "marketing_commission_events"."amount_cents" <= 0 AND "marketing_commission_events"."fee_refund_cents" > 0 AND "marketing_commission_events"."reference" IS NOT NULL AND "marketing_commission_events"."reason" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "marketing_commission_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "marketing_commission_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"rate_bps" integer DEFAULT 1500 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketing_commission_settings_valid" CHECK ("marketing_commission_settings"."id" = 1 AND "marketing_commission_settings"."rate_bps" BETWEEN 0 AND 10000)
);
--> statement-breakpoint
ALTER TABLE "marketing_commission_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "marketing_commissions" (
	"payment_id" uuid PRIMARY KEY NOT NULL,
	"listing_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"representative_id" uuid NOT NULL,
	"fee_cents" integer NOT NULL,
	"rate_bps" integer NOT NULL,
	"amount_cents" integer NOT NULL,
	"refunded_fee_cents" integer DEFAULT 0 NOT NULL,
	"credited_cents" integer DEFAULT 0 NOT NULL,
	"reversed_cents" integer DEFAULT 0 NOT NULL,
	"status" varchar(20) DEFAULT 'awaiting_listing' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"earned_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancellation_reason" text,
	CONSTRAINT "marketing_commissions_valid" CHECK ("marketing_commissions"."fee_cents" > 0 AND "marketing_commissions"."rate_bps" BETWEEN 0 AND 10000 AND "marketing_commissions"."amount_cents" >= 0 AND "marketing_commissions"."refunded_fee_cents" BETWEEN 0 AND "marketing_commissions"."fee_cents" AND "marketing_commissions"."credited_cents" BETWEEN 0 AND "marketing_commissions"."amount_cents" AND "marketing_commissions"."reversed_cents" BETWEEN 0 AND "marketing_commissions"."credited_cents" AND "marketing_commissions"."status" IN ('awaiting_listing', 'earned', 'cancelled'))
);
--> statement-breakpoint
ALTER TABLE "marketing_commissions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "marketing_commission_events" ADD CONSTRAINT "marketing_commission_events_payment_id_marketing_commissions_payment_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."marketing_commissions"("payment_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_commission_events" ADD CONSTRAINT "marketing_commission_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_commissions" ADD CONSTRAINT "marketing_commissions_payment_id_wallet_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."wallet_payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_commissions" ADD CONSTRAINT "marketing_commissions_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_commissions" ADD CONSTRAINT "marketing_commissions_customer_id_users_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_commissions" ADD CONSTRAINT "marketing_commissions_representative_id_sales_representatives_id_fk" FOREIGN KEY ("representative_id") REFERENCES "public"."sales_representatives"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "marketing_commission_events_payment_created" ON "marketing_commission_events" USING btree ("payment_id","created_at");--> statement-breakpoint
CREATE INDEX "marketing_commission_events_created" ON "marketing_commission_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "marketing_commissions_listing" ON "marketing_commissions" USING btree ("listing_id");--> statement-breakpoint
CREATE INDEX "marketing_commissions_representative_created" ON "marketing_commissions" USING btree ("representative_id","created_at");--> statement-breakpoint
REVOKE ALL ON TABLE public.marketing_commission_settings, public.marketing_commissions, public.marketing_commission_events FROM anon, authenticated;
--> statement-breakpoint
INSERT INTO public.marketing_commission_settings (id, rate_bps) VALUES (1, 1500) ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO public.permissions (key, label, description) VALUES
 ('marketing:commissions', 'View sales commissions', 'View all representative commission snapshots and ledger events.'),
 ('marketing:configure', 'Configure commission rate', 'Change the rate for future confirmed listing payments.'),
 ('marketing:finance', 'Record commission refunds', 'Record provider-confirmed refunds or chargebacks and reverse commission.'),
 ('marketing:own', 'View own commissions', 'View only the signed-in representative''s own earnings.')
ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint
INSERT INTO public.role_permissions (role, permission_id)
 SELECT 'sales_representative', id FROM public.permissions WHERE key = 'marketing:own'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Immutable journal entries and frozen financial snapshots require triggers:
-- Drizzle cannot model immutable-column or append-only table policies.
CREATE FUNCTION public.protect_marketing_commission_events() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
 RAISE EXCEPTION 'Commission events are append-only; record a compensating event';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER protect_marketing_commission_events BEFORE UPDATE OR DELETE
ON public.marketing_commission_events FOR EACH ROW EXECUTE FUNCTION public.protect_marketing_commission_events();
--> statement-breakpoint
CREATE FUNCTION public.protect_marketing_commission_snapshot() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
 IF ROW(NEW.payment_id, NEW.listing_id, NEW.customer_id, NEW.representative_id, NEW.fee_cents, NEW.rate_bps, NEW.amount_cents, NEW.created_at)
 IS DISTINCT FROM ROW(OLD.payment_id, OLD.listing_id, OLD.customer_id, OLD.representative_id, OLD.fee_cents, OLD.rate_bps, OLD.amount_cents, OLD.created_at) THEN
  RAISE EXCEPTION 'Original commission snapshots are immutable';
 END IF;
 IF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status = 'awaiting_listing' AND NEW.status IN ('earned', 'cancelled')) THEN
  RAISE EXCEPTION 'Invalid commission status transition';
 END IF;
 IF NEW.refunded_fee_cents < OLD.refunded_fee_cents OR NEW.reversed_cents < OLD.reversed_cents THEN
  RAISE EXCEPTION 'Refunds and reversals cannot be decreased';
 END IF;
 IF NEW.credited_cents IS DISTINCT FROM OLD.credited_cents AND NOT (OLD.status = 'awaiting_listing' AND NEW.status = 'earned') THEN
  RAISE EXCEPTION 'Earned credit cannot be rewritten';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER protect_marketing_commission_snapshot BEFORE UPDATE ON public.marketing_commissions
FOR EACH ROW EXECUTE FUNCTION public.protect_marketing_commission_snapshot();