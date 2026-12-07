CREATE TABLE "stale_ticket_warnings" (
	"ticket_id" integer PRIMARY KEY NOT NULL,
	"warned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"count" integer DEFAULT 1 NOT NULL
);
