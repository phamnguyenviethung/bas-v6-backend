export type ResolvedSession = { sub: string; roles: string[]; onboardingCompleted: boolean };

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

export function sessionHasRole(session: { roles?: readonly string[] }, roles: readonly string[]): boolean {
  return Boolean(session.roles?.some((role) => roles.includes(role)));
}
