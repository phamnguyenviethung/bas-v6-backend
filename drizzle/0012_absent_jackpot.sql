ALTER TABLE "staff_profiles" ADD COLUMN "mcp_api_key" text;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD CONSTRAINT "staff_profiles_mcp_api_key_unique" UNIQUE("mcp_api_key");