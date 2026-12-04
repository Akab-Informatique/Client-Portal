CREATE TABLE "godaddy_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"external_id" text NOT NULL,
	"name" text NOT NULL,
	"expires_on" text,
	"auto_renew" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT '' NOT NULL,
	"created_on" text,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendor_dropped_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_name" text NOT NULL,
	"doc_number" text,
	"issued_on" text,
	"due_on" text,
	"subtotal_cents" bigint DEFAULT 0 NOT NULL,
	"tax_cents" bigint DEFAULT 0 NOT NULL,
	"total_cents" bigint DEFAULT 0 NOT NULL,
	"currency" text DEFAULT 'CAD' NOT NULL,
	"payment_method" text,
	"client_id" uuid,
	"category" text,
	"folder_path" text,
	"file_name" text,
	"sharepoint_url" text,
	"reason" text,
	"status" text DEFAULT 'to_pay' NOT NULL,
	"source" text DEFAULT 'drop' NOT NULL,
	"paid_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendor_invoice_intake" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" text NOT NULL,
	"from_address" text,
	"subject" text,
	"status" text DEFAULT 'processing' NOT NULL,
	"note" text,
	"dropped_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "vendor_dropped_invoices" ADD CONSTRAINT "vendor_dropped_invoices_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_dropped_invoices" ADD CONSTRAINT "vendor_dropped_invoices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "godaddy_items_idx" ON "godaddy_items" USING btree ("kind","external_id");--> statement-breakpoint
CREATE INDEX "vendor_dropped_due_idx" ON "vendor_dropped_invoices" USING btree ("due_on");--> statement-breakpoint
CREATE INDEX "vendor_dropped_status_idx" ON "vendor_dropped_invoices" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_invoice_intake_msg_idx" ON "vendor_invoice_intake" USING btree ("message_id");