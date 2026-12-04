CREATE TABLE "cashflow_detections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_key" text NOT NULL,
	"vendor_name" text NOT NULL,
	"qb_vendor_id" text,
	"cadence" text NOT NULL,
	"amount_cents" bigint DEFAULT 0 NOT NULL,
	"day" integer,
	"month" integer,
	"last_date" text NOT NULL,
	"occurrences" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"recurring_payment_id" uuid,
	"notified_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendor_cost_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_key" text,
	"vendor_key" text,
	"kind" text NOT NULL,
	"client_id" uuid,
	"target_id" text,
	"share_cents" bigint,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendor_credits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quickbooks_id" text NOT NULL,
	"vendor_id" uuid,
	"qb_vendor_id" text,
	"vendor_name" text NOT NULL,
	"doc_number" text,
	"issued_on" text NOT NULL,
	"total_cents" bigint DEFAULT 0 NOT NULL,
	"balance_cents" bigint DEFAULT 0 NOT NULL,
	"memo" text,
	"qb_updated_at" timestamp with time zone,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cashflow_detections" ADD CONSTRAINT "cashflow_detections_recurring_payment_id_recurring_payments_id_fk" FOREIGN KEY ("recurring_payment_id") REFERENCES "public"."recurring_payments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_cost_links" ADD CONSTRAINT "vendor_cost_links_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_cost_links" ADD CONSTRAINT "vendor_cost_links_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_credits" ADD CONSTRAINT "vendor_credits_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cashflow_detections_vendor_idx" ON "cashflow_detections" USING btree ("vendor_key");--> statement-breakpoint
CREATE INDEX "vendor_cost_links_item_idx" ON "vendor_cost_links" USING btree ("item_key");--> statement-breakpoint
CREATE INDEX "vendor_cost_links_vendor_idx" ON "vendor_cost_links" USING btree ("vendor_key");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_credits_quickbooks_idx" ON "vendor_credits" USING btree ("quickbooks_id");--> statement-breakpoint
CREATE INDEX "vendor_credits_vendor_idx" ON "vendor_credits" USING btree ("vendor_id");
--> statement-breakpoint
UPDATE "cashflow_detections" SET "notified_at" = now() WHERE "notified_at" IS NULL;
