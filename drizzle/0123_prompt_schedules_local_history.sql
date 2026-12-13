CREATE TABLE `ai_schedules` (
	`prompt_id` text PRIMARY KEY NOT NULL,
	`requested_by` text NOT NULL,
	`cadence` text NOT NULL,
	`next_at` text NOT NULL,
	`last_status` text,
	`chatgpt` integer NOT NULL,
	`gemini` integer NOT NULL,
	`claude` integer NOT NULL,
	`perplexity` integer NOT NULL,
	FOREIGN KEY (`prompt_id`) REFERENCES `ai_prompts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `ai_schedule_due_idx` ON `ai_schedules` (`next_at`);--> statement-breakpoint
CREATE TABLE `local_points` (
	`scan_id` text NOT NULL,
	`position` integer NOT NULL,
	`latitude_e7` integer NOT NULL,
	`longitude_e7` integer NOT NULL,
	`rank` integer,
	`results_count` integer,
	`top_title` text,
	`failed` integer NOT NULL,
	FOREIGN KEY (`scan_id`) REFERENCES `local_scans`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `local_points_position_idx` ON `local_points` (`scan_id`,`position`);--> statement-breakpoint
CREATE TABLE `local_scans` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`keyword` text NOT NULL,
	`name` text NOT NULL,
	`matched_title` text,
	`grid_size` integer NOT NULL,
	`spacing_metres` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `local_scans_project_idx` ON `local_scans` (`project_id`,`created_at`);