import { Elysia, status } from 'elysia';
import { getRequestSession } from '@/lib/auth-guard';
import { handleMcpRequest } from './mcp.server';

/** MCP clients send the personal key in an `apiKey` header; the session resolver reads it as a bearer token. */
const withApiKey = (request: Request) => {
  const key = request.headers.get('apikey')?.trim();
  if (!key) return request;
  const headers = new Headers(request.headers);
  headers.set('authorization', `Bearer ${key}`);
  return new Request(request, { headers });
};

export const mcpModule = new Elysia({ name: 'modules.mcp' }).all(
  '/mcp',
  async ({ request: incoming }) => {
    const request = withApiKey(incoming);
    const session = await getRequestSession(request);
    if (!session) return status(401, { code: 'UNAUTHORIZED', message: 'Unauthorized' });
    if (!session.onboardingCompleted)
      return status(403, { code: 'ONBOARDING_REQUIRED', message: 'Complete onboarding to access this workspace' });
    return handleMcpRequest(request, session);
  },
  { parse: 'none', detail: { hide: true } }
);
