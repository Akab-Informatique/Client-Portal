CREATE TABLE "cash_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"label" text NOT NULL,
	"kind" text DEFAULT 'bank' NOT NULL,
	"last4" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cash_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"date" text NOT NULL,
	"description" text NOT NULL,
	"amount_cents" bigint NOT NULL,
	"category" text DEFAULT 'other' NOT NULL,
	"flag" text,
	"personal" boolean DEFAULT false NOT NULL,
	"counterparty" text,
	"source_hash" text NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"imported_by" uuid,
	"imported_via" text
);
--> statement-breakpoint
ALTER TABLE "cash_lines" ADD CONSTRAINT "cash_lines_account_id_cash_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."cash_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_lines" ADD CONSTRAINT "cash_lines_imported_by_users_id_fk" FOREIGN KEY ("imported_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cash_accounts_label_idx" ON "cash_accounts" USING btree ("label");--> statement-breakpoint
CREATE UNIQUE INDEX "cash_lines_hash_idx" ON "cash_lines" USING btree ("source_hash");--> statement-breakpoint
CREATE INDEX "cash_lines_date_idx" ON "cash_lines" USING btree ("date");--> statement-breakpoint
CREATE INDEX "cash_lines_account_idx" ON "cash_lines" USING btree ("account_id");