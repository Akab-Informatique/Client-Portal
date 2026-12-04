CREATE TABLE "planned_tickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"show_on" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"company_id" integer NOT NULL,
	"company_name" text DEFAULT '' NOT NULL,
	"contact_id" text,
	"contact_name" text DEFAULT '' NOT NULL,
	"priority" text NOT NULL,
	"queue" text DEFAULT '' NOT NULL,
	"source" text DEFAULT 'phone' NOT NULL,
	"assignee_id" text,
	"assignee_name" text,
	"contract_id" text,
	"term" text DEFAULT 'short' NOT NULL,
	"due_on" text NOT NULL,
	"checklist" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" uuid,
	"ticket_id" bigint,
	"ticket_number" text,
	"released_at" timestamp with time zone,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "planned_tickets" ADD CONSTRAINT "planned_tickets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "planned_tickets_status_idx" ON "planned_tickets" USING btree ("status","show_on");