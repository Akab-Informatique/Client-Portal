CREATE TABLE "store_product_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"mime" text NOT NULL,
	"data" text NOT NULL,
	"width" integer DEFAULT 0 NOT NULL,
	"height" integer DEFAULT 0 NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS "store_product_number_seq" START WITH 1001;--> statement-breakpoint
ALTER TABLE "store_products" ADD COLUMN "number" integer;--> statement-breakpoint
UPDATE "store_products" p SET "number" = n.num FROM (SELECT "id", 1000 + row_number() OVER (ORDER BY "created_at", "id") AS num FROM "store_products") n WHERE p."id" = n."id";--> statement-breakpoint
SELECT setval('store_product_number_seq', COALESCE((SELECT max("number") FROM "store_products"), 1000) + 1, false);--> statement-breakpoint
ALTER TABLE "store_products" ALTER COLUMN "number" SET DEFAULT nextval('store_product_number_seq');--> statement-breakpoint
ALTER TABLE "store_products" ALTER COLUMN "number" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "store_product_photos" ADD CONSTRAINT "store_product_photos_product_id_store_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."store_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_product_photos" ADD CONSTRAINT "store_product_photos_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "store_product_photos_product_idx" ON "store_product_photos" USING btree ("product_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "store_products_number_unique" ON "store_products" USING btree ("number");