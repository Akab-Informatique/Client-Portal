CREATE TABLE "client_email_templates" (
	"client_id" uuid NOT NULL,
	"key" text NOT NULL,
	"locale" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"action" text DEFAULT '' NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "client_email_templates_client_id_key_locale_pk" PRIMARY KEY("client_id","key","locale")
);
--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "email_templates" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "ticket_reply" text;--> statement-breakpoint
ALTER TABLE "client_email_templates" ADD CONSTRAINT "client_email_templates_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_email_templates" ADD CONSTRAINT "client_email_templates_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;