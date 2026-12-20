CREATE TABLE "project_competitor_rules" (
	"project_id" text NOT NULL,
	"domain" text NOT NULL,
	"action" text NOT NULL,
	"updated_at" text NOT NULL,
	CONSTRAINT "project_competitor_rules_project_id_domain_pk" PRIMARY KEY("project_id","domain")
);
--> statement-breakpoint
CREATE TABLE "research_rows" (
	"id" text PRIMARY KEY NOT NULL,
	"source_id" text NOT NULL,
	"position" integer NOT NULL,
	"domain" text,
	"keyword" text,
	"url" text,
	"summary" text NOT NULL,
	"raw" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "research_sources" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"fingerprint" text NOT NULL,
	"source" text NOT NULL,
	"scope" text NOT NULL,
	"actor" text NOT NULL,
	"kind" text NOT NULL,
	"original" text,
	"observed" text,
	"covered_through" text,
	"saved" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "project_competitor_rules" ADD CONSTRAINT "project_competitor_rules_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_rows" ADD CONSTRAINT "research_rows_source_id_research_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."research_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_sources" ADD CONSTRAINT "research_sources_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "research_row_number" ON "research_rows" USING btree ("source_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "research_source_key" ON "research_sources" USING btree ("project_id","fingerprint");--> statement-breakpoint
CREATE INDEX "research_source_time" ON "research_sources" USING btree ("project_id","saved");