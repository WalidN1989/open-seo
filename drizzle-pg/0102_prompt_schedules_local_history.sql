CREATE TABLE "ai_schedules" (
	"prompt_id" text PRIMARY KEY NOT NULL,
	"requested_by" text NOT NULL,
	"cadence" text NOT NULL,
	"next_at" text NOT NULL,
	"last_status" text,
	"chatgpt" boolean NOT NULL,
	"gemini" boolean NOT NULL,
	"claude" boolean NOT NULL,
	"perplexity" boolean NOT NULL
);
--> statement-breakpoint
CREATE TABLE "local_points" (
	"scan_id" text NOT NULL,
	"position" integer NOT NULL,
	"latitude_e7" integer NOT NULL,
	"longitude_e7" integer NOT NULL,
	"rank" integer,
	"results_count" integer,
	"top_title" text,
	"failed" boolean NOT NULL
);
--> statement-breakpoint
CREATE TABLE "local_scans" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"keyword" text NOT NULL,
	"name" text NOT NULL,
	"matched_title" text,
	"grid_size" integer NOT NULL,
	"spacing_metres" integer NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_schedules" ADD CONSTRAINT "ai_schedules_prompt_id_ai_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."ai_prompts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "local_points" ADD CONSTRAINT "local_points_scan_id_local_scans_id_fk" FOREIGN KEY ("scan_id") REFERENCES "public"."local_scans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "local_scans" ADD CONSTRAINT "local_scans_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_schedule_due_idx" ON "ai_schedules" USING btree ("next_at");--> statement-breakpoint
CREATE UNIQUE INDEX "local_points_position_idx" ON "local_points" USING btree ("scan_id","position");--> statement-breakpoint
CREATE INDEX "local_scans_project_idx" ON "local_scans" USING btree ("project_id","created_at");