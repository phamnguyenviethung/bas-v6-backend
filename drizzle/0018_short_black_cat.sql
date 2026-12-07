CREATE TABLE "feedback" (
	"id" text PRIMARY KEY NOT NULL,
	"rating" integer NOT NULL,
	"message" text,
	"visitor_id" text,
	"ip_hash" text,
	"user_agent" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "feedback_rating_range" CHECK ("feedback"."rating" >= 1 and "feedback"."rating" <= 5)
);
--> statement-breakpoint
CREATE INDEX "feedback_created_at_idx" ON "feedback" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX "feedback_rating_idx" ON "feedback" USING btree ("rating");--> statement-breakpoint
CREATE INDEX "feedback_visitor_idx" ON "feedback" USING btree ("visitor_id");--> statement-breakpoint
CREATE INDEX "feedback_ip_hash_idx" ON "feedback" USING btree ("ip_hash");