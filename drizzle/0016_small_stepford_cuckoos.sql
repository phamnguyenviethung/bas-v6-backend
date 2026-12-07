ALTER TABLE "site_theme_schedules" DROP CONSTRAINT "site_theme_schedules_target";--> statement-breakpoint
DROP INDEX "site_theme_schedules_window_idx";--> statement-breakpoint
CREATE INDEX "site_theme_schedules_window_idx" ON "site_theme_schedules" USING btree ("starts_at","ends_at");--> statement-breakpoint
ALTER TABLE "site_theme_schedules" DROP COLUMN "target";