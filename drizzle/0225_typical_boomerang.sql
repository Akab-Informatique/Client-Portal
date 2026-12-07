CREATE TABLE "itdr_action_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant" text NOT NULL,
	"alert_id" uuid,
	"user_id" text,
	"upn" text,
	"action" text NOT NULL,
	"mode" text NOT NULL,
	"ok" boolean NOT NULL,
	"error" text,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"actor_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "itdr_alert_acks" (
	"alert_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "itdr_alert_acks_alert_id_user_id_pk" PRIMARY KEY("alert_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "itdr_tenant_settings" (
	"tenant" text PRIMARY KEY NOT NULL,
	"alerting" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"playbooks" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"purge_enabled" boolean DEFAULT false NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hr_profiles" ADD COLUMN "alert_popup" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "itdr_alerts" ADD COLUMN "ticket_id" integer;--> statement-breakpoint
ALTER TABLE "itdr_alerts" ADD COLUMN "ticket_number" text;--> statement-breakpoint
ALTER TABLE "itdr_alerts" ADD COLUMN "assigned_to" uuid;--> statement-breakpoint
ALTER TABLE "itdr_alerts" ADD COLUMN "assigned_by" uuid;--> statement-breakpoint
ALTER TABLE "itdr_alerts" ADD COLUMN "assigned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "itdr_alerts" ADD COLUMN "taken_by" uuid;--> statement-breakpoint
ALTER TABLE "itdr_alerts" ADD COLUMN "taken_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "itdr_action_log" ADD CONSTRAINT "itdr_action_log_alert_id_itdr_alerts_id_fk" FOREIGN KEY ("alert_id") REFERENCES "public"."itdr_alerts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "itdr_action_log" ADD CONSTRAINT "itdr_action_log_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "itdr_alert_acks" ADD CONSTRAINT "itdr_alert_acks_alert_id_itdr_alerts_id_fk" FOREIGN KEY ("alert_id") REFERENCES "public"."itdr_alerts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "itdr_alert_acks" ADD CONSTRAINT "itdr_alert_acks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "itdr_tenant_settings" ADD CONSTRAINT "itdr_tenant_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "itdr_action_log_idx" ON "itdr_action_log" USING btree ("tenant","at");--> statement-breakpoint
ALTER TABLE "itdr_alerts" ADD CONSTRAINT "itdr_alerts_assigned_to_users_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "itdr_alerts" ADD CONSTRAINT "itdr_alerts_assigned_by_users_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "itdr_alerts" ADD CONSTRAINT "itdr_alerts_taken_by_users_id_fk" FOREIGN KEY ("taken_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;