CREATE TABLE "client_grant_overrides" (
	"user_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"permission" text NOT NULL,
	"effect" text NOT NULL,
	CONSTRAINT "client_grant_overrides_user_id_client_id_permission_pk" PRIMARY KEY("user_id","client_id","permission")
);
--> statement-breakpoint
ALTER TABLE "client_grant_overrides" ADD CONSTRAINT "client_grant_overrides_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_grant_overrides" ADD CONSTRAINT "client_grant_overrides_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;