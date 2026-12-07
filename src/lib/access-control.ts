/** Static catalogue. Role grants live in the database; role names confer no privileges. */
export const PERMISSIONS = [
  {
    code: 'confessions:read',
    name: 'Xem CFS',
    description: 'Xem confession, lịch sử và thống kê; không thay đổi dữ liệu.',
    includes: []
  },
  {
    code: 'confessions:manage',
    name: 'Quản lý CFS',
    description: 'Xem, duyệt, đổi trạng thái, gán danh mục và chạy AI cho confession.',
    includes: ['confessions:read']
  },
  { code: 'content:manage', name: 'Quản lý nội dung', description: 'Xem và quản lý FAQs.', includes: [] },
  {
    code: 'feedback:read',
    name: 'Xem góp ý',
    description: 'Xem đánh giá sao và góp ý từ người gửi confession.',
    includes: []
  }
] as const;
export type PermissionCode = (typeof PERMISSIONS)[number]['code'];
export const PERMISSION_CODES = PERMISSIONS.map(({ code }) => code);
export type Access = { isSuperAdmin?: boolean; roles?: readonly string[]; permissions?: readonly string[] };
export function isPermission(value: string): value is PermissionCode {
  return PERMISSION_CODES.includes(value as PermissionCode);
}
export function effectivePermissions(grants: readonly string[], isSuperAdmin = false): PermissionCode[] {
  const values = new Set(grants.filter(isPermission));
  if (values.has('confessions:manage')) values.add('confessions:read');
  return PERMISSION_CODES.filter((code) => isSuperAdmin || values.has(code));
}
export function hasPermission(access: Access, permission: PermissionCode): boolean {
  return access.isSuperAdmin === true || effectivePermissions(access.permissions ?? []).includes(permission);
}
export function hasRole(access: Access, roles: readonly string[]): boolean {
  return access.isSuperAdmin === true || Boolean(access.roles?.some((role) => roles.includes(role)));
}
