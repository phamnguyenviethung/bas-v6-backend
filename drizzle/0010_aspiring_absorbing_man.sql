CREATE TABLE "confession_reactions" (
	"confession_id" text NOT NULL,
	"user_id" text NOT NULL,
	"reaction" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "confession_reactions_confession_id_user_id_pk" PRIMARY KEY("confession_id","user_id"),
	CONSTRAINT "confession_reactions_reaction_valid" CHECK ("confession_reactions"."reaction" in ('like', 'love', 'haha', 'wow', 'sad', 'angry'))
);
--> statement-breakpoint
ALTER TABLE "confession_reactions" ADD CONSTRAINT "confession_reactions_confession_id_confessions_id_fk" FOREIGN KEY ("confession_id") REFERENCES "public"."confessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "confession_reactions" ADD CONSTRAINT "confession_reactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "confession_reactions_confession_reaction_idx" ON "confession_reactions" USING btree ("confession_id","reaction");