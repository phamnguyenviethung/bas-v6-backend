ALTER TABLE "site_appearance" DROP CONSTRAINT "site_appearance_theme";--> statement-breakpoint
ALTER TABLE "site_appearance" DROP CONSTRAINT "site_appearance_effects";--> statement-breakpoint
ALTER TABLE "site_theme_schedules" DROP CONSTRAINT "site_theme_schedules_theme";--> statement-breakpoint
ALTER TABLE "site_theme_schedules" DROP CONSTRAINT "site_theme_schedules_effects";--> statement-breakpoint
ALTER TABLE "site_appearance" ADD CONSTRAINT "site_appearance_theme" CHECK ("site_appearance"."theme_id" in ('default', 'xmas', 'new-year', 'tet'));--> statement-breakpoint
ALTER TABLE "site_appearance" ADD CONSTRAINT "site_appearance_effects" CHECK (not "site_appearance"."effects_enabled" or ("site_appearance"."decor_enabled" and "site_appearance"."theme_id" in ('xmas', 'new-year', 'tet')));--> statement-breakpoint
ALTER TABLE "site_theme_schedules" ADD CONSTRAINT "site_theme_schedules_theme" CHECK ("site_theme_schedules"."theme_id" in ('default', 'xmas', 'new-year', 'tet'));--> statement-breakpoint
ALTER TABLE "site_theme_schedules" ADD CONSTRAINT "site_theme_schedules_effects" CHECK (not "site_theme_schedules"."effects_enabled" or ("site_theme_schedules"."decor_enabled" and "site_theme_schedules"."theme_id" in ('xmas', 'new-year', 'tet')));