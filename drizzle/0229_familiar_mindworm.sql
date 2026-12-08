CREATE TABLE "hexapulse_deploy_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"key_hash" text NOT NULL,
	"prefix" text NOT NULL,
	"max_uses" integer,
	"uses" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hexapulse_deploy_keys" ADD CONSTRAINT "hexapulse_deploy_keys_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hexapulse_deploy_keys" ADD CONSTRAINT "hexapulse_deploy_keys_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "hexapulse_deploy_keys_hash_idx" ON "hexapulse_deploy_keys" USING btree ("key_hash");--> statement-breakpoint
CREATE INDEX "hexapulse_deploy_keys_client_idx" ON "hexapulse_deploy_keys" USING btree ("client_id");