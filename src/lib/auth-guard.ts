import { auth } from '@/lib/auth';
import { resolveRequestSession } from './session-resolver';
import type { ResolvedSession } from './session-resolver';
import { loadStaffAccess } from './staff-access';
import { createAccessGuards } from './access-guards';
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
export const getRequestSession = (request: Request) => {
  let session = requestSessions.get(request);
  if (!session) {
    session = resolveRequestSession(request, {
      webSession: (headers) => auth.api.getSession({ headers }),
      jwtSession: async (incoming) => {
        const authHeader = incoming.headers.get('authorization');
        if (authHeader?.startsWith('Bearer ')) {
          const token = authHeader.slice(7).trim();
          if (token.startsWith('bas_oat_')) {
            const { resolveOAuthAccessToken } = await import('@/modules/mcp-oauth/mcp-oauth.service');
            return resolveOAuthAccessToken(token);
          }
        }
        const jwt = await getSessionFromBearer(incoming);
        return jwt?.sub ? { sub: jwt.sub } : null;
      },
      staffAccess: loadStaffAccess
    });
    requestSessions.set(request, session);
  }
  return session;
};

export const { authenticated, permitted, superAdmin, authorized } = createAccessGuards(getRequestSession);
