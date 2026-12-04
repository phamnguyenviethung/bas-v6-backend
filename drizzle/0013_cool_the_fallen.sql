ALTER TABLE "site_appearance" DROP CONSTRAINT "site_appearance_singleton";--> statement-breakpoint
ALTER TABLE "site_appearance" ADD CONSTRAINT "site_appearance_target" CHECK ("site_appearance"."id" in ('confessions', 'dashboard'));--> statement-breakpoint
INSERT INTO "site_appearance" ("id") VALUES ('dashboard') ON CONFLICT ("id") DO NOTHING;
