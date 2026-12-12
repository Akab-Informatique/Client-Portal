CREATE TABLE "fleet_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vehicle_id" uuid NOT NULL,
	"type" text NOT NULL,
	"key" text DEFAULT '' NOT NULL,
	"severity" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"lat" double precision,
	"lon" double precision,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"acked_by" uuid,
	"acked_at" timestamp with time zone,
	"close_reason" text
);
--> statement-breakpoint
CREATE TABLE "fleet_daily" (
	"vehicle_id" uuid NOT NULL,
	"day" text NOT NULL,
	"odometer_km" real,
	"km" real DEFAULT 0 NOT NULL,
	"max_speed_kmh" integer,
	"soc_min" real,
	"soc_max" real,
	"v12_min" real,
	"v12_max" real,
	"positions" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "fleet_daily_vehicle_id_day_pk" PRIMARY KEY("vehicle_id","day")
);
--> statement-breakpoint
CREATE TABLE "fleet_permits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vehicle_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"lat" double precision,
	"lon" double precision,
	"radius_m" integer,
	"reason" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"canceled_at" timestamp with time zone,
	"canceled_by" uuid
);
--> statement-breakpoint
CREATE TABLE "fleet_positions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"vehicle_id" uuid NOT NULL,
	"tracker_id" uuid NOT NULL,
	"ts" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lat" double precision NOT NULL,
	"lon" double precision NOT NULL,
	"altitude" integer,
	"angle" integer,
	"satellites" integer,
	"speed_kmh" integer,
	"gps_valid" boolean DEFAULT true NOT NULL,
	"ignition" boolean,
	"moving" boolean,
	"ts_fixed" boolean DEFAULT false NOT NULL,
	"io" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fleet_state" (
	"vehicle_id" uuid PRIMARY KEY NOT NULL,
	"ts" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"lat" double precision,
	"lon" double precision,
	"speed_kmh" integer,
	"angle" integer,
	"moving" boolean,
	"ignition" boolean,
	"outside_since" timestamp with time zone,
	"values" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"dtc_known" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fleet_trackers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vehicle_id" uuid NOT NULL,
	"imei" text NOT NULL,
	"model" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"last_seen_at" timestamp with time zone,
	"last_ip" text,
	"firmware" text
);
--> statement-breakpoint
CREATE TABLE "fleet_trips" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vehicle_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"start_lat" double precision,
	"start_lon" double precision,
	"end_lat" double precision,
	"end_lon" double precision,
	"km" real DEFAULT 0 NOT NULL,
	"duration_s" integer DEFAULT 0 NOT NULL,
	"max_speed_kmh" integer DEFAULT 0 NOT NULL,
	"points" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fleet_vehicles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"plate" text DEFAULT '' NOT NULL,
	"make" text DEFAULT '' NOT NULL,
	"model" text DEFAULT '' NOT NULL,
	"year" integer,
	"ev" boolean DEFAULT false NOT NULL,
	"driver_user_id" uuid,
	"home_lat" double precision,
	"home_lon" double precision,
	"home_radius_m" integer DEFAULT 150 NOT NULL,
	"home_address" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fleet_zones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"lat" double precision NOT NULL,
	"lon" double precision NOT NULL,
	"radius_m" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fleet_alerts" ADD CONSTRAINT "fleet_alerts_vehicle_id_fleet_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."fleet_vehicles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fleet_alerts" ADD CONSTRAINT "fleet_alerts_acked_by_users_id_fk" FOREIGN KEY ("acked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fleet_daily" ADD CONSTRAINT "fleet_daily_vehicle_id_fleet_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."fleet_vehicles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fleet_permits" ADD CONSTRAINT "fleet_permits_vehicle_id_fleet_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."fleet_vehicles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fleet_permits" ADD CONSTRAINT "fleet_permits_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fleet_permits" ADD CONSTRAINT "fleet_permits_canceled_by_users_id_fk" FOREIGN KEY ("canceled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fleet_positions" ADD CONSTRAINT "fleet_positions_vehicle_id_fleet_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."fleet_vehicles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fleet_positions" ADD CONSTRAINT "fleet_positions_tracker_id_fleet_trackers_id_fk" FOREIGN KEY ("tracker_id") REFERENCES "public"."fleet_trackers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fleet_state" ADD CONSTRAINT "fleet_state_vehicle_id_fleet_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."fleet_vehicles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fleet_trackers" ADD CONSTRAINT "fleet_trackers_vehicle_id_fleet_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."fleet_vehicles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fleet_trips" ADD CONSTRAINT "fleet_trips_vehicle_id_fleet_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."fleet_vehicles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fleet_vehicles" ADD CONSTRAINT "fleet_vehicles_driver_user_id_users_id_fk" FOREIGN KEY ("driver_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fleet_alerts_open_unique" ON "fleet_alerts" USING btree ("vehicle_id","type","key") WHERE "fleet_alerts"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "fleet_alerts_vehicle_idx" ON "fleet_alerts" USING btree ("vehicle_id","started_at");--> statement-breakpoint
CREATE INDEX "fleet_permits_vehicle_idx" ON "fleet_permits" USING btree ("vehicle_id","starts_at");--> statement-breakpoint
CREATE UNIQUE INDEX "fleet_positions_tracker_ts_unique" ON "fleet_positions" USING btree ("tracker_id","ts");--> statement-breakpoint
CREATE INDEX "fleet_positions_vehicle_ts_idx" ON "fleet_positions" USING btree ("vehicle_id","ts" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "fleet_trackers_imei_unique" ON "fleet_trackers" USING btree ("imei");--> statement-breakpoint
CREATE INDEX "fleet_trackers_vehicle_idx" ON "fleet_trackers" USING btree ("vehicle_id");--> statement-breakpoint
CREATE INDEX "fleet_trips_vehicle_idx" ON "fleet_trips" USING btree ("vehicle_id","started_at");