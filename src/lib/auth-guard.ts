import { Role } from '@/lib/auth';
import { Elysia, status } from 'elysia';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';

export type AuthSession = JWTPayload & {
  role?: Role | string;
};

const BASE_URL = process.env.BETTER_AUTH_URL || 'http://localhost:3344';
const JWKS = createRemoteJWKSet(new URL(`${BASE_URL}/api/auth/jwks`));

export const getSessionFromBearer = async (request: Request): Promise<AuthSession | null> => {
  const authHeader = request.headers.get('authorization');
  if (!authHeader?.startsWith('Bearer ')) return null;

  const token = authHeader.slice(7);

  try {
    const { payload } = await jwtVerify(token, JWKS, {
      issuer: BASE_URL,
      audience: BASE_URL
    });

    return payload as AuthSession;
  } catch {
    return null;
  }
};

const resolveSession = async (request: Request) => {
  const session = await getSessionFromBearer(request);
  if (!session) throw new Error('Authenticated guard resolved without a valid session');
  return session;
};

export const authenticated = () =>
  new Elysia({ name: 'auth.guard.authenticated' })
    .guard({
      beforeHandle: async ({ request }) => {
        const session = await getSessionFromBearer(request);
        if (!session) return status(401, { message: 'Unauthorized' });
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
      if (!session.role || !roles.includes(session.role as Role)) {
        return status(403, { message: 'Forbidden' });
      }
    })
    // Propagate the role check to the routes of the consuming instance too.
    .as('scoped');
