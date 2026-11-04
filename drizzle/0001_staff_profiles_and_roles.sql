CREATE TABLE "roles" (
	"id" text PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "roles_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "staff_profiles" (
	"user_id" text PRIMARY KEY NOT NULL,
	"generation" integer,
	"dob" date,
	"sex" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"working_status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "staff_generation_positive" CHECK ("staff_profiles"."generation" > 0),
	CONSTRAINT "staff_sex_valid" CHECK ("staff_profiles"."sex" in ('male', 'female', 'other')),
	CONSTRAINT "staff_working_status_valid" CHECK ("staff_profiles"."working_status" in ('active', 'inactive'))
);
--> statement-breakpoint
CREATE TABLE "staff_roles" (
	"user_id" text NOT NULL,
	"role_id" text NOT NULL,
	CONSTRAINT "staff_roles_user_id_role_id_pk" PRIMARY KEY("user_id","role_id")
);
--> statement-breakpoint
ALTER TABLE "jwkss" ADD COLUMN "alg" text;--> statement-breakpoint
ALTER TABLE "jwkss" ADD COLUMN "crv" text;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD CONSTRAINT "staff_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_roles" ADD CONSTRAINT "staff_roles_user_id_staff_profiles_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."staff_profiles"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_roles" ADD CONSTRAINT "staff_roles_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "staff_profiles_generation_idx" ON "staff_profiles" USING btree ("generation");--> statement-breakpoint
CREATE INDEX "staff_roles_role_id_idx" ON "staff_roles" USING btree ("role_id");
--> statement-breakpoint
INSERT INTO roles (id, code, name, description) VALUES
 ('role-admin', 'admin', 'Quản trị viên', 'Quản lý nhân sự, vai trò và duyệt confession'),
 ('role-staff', 'staff', 'Nhân viên', 'Duyệt confession') ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO staff_profiles (user_id, is_active, created_at, updated_at)
SELECT id, NOT (COALESCE(banned, false) AND (ban_expires IS NULL OR ban_expires > now())), created_at, updated_at FROM users;
--> statement-breakpoint
INSERT INTO roles (id, code, name)
SELECT 'legacy-' || md5(code), code, code FROM (
 SELECT DISTINCT trim(value) AS code FROM users CROSS JOIN LATERAL unnest(string_to_array(role, ',')) AS value
) legacy WHERE code <> '' ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO staff_roles (user_id, role_id)
SELECT DISTINCT u.id, r.id FROM users u
CROSS JOIN LATERAL unnest(string_to_array(u.role, ',')) AS value
JOIN roles r ON r.code = trim(value) ON CONFLICT DO NOTHING;
--> statement-breakpoint
DELETE FROM sessions;
