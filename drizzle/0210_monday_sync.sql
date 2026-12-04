CREATE TABLE "monday_links" (
	"client_id" uuid NOT NULL,
	"board_id" text NOT NULL,
	"item_id" text NOT NULL,
	"ticket_id" integer NOT NULL,
	"item_updated_at" text DEFAULT '' NOT NULL,
	"ticket_hash" text DEFAULT '' NOT NULL,
	"url" text,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "monday_sync_state" (
	"client_id" uuid PRIMARY KEY NOT NULL,
	"last_run_at" timestamp with time zone,
	"last_ok" boolean,
	"last_error" text,
	"counts" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "monday_links" ADD CONSTRAINT "monday_links_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monday_sync_state" ADD CONSTRAINT "monday_sync_state_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "monday_links_item_idx" ON "monday_links" USING btree ("client_id","board_id","item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "monday_links_ticket_idx" ON "monday_links" USING btree ("ticket_id");
--> statement-breakpoint
INSERT INTO "ticket_sources" ("key", "name", "position") VALUES ('monday', 'Monday', 4) ON CONFLICT DO NOTHING;
