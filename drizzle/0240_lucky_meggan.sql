CREATE TABLE "monday_synced_notes" (
	"client_id" uuid NOT NULL,
	"item_id" text NOT NULL,
	"ref" text NOT NULL,
	"direction" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "monday_links" ADD COLUMN "notes_baselined" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "monday_links" ADD COLUMN "notes_synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "monday_synced_notes" ADD CONSTRAINT "monday_synced_notes_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "monday_synced_notes_idx" ON "monday_synced_notes" USING btree ("client_id","item_id","ref");