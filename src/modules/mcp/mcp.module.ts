import { Elysia, status } from 'elysia';
import { getRequestSession } from '@/lib/auth-guard';
import type { ResolvedSession } from '@/lib/session-resolver';
import { getProtectedResourceMetadataUrl, MCP_OAUTH_SCOPE } from '../mcp-oauth/mcp-oauth.config';
import { handleMcpRequest } from './mcp.server';

function unauthorizedMcpResponse(request: Request) {
  const hasBearer = request.headers.get('authorization')?.toLowerCase().startsWith('bearer ');
  const resourceMetadata = getProtectedResourceMetadataUrl(request);
  const wwwAuthenticate = hasBearer
    ? `Bearer error="invalid_token", resource_metadata="${resourceMetadata}", scope="${MCP_OAUTH_SCOPE}"`
    : `Bearer resource_metadata="${resourceMetadata}", scope="${MCP_OAUTH_SCOPE}"`;
  return new Response(JSON.stringify({ code: 'UNAUTHORIZED', message: 'Unauthorized' }), {
    status: 401,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'www-authenticate': wwwAuthenticate
    }
  });
}

/** Create the MCP Streamable HTTP route plugin with an optional session resolver for testing. */
export function createMcpModule(
  resolveSession: (request: Request) => Promise<ResolvedSession | null> = getRequestSession
) {
  return new Elysia({ name: 'modules.mcp' }).all(
    '/mcp',
    async ({ request }) => {
      const session = await resolveSession(request);
      if (!session) return unauthorizedMcpResponse(request);
      if (!session.onboardingCompleted)
        return status(403, { code: 'ONBOARDING_REQUIRED', message: 'Complete onboarding to access this workspace' });
      return handleMcpRequest(request, session);
    },
    { parse: 'none', detail: { hide: true } }
  );
}

export const mcpModule = createMcpModule();
