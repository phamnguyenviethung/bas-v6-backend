CREATE TABLE "site_theme_schedules" (
	"id" text PRIMARY KEY NOT NULL,
	"target" text NOT NULL,
	"theme_id" text NOT NULL,
	"decor_enabled" boolean NOT NULL,
	"effects_enabled" boolean NOT NULL,
	"label" text,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_theme_schedules_target" CHECK ("site_theme_schedules"."target" in ('confessions', 'dashboard')),
	CONSTRAINT "site_theme_schedules_theme" CHECK ("site_theme_schedules"."theme_id" in ('default', 'xmas')),
	CONSTRAINT "site_theme_schedules_effects" CHECK (not "site_theme_schedules"."effects_enabled" or ("site_theme_schedules"."decor_enabled" and "site_theme_schedules"."theme_id" = 'xmas')),
	CONSTRAINT "site_theme_schedules_range" CHECK ("site_theme_schedules"."ends_at" > "site_theme_schedules"."starts_at")
);
--> statement-breakpoint
ALTER TABLE "site_theme_schedules" ADD CONSTRAINT "site_theme_schedules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_theme_schedules" ADD CONSTRAINT "site_theme_schedules_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "site_theme_schedules_window_idx" ON "site_theme_schedules" USING btree ("target","starts_at","ends_at");