CREATE TABLE "process_edges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"target_id" uuid NOT NULL,
	"label" text,
	"kind" text DEFAULT 'flow' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "process_ideas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"node_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"priority" text DEFAULT 'medium' NOT NULL,
	"owner_user_id" uuid,
	"status" text DEFAULT 'idea' NOT NULL,
	"task_id" uuid,
	"gain" text,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "process_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"node_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"ref" text NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "process_nodes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"parent_id" uuid,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"owner_role" text DEFAULT '' NOT NULL,
	"owner_user_id" uuid,
	"tools" text DEFAULT '' NOT NULL,
	"trigger" text DEFAULT '' NOT NULL,
	"output" text DEFAULT '' NOT NULL,
	"frequency" text DEFAULT '' NOT NULL,
	"automation" text,
	"x" real DEFAULT 0 NOT NULL,
	"y" real DEFAULT 0 NOT NULL,
	"width" real,
	"height" real,
	"color" text,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid
);
--> statement-breakpoint
ALTER TABLE "process_edges" ADD CONSTRAINT "process_edges_source_id_process_nodes_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."process_nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_edges" ADD CONSTRAINT "process_edges_target_id_process_nodes_id_fk" FOREIGN KEY ("target_id") REFERENCES "public"."process_nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_ideas" ADD CONSTRAINT "process_ideas_node_id_process_nodes_id_fk" FOREIGN KEY ("node_id") REFERENCES "public"."process_nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_ideas" ADD CONSTRAINT "process_ideas_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_ideas" ADD CONSTRAINT "process_ideas_task_id_pipeline_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."pipeline_tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_links" ADD CONSTRAINT "process_links_node_id_process_nodes_id_fk" FOREIGN KEY ("node_id") REFERENCES "public"."process_nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_nodes" ADD CONSTRAINT "process_nodes_parent_id_process_nodes_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."process_nodes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_nodes" ADD CONSTRAINT "process_nodes_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_nodes" ADD CONSTRAINT "process_nodes_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "process_edges_unique" ON "process_edges" USING btree ("source_id","target_id","kind");--> statement-breakpoint
CREATE INDEX "process_edges_target_idx" ON "process_edges" USING btree ("target_id");--> statement-breakpoint
CREATE INDEX "process_ideas_node_idx" ON "process_ideas" USING btree ("node_id");--> statement-breakpoint
CREATE INDEX "process_links_node_idx" ON "process_links" USING btree ("node_id");--> statement-breakpoint
CREATE INDEX "process_nodes_parent_idx" ON "process_nodes" USING btree ("parent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "process_nodes_one_root" ON "process_nodes" USING btree ("kind") WHERE "process_nodes"."kind" = 'root';