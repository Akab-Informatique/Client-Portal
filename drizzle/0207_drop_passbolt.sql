DROP TABLE "passbolt_keys" CASCADE;
--> statement-breakpoint
DELETE FROM "integrations" WHERE "provider" = 'passbolt';
