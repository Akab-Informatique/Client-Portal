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
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cashflow_detections" ADD CONSTRAINT "cashflow_detections_recurring_payment_id_recurring_payments_id_fk" FOREIGN KEY ("recurring_payment_id") REFERENCES "public"."recurring_payments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cashflow_detections_vendor_idx" ON "cashflow_detections" USING btree ("vendor_key");