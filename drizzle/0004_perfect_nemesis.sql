ALTER TABLE "staff_profiles" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD COLUMN "onboarding_completed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD COLUMN "onboarding_completed_at" timestamp;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD COLUMN "dob_undisclosed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD COLUMN "sex_undisclosed" boolean DEFAULT false NOT NULL;