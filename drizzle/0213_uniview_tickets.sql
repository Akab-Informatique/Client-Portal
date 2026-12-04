CREATE TABLE "uniview_tickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"line_id" text NOT NULL,
	"client_id" uuid,
	"ticket_id" integer,
	"state" text DEFAULT 'pending' NOT NULL,
	"strikes" integer DEFAULT 1 NOT NULL,
	"healthy_strikes" integer DEFAULT 0 NOT NULL,
	"signature" text DEFAULT '' NOT NULL,
	"included_support" boolean,
	"opened_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "uniview_tickets" ADD CONSTRAINT "uniview_tickets_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "uniview_tickets_line_idx" ON "uniview_tickets" USING btree ("line_id","state");
--> statement-breakpoint
INSERT INTO "ticket_sources" ("key", "name", "position") VALUES ('monitoring', 'Surveillance', 5) ON CONFLICT DO NOTHING;
