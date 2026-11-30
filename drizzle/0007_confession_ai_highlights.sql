CREATE TABLE "confession_ai_highlights" (
	"confession_id" text PRIMARY KEY NOT NULL,
	"summary" text NOT NULL,
	"highlights" jsonb NOT NULL,
	"model" text NOT NULL,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "confession_ai_highlights" ADD CONSTRAINT "confession_ai_highlights_confession_id_confessions_id_fk" FOREIGN KEY ("confession_id") REFERENCES "public"."confessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "confession_ai_highlights" ADD CONSTRAINT "confession_ai_highlights_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;