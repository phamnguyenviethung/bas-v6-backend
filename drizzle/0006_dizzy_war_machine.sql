CREATE TABLE "site_appearance" (
	"id" text PRIMARY KEY DEFAULT 'confessions' NOT NULL,
	"theme_id" text DEFAULT 'default' NOT NULL,
	"decor_enabled" boolean DEFAULT true NOT NULL,
	"effects_enabled" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text,
	CONSTRAINT "site_appearance_singleton" CHECK ("site_appearance"."id" = 'confessions'),
	CONSTRAINT "site_appearance_theme" CHECK ("site_appearance"."theme_id" in ('default', 'xmas')),
	CONSTRAINT "site_appearance_effects" CHECK (not "site_appearance"."effects_enabled" or ("site_appearance"."decor_enabled" and "site_appearance"."theme_id" = 'xmas'))
);
--> statement-breakpoint
ALTER TABLE "site_appearance" ADD CONSTRAINT "site_appearance_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
INSERT INTO site_appearance (id) VALUES ('confessions') ON CONFLICT (id) DO NOTHING;
