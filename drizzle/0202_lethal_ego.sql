CREATE TABLE "phone_extensions" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"extension" text NOT NULL,
	"secret" text NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "phone_extensions" ADD CONSTRAINT "phone_extensions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phone_extensions" ADD CONSTRAINT "phone_extensions_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;