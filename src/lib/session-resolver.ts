import { hasRole, type PermissionCode } from './access-control';
export type ResolvedSession = {
  sub: string;
  roles: string[];
  permissions: PermissionCode[];
  isSuperAdmin: boolean;
  onboardingCompleted: boolean;
};

type Dependencies = {
  webSession: (headers: Headers) => Promise<{ user: { id: string } } | null>;
  jwtSession: (request: Request) => Promise<{ sub: string } | null>;
  staffAccess: (userId: string) => Promise<ResolvedSession | null>;
};

/** Cookie sessions are authoritative for the dashboard; JWTs remain available to API consumers. */
export async function resolveRequestSession(
  request: Request,
  dependencies: Dependencies
): Promise<ResolvedSession | null> {
  const web = await dependencies.webSession(request.headers);
  const identity = web ? { sub: web.user.id } : await dependencies.jwtSession(request);
  return identity ? dependencies.staffAccess(identity.sub) : null;
}

export function sessionHasRole(
  session: { roles?: readonly string[]; isSuperAdmin?: boolean },
  roles: readonly string[]
): boolean {
  return hasRole(session, roles);
}
