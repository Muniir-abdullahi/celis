CREATE TABLE "mobile_registration_claims" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "mobile_registration_attempts" CHECK ("mobile_registration_claims"."attempts" BETWEEN 0 AND 20)
);
--> statement-breakpoint
ALTER TABLE "mobile_registration_claims" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "mobile_registration_policy" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mobile_registration_policy_singleton" CHECK ("mobile_registration_policy"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE "mobile_registration_policy" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "mobile_registration_claims" ADD CONSTRAINT "mobile_registration_claims_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
REVOKE ALL ON TABLE public.mobile_registration_policy, public.mobile_registration_claims FROM anon, authenticated;
--> statement-breakpoint
INSERT INTO public.mobile_registration_policy (id) VALUES (1) ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- No backfill. Mark only newly provisioned application accounts. Auth birth and
-- verified identity are independently checked by the server before any assignment.
CREATE FUNCTION public.mark_mobile_registration() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
 IF NOT NEW.is_internal AND NOT NEW.is_super_admin AND EXISTS(SELECT 1 FROM public.roles WHERE key=NEW.role AND domain='customer') THEN
  INSERT INTO public.mobile_registration_claims(user_id,created_at) VALUES(NEW.id,clock_timestamp()) ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.mark_mobile_registration() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER mark_mobile_registration AFTER INSERT ON public.users FOR EACH ROW EXECUTE FUNCTION public.mark_mobile_registration();
--> statement-breakpoint
CREATE FUNCTION public.protect_mobile_registration_claim() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
 IF ROW(NEW.user_id,NEW.created_at) IS DISTINCT FROM ROW(OLD.user_id,OLD.created_at)
 OR NEW.attempts<OLD.attempts OR (OLD.completed_at IS NOT NULL AND NEW.completed_at IS DISTINCT FROM OLD.completed_at) THEN
  RAISE EXCEPTION 'Registration identity, attempt history and completion are immutable';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER protect_mobile_registration_claim BEFORE UPDATE ON public.mobile_registration_claims FOR EACH ROW EXECUTE FUNCTION public.protect_mobile_registration_claim();