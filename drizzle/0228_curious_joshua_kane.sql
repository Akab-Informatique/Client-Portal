CREATE TABLE "hexapulse_agents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid,
	"hostname" text DEFAULT '' NOT NULL,
	"os" text DEFAULT '' NOT NULL,
	"os_version" text DEFAULT '' NOT NULL,
	"arch" text DEFAULT '' NOT NULL,
	"agent_version" text DEFAULT '' NOT NULL,
	"ip" text DEFAULT '' NOT NULL,
	"last_user" text DEFAULT '' NOT NULL,
	"platform" text DEFAULT '' NOT NULL,
	"kind" text DEFAULT '' NOT NULL,
	"cpu" text DEFAULT '' NOT NULL,
	"ram_mb" integer DEFAULT 0 NOT NULL,
	"disk_total_gb" integer DEFAULT 0 NOT NULL,
	"disk_free_gb" integer DEFAULT 0 NOT NULL,
	"reboot_required" boolean DEFAULT false NOT NULL,
	"last_seen" timestamp with time zone,
	"rmm_device_uid" text,
	"token_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hexapulse_agents" ADD CONSTRAINT "hexapulse_agents_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "hexapulse_agents_token_idx" ON "hexapulse_agents" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "hexapulse_agents_client_idx" ON "hexapulse_agents" USING btree ("client_id");