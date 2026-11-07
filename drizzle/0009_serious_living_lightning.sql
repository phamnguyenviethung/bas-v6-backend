CREATE TABLE "role_permissions" (
	"role_id" text NOT NULL,
	"permission_code" text NOT NULL,
	CONSTRAINT "role_permissions_role_id_permission_code_pk" PRIMARY KEY("role_id","permission_code")
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "is_super_admin" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
-- One-time promotion uses authoritative assignments, never legacy users.role.
UPDATE users SET is_super_admin = true WHERE id IN (
 SELECT sr.user_id FROM staff_roles sr JOIN roles r ON r.id = sr.role_id WHERE r.code = 'admin'
);
--> statement-breakpoint
INSERT INTO role_permissions (role_id, permission_code)
 SELECT id, 'confessions:read' FROM roles WHERE code IN ('admin', 'staff')
 ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO role_permissions (role_id, permission_code)
 SELECT r.id, p.code FROM roles r CROSS JOIN (VALUES ('confessions:manage'), ('content:manage')) AS p(code)
 WHERE r.code = 'admin' ON CONFLICT DO NOTHING;
