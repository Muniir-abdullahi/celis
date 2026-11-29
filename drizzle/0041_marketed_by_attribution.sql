CREATE TABLE "customer_attributions" (
	"customer_id" uuid PRIMARY KEY NOT NULL,
	"representative_id" uuid,
	"source" varchar(20) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "customer_attributions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sales_representatives" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"code" varchar(16) NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_representatives_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "sales_representatives_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "sales_representatives" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "customer_attributions" ADD CONSTRAINT "customer_attributions_customer_id_users_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_attributions" ADD CONSTRAINT "customer_attributions_representative_id_sales_representatives_id_fk" FOREIGN KEY ("representative_id") REFERENCES "public"."sales_representatives"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_representatives" ADD CONSTRAINT "sales_representatives_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_representatives" ADD CONSTRAINT "sales_representatives_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_attributions_representative_created" ON "customer_attributions" USING btree ("representative_id","created_at");--> statement-breakpoint
CREATE INDEX "sales_representatives_status_created" ON "sales_representatives" USING btree ("is_active","created_at");
--> statement-breakpoint
-- No client RLS policies: only trusted server actions may read/write attribution.
REVOKE ALL ON TABLE public.sales_representatives, public.customer_attributions FROM anon, authenticated;
--> statement-breakpoint
INSERT INTO public.permissions (key, label, description) VALUES
  ('marketing:read', 'View sales attribution', 'View representative profiles and customer attribution.'),
  ('marketing:manage', 'Manage sales representatives', 'Create representative profiles and activate or deactivate codes.'),
  ('marketing:attribution', 'Correct customer attribution', 'Correct customer attribution with a reason and audit trail.')
ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint
-- Representatives receive no administrator privileges automatically.
INSERT INTO public.roles (key, label, description, domain, is_system)
VALUES ('sales_representative', 'Sales representative', 'Direct sales staff acquiring Celis customers.', 'internal', false)
ON CONFLICT (key) DO NOTHING;
