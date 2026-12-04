CREATE TABLE "uniview_acks" (
	"alert_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uniview_acks_alert_id_user_id_pk" PRIMARY KEY("alert_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "uniview_acks" ADD CONSTRAINT "uniview_acks_alert_id_uniview_tickets_id_fk" FOREIGN KEY ("alert_id") REFERENCES "public"."uniview_tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "uniview_acks" ADD CONSTRAINT "uniview_acks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;