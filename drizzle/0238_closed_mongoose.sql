ALTER TABLE "proj_projects" ADD COLUMN "converted_ticket_id" bigint;--> statement-breakpoint
ALTER TABLE "proj_projects" ADD COLUMN "converted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "converted_ticket_id" bigint;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "converted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "ticket_id" bigint;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "ticket_number" text;