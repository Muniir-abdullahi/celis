CREATE TABLE "marketing_settlement_allocations" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"settlement_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "marketing_settlement_allocations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "marketing_settlement_items" (
	"settlement_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	CONSTRAINT "marketing_settlement_items_settlement_id_event_id_pk" PRIMARY KEY("settlement_id","event_id")
);
--> statement-breakpoint
ALTER TABLE "marketing_settlement_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "marketing_settlement_payouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"settlement_id" uuid NOT NULL,
	"amount_cents" bigint NOT NULL,
	"method" varchar(20) NOT NULL,
	"reference" varchar(100) NOT NULL,
	"paid_at" timestamp with time zone NOT NULL,
	"recorded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketing_settlement_payouts_settlement_id_unique" UNIQUE("settlement_id"),
	CONSTRAINT "marketing_settlement_payouts_reference_unique" UNIQUE("reference"),
	CONSTRAINT "marketing_settlement_payout_valid" CHECK ("marketing_settlement_payouts"."amount_cents" BETWEEN 1 AND 9007199254740991 AND "marketing_settlement_payouts"."method" IN ('bank_transfer', 'mobile_wallet'))
);
--> statement-breakpoint
ALTER TABLE "marketing_settlement_payouts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "marketing_settlements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"representative_id" uuid NOT NULL,
	"month" varchar(7) NOT NULL,
	"version" integer NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"as_of" timestamp with time zone NOT NULL,
	"net_cents" bigint NOT NULL,
	"event_count" integer NOT NULL,
	"status" varchar(20) DEFAULT 'prepared' NOT NULL,
	"prepared_by" uuid NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"payout_started_by" uuid,
	"payout_started_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketing_settlement_valid" CHECK ("marketing_settlements"."version" > 0 AND "marketing_settlements"."event_count" >= 0 AND "marketing_settlements"."net_cents" BETWEEN -9007199254740991 AND 9007199254740991 AND "marketing_settlements"."status" IN ('prepared', 'approved', 'processing', 'paid', 'superseded') AND ("marketing_settlements"."approved_by" IS NULL OR "marketing_settlements"."approved_by" <> "marketing_settlements"."prepared_by") AND ("marketing_settlements"."status" NOT IN ('approved', 'processing', 'paid') OR ("marketing_settlements"."approved_by" IS NOT NULL AND "marketing_settlements"."approved_at" IS NOT NULL AND "marketing_settlements"."net_cents" > 0)) AND ("marketing_settlements"."status" NOT IN ('processing', 'paid') OR ("marketing_settlements"."payout_started_by" IS NOT NULL AND "marketing_settlements"."payout_started_at" IS NOT NULL)))
);
--> statement-breakpoint
ALTER TABLE "marketing_settlements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "marketing_settlement_allocations" ADD CONSTRAINT "marketing_settlement_allocations_event_id_marketing_commission_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."marketing_commission_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_settlement_allocations" ADD CONSTRAINT "marketing_settlement_allocations_settlement_id_marketing_settlements_id_fk" FOREIGN KEY ("settlement_id") REFERENCES "public"."marketing_settlements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_settlement_items" ADD CONSTRAINT "marketing_settlement_items_settlement_id_marketing_settlements_id_fk" FOREIGN KEY ("settlement_id") REFERENCES "public"."marketing_settlements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_settlement_items" ADD CONSTRAINT "marketing_settlement_items_event_id_marketing_commission_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."marketing_commission_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_settlement_payouts" ADD CONSTRAINT "marketing_settlement_payouts_settlement_id_marketing_settlements_id_fk" FOREIGN KEY ("settlement_id") REFERENCES "public"."marketing_settlements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_settlement_payouts" ADD CONSTRAINT "marketing_settlement_payouts_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_settlements" ADD CONSTRAINT "marketing_settlements_representative_id_sales_representatives_id_fk" FOREIGN KEY ("representative_id") REFERENCES "public"."sales_representatives"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_settlements" ADD CONSTRAINT "marketing_settlements_prepared_by_users_id_fk" FOREIGN KEY ("prepared_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_settlements" ADD CONSTRAINT "marketing_settlements_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_settlements" ADD CONSTRAINT "marketing_settlements_payout_started_by_users_id_fk" FOREIGN KEY ("payout_started_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "marketing_settlement_allocation_statement" ON "marketing_settlement_allocations" USING btree ("settlement_id");--> statement-breakpoint
CREATE UNIQUE INDEX "marketing_settlement_revision" ON "marketing_settlements" USING btree ("representative_id","month","version");--> statement-breakpoint
CREATE UNIQUE INDEX "marketing_settlement_one_open" ON "marketing_settlements" USING btree ("representative_id") WHERE "marketing_settlements"."status" IN ('prepared', 'approved', 'processing');--> statement-breakpoint
CREATE INDEX "marketing_settlement_month_status" ON "marketing_settlements" USING btree ("month","status","created_at");--> statement-breakpoint
CREATE INDEX "marketing_settlement_representative_created" ON "marketing_settlements" USING btree ("representative_id","created_at");
--> statement-breakpoint
REVOKE ALL ON TABLE public.marketing_settlements, public.marketing_settlement_items, public.marketing_settlement_allocations, public.marketing_settlement_payouts FROM anon, authenticated;
--> statement-breakpoint
INSERT INTO public.permissions (key, label, description) VALUES
 ('marketing:settlements', 'View commission settlements', 'View all monthly statements and confirmed payout records.'),
 ('marketing:prepare_settlements', 'Prepare commission statements', 'Prepare or supersede unpaid statements; never changes paid history.'),
 ('marketing:approve_settlements', 'Approve commission statements', 'Approve reconciled statements prepared by another staff member.'),
 ('marketing:record_payouts', 'Record confirmed commission payouts', 'Record externally confirmed full payouts of approved statements.')
ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint
-- Preserve financial history and enforce state transitions beyond application code.
CREATE FUNCTION public.protect_marketing_settlement() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
DECLARE item_count bigint; item_total bigint;
BEGIN
 IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Settlement history cannot be deleted'; END IF;
 IF ROW(NEW.representative_id, NEW.month, NEW.version, NEW.period_end, NEW.as_of, NEW.net_cents, NEW.event_count, NEW.prepared_by, NEW.created_at)
 IS DISTINCT FROM ROW(OLD.representative_id, OLD.month, OLD.version, OLD.period_end, OLD.as_of, OLD.net_cents, OLD.event_count, OLD.prepared_by, OLD.created_at) THEN
  RAISE EXCEPTION 'Settlement revisions are immutable; prepare a new revision';
 END IF;
 IF OLD.status IN ('paid', 'superseded') THEN RAISE EXCEPTION 'Terminal settlement history is immutable'; END IF;
 IF OLD.approved_by IS NOT NULL AND ROW(NEW.approved_by, NEW.approved_at) IS DISTINCT FROM ROW(OLD.approved_by, OLD.approved_at) THEN
  RAISE EXCEPTION 'Settlement approval cannot be rewritten';
 END IF;
 IF NOT ((OLD.status='prepared' AND NEW.status IN ('approved','superseded')) OR (OLD.status='approved' AND NEW.status IN ('processing','superseded')) OR (OLD.status='processing' AND NEW.status IN ('paid','superseded'))) THEN
  RAISE EXCEPTION 'Invalid settlement status transition';
 END IF;
 IF OLD.payout_started_at IS NOT NULL AND ROW(NEW.payout_started_by, NEW.payout_started_at) IS DISTINCT FROM ROW(OLD.payout_started_by, OLD.payout_started_at) THEN
  RAISE EXCEPTION 'Payout reservation cannot be rewritten';
 END IF;
 IF NEW.status IN ('approved', 'processing', 'paid') THEN
  SELECT count(*), coalesce(sum(e.amount_cents),0) INTO item_count,item_total
   FROM public.marketing_settlement_allocations a JOIN public.marketing_commission_events e ON e.id=a.event_id WHERE a.settlement_id=NEW.id;
  IF item_count<>NEW.event_count OR item_total<>NEW.net_cents THEN RAISE EXCEPTION 'Settlement allocations do not reconcile'; END IF;
 END IF;
 IF NEW.status='paid' AND NOT EXISTS(SELECT 1 FROM public.marketing_settlement_payouts WHERE settlement_id=NEW.id AND amount_cents=NEW.net_cents) THEN
  RAISE EXCEPTION 'Confirmed payout required before paid status';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER protect_marketing_settlement BEFORE UPDATE OR DELETE ON public.marketing_settlements FOR EACH ROW EXECUTE FUNCTION public.protect_marketing_settlement();
--> statement-breakpoint
CREATE FUNCTION public.protect_marketing_settlement_item() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Statement items are immutable'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.marketing_settlements s JOIN public.marketing_commission_events e ON e.id=NEW.event_id
  JOIN public.marketing_commissions c ON c.payment_id=e.payment_id WHERE s.id=NEW.settlement_id AND s.status='prepared'
  AND c.representative_id=s.representative_id AND e.amount_cents<>0
  AND ((e.kind='earning' AND e.created_at<s.period_end) OR (e.kind<>'earning' AND e.created_at<=s.as_of))) THEN
  RAISE EXCEPTION 'Invalid statement event allocation';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER protect_marketing_settlement_item BEFORE INSERT OR UPDATE OR DELETE ON public.marketing_settlement_items FOR EACH ROW EXECUTE FUNCTION public.protect_marketing_settlement_item();
--> statement-breakpoint
CREATE FUNCTION public.protect_marketing_settlement_allocation() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
 IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'Allocations cannot be rewritten'; END IF;
 IF TG_OP='DELETE' THEN
  IF NOT EXISTS(SELECT 1 FROM public.marketing_settlements WHERE id=OLD.settlement_id AND status='superseded') THEN RAISE EXCEPTION 'Only superseded unpaid allocations can be released'; END IF;
  RETURN OLD;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.marketing_settlement_items i JOIN public.marketing_settlements s ON s.id=i.settlement_id WHERE i.settlement_id=NEW.settlement_id AND i.event_id=NEW.event_id AND s.status='prepared') THEN
  RAISE EXCEPTION 'Allocation must belong to a prepared statement item';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER protect_marketing_settlement_allocation BEFORE INSERT OR UPDATE OR DELETE ON public.marketing_settlement_allocations FOR EACH ROW EXECUTE FUNCTION public.protect_marketing_settlement_allocation();
--> statement-breakpoint
CREATE FUNCTION public.protect_marketing_settlement_payout() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Confirmed payout records are immutable'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.marketing_settlements s WHERE s.id=NEW.settlement_id AND s.status='processing' AND s.net_cents=NEW.amount_cents AND NEW.paid_at>=s.payout_started_at) THEN
  RAISE EXCEPTION 'Payout must match a fully approved statement';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER protect_marketing_settlement_payout BEFORE INSERT OR UPDATE OR DELETE ON public.marketing_settlement_payouts FOR EACH ROW EXECUTE FUNCTION public.protect_marketing_settlement_payout();