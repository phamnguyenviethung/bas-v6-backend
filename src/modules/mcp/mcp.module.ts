import { Elysia, status } from 'elysia';
import { getRequestSession } from '@/lib/auth-guard';
import { handleMcpRequest } from './mcp.server';

export const mcpModule = new Elysia({ name: 'modules.mcp' }).all(
  '/mcp',
  async ({ request }) => {
    const session = await getRequestSession(request);
    if (!session) return status(401, { code: 'UNAUTHORIZED', message: 'Unauthorized' });
    if (!session.onboardingCompleted)
      return status(403, { code: 'ONBOARDING_REQUIRED', message: 'Complete onboarding to access this workspace' });
    return handleMcpRequest(request, session);
  },
  { parse: 'none', detail: { hide: true } }
);
