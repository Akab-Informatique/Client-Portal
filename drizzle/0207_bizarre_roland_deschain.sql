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
ALTER TABLE "vendor_cost_links" ADD CONSTRAINT "vendor_cost_links_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_cost_links" ADD CONSTRAINT "vendor_cost_links_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vendor_cost_links_item_idx" ON "vendor_cost_links" USING btree ("item_key");--> statement-breakpoint
CREATE INDEX "vendor_cost_links_vendor_idx" ON "vendor_cost_links" USING btree ("vendor_key");