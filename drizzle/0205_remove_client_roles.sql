-- Client roles are removed for every client (to be recreated by hand); people who held one keep their account with no role
DELETE FROM "client_user_grants" WHERE "role_id" IN (SELECT "id" FROM "roles" WHERE "audience" = 'client');
--> statement-breakpoint
DELETE FROM "roles" WHERE "audience" = 'client';
