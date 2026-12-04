ALTER TABLE "cashflow_detections" ADD COLUMN "notified_at" timestamp with time zone;--> statement-breakpoint
UPDATE "cashflow_detections" SET "notified_at" = now() WHERE "notified_at" IS NULL;
