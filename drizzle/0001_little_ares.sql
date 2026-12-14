CREATE TABLE "system_updates" (
	"id" text PRIMARY KEY NOT NULL,
	"previous_version" text NOT NULL,
	"target_version" text NOT NULL,
	"release_id" text NOT NULL,
	"channel" text DEFAULT 'stable' NOT NULL,
	"status" text NOT NULL,
	"initiated_by_id" text NOT NULL,
	"initiated_by_label" text NOT NULL,
	"checksum_verified" boolean DEFAULT false NOT NULL,
	"backup_id" text,
	"backup_path" text,
	"migration_result" text DEFAULT 'pending' NOT NULL,
	"health_check_result" text DEFAULT 'pending' NOT NULL,
	"error_details" text,
	"logs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "system_updates_started_idx" ON "system_updates" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "system_updates_status_idx" ON "system_updates" USING btree ("status");