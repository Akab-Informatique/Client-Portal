ALTER TABLE "user_preferences" ADD COLUMN "launcher_pins" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "user_preferences" ADD COLUMN "look" text;