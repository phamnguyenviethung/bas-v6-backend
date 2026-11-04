import { auth, Role } from '@/lib/auth';
import { resolveRequestSession, sessionHasRole } from './session-resolver';
import type { ResolvedSession } from './session-resolver';
import { loadStaffAccess } from './staff-access';
import { Elysia, status } from 'elysia';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';

export type AuthSession = ResolvedSession;

const BASE_URL = process.env.BETTER_AUTH_URL || 'http://localhost:3344';
const JWKS = createRemoteJWKSet(new URL(`${BASE_URL}/api/auth/jwks`));

export const getSessionFromBearer = async (request: Request): Promise<JWTPayload | null> => {
  const authHeader = request.headers.get('authorization');
  if (!authHeader?.startsWith('Bearer ')) return null;

  const token = authHeader.slice(7);

  try {
    const { payload } = await jwtVerify(token, JWKS, {
      issuer: BASE_URL,
      audience: BASE_URL
    });

    return payload;
  } catch {
    return null;
  }
};

const requestSessions = new WeakMap<Request, Promise<AuthSession | null>>();
const getRequestSession = (request: Request) => {
  let session = requestSessions.get(request);
  if (!session) {
    session = resolveRequestSession(request, {
      webSession: (headers) => auth.api.getSession({ headers }),
      jwtSession: async (incoming) => {
        const jwt = await getSessionFromBearer(incoming);
        return jwt?.sub ? { sub: jwt.sub } : null;
      },
      staffAccess: loadStaffAccess
    });
    requestSessions.set(request, session);
  }
  return session;
};

const resolveSession = async (request: Request) => {
  const session = await getRequestSession(request);
  if (!session) throw new Error('Authenticated guard resolved without a valid session');
  return session;
};

export const authenticated = ({ allowIncompleteOnboarding = false }: { allowIncompleteOnboarding?: boolean } = {}) =>
  new Elysia({ name: `auth.guard.authenticated.${allowIncompleteOnboarding ? 'onboarding' : 'complete'}` })
    .guard({
      beforeHandle: async ({ request }) => {
        const session = await getRequestSession(request);
        if (!session) return status(401, { message: 'Unauthorized' });
        if (!allowIncompleteOnboarding && !session.onboardingCompleted)
          return status(403, { code: 'ONBOARDING_REQUIRED', message: 'Complete onboarding to access this workspace' });
      }
    })
    .resolve(async ({ request }) => ({
      session: await resolveSession(request)
    }))
    // `scoped` so the guard + resolved session propagate to the routes of the
    // instance that `.use()`s this, not just routes defined inside here.
    .as('scoped');

export const authorized = (...roles: Role[]) =>
  new Elysia({ name: `auth.guard.authorized.${roles.join('.')}` })
    .use(authenticated())
    .onBeforeHandle(({ session }) => {
      if (!sessionHasRole(session, roles)) {
        return status(403, { message: 'Forbidden' });
      }
    })
    // Propagate the role check to the routes of the consuming instance too.
    .as('scoped');
