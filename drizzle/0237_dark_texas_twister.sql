CREATE TABLE "phone_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"direction" text NOT NULL,
	"number" text NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"client_name" text,
	"company_id" bigint,
	"outcome" text DEFAULT 'answered' NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"answered_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"duration_sec" integer DEFAULT 0 NOT NULL,
	"ticket_id" bigint,
	"ticket_number" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "calendar_blocks" ADD COLUMN "place" text DEFAULT 'office' NOT NULL;--> statement-breakpoint
ALTER TABLE "calendar_blocks" ADD COLUMN "to_support" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "calendar_blocks" ADD COLUMN "support_event_id" text;--> statement-breakpoint
ALTER TABLE "phone_calls" ADD CONSTRAINT "phone_calls_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "phone_calls_user_idx" ON "phone_calls" USING btree ("user_id","started_at");