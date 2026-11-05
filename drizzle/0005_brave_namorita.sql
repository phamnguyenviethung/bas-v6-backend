CREATE TABLE "confession_categories" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "confession_category_links" (
	"confession_id" text NOT NULL,
	"category_id" text NOT NULL,
	CONSTRAINT "confession_category_links_confession_id_category_id_pk" PRIMARY KEY("confession_id","category_id")
);
--> statement-breakpoint
CREATE TABLE "confession_classification_tasks" (
	"confession_id" text PRIMARY KEY NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"model" text,
	"probabilities" jsonb,
	"error" text,
	"dispatched_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"completed_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "confession_category_links" ADD CONSTRAINT "confession_category_links_confession_id_confessions_id_fk" FOREIGN KEY ("confession_id") REFERENCES "public"."confessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "confession_category_links" ADD CONSTRAINT "confession_category_links_category_id_confession_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."confession_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "confession_classification_tasks" ADD CONSTRAINT "confession_classification_tasks_confession_id_confessions_id_fk" FOREIGN KEY ("confession_id") REFERENCES "public"."confessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "confession_categories_name_unique" ON "confession_categories" USING btree (lower(btrim("name")));--> statement-breakpoint
CREATE INDEX "confession_category_links_category_idx" ON "confession_category_links" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "confession_classification_tasks_status_idx" ON "confession_classification_tasks" USING btree ("status","updated_at");