ALTER TABLE "services" ADD COLUMN "variable_amount" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
UPDATE "services" SET "variable_amount" = true WHERE lower(translate("name", 'àâäéèêëîïôöùûüç', 'aaaeeeeiioouuuc')) ~ '(consommation|utilisation|usage)[[:space:]]+azure';
