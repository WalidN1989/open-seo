CREATE TABLE `project_competitor_rules` (
	`project_id` text NOT NULL,
	`domain` text NOT NULL,
	`action` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`project_id`, `domain`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `research_rows` (
	`id` text PRIMARY KEY NOT NULL,
	`source_id` text NOT NULL,
	`position` integer NOT NULL,
	`domain` text,
	`keyword` text,
	`url` text,
	`summary` text NOT NULL,
	`raw` text NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `research_sources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `research_row_number` ON `research_rows` (`source_id`,`position`);--> statement-breakpoint
CREATE TABLE `research_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`fingerprint` text NOT NULL,
	`source` text NOT NULL,
	`scope` text NOT NULL,
	`actor` text NOT NULL,
	`kind` text NOT NULL,
	`original` text,
	`observed` text,
	`covered_through` text,
	`saved` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `research_source_key` ON `research_sources` (`project_id`,`fingerprint`);--> statement-breakpoint
CREATE INDEX `research_source_time` ON `research_sources` (`project_id`,`saved`);