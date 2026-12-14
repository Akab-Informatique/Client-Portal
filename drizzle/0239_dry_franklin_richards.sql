ALTER TABLE "clients" ADD COLUMN "custom_ticket_ui" text;--> statement-breakpoint
ALTER TABLE "monday_sync_state" ADD COLUMN "sync_from" text;--> statement-breakpoint
ALTER TABLE "monday_sync_state" ADD COLUMN "push_portal" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "escalated_to_akab_at" timestamp with time zone;