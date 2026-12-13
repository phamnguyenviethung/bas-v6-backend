import { Elysia, status, t } from 'elysia';
import { authenticated } from '@/lib/auth-guard';
import {
  buildAuthorizationServerMetadata,
  buildOpenIdMetadata,
  buildProtectedResourceMetadata,
  getDashboardOrigin,
  getIssuerUrl
} from './mcp-oauth.config';
import { McpOAuthError, mcpOAuthService, type McpOAuthService } from './mcp-oauth.service';

const oauthRequestDetailsSchema = t.Object({
  id: t.String(),
  clientId: t.String(),
  clientName: t.String(),
  clientUri: t.Nullable(t.String()),
  logoUri: t.Nullable(t.String()),
  redirectUri: t.String(),
  scope: t.String(),
  expiresAt: t.Date()
});

const oauthRedirectResultSchema = t.Object({
  redirectUrl: t.String()
});

const mcpConnectionSchema = t.Object({
  id: t.String(),
  clientId: t.String(),
  clientName: t.String(),
  clientUri: t.Nullable(t.String()),
  scope: t.String(),
  createdAt: t.Date(),
  lastUsedAt: t.Nullable(t.Date()),
  expiresAt: t.Date()
});

const requestIdParams = t.Object({ id: t.String({ minLength: 1 }) });

function extractClientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || request.headers.get('x-real-ip')?.trim() || 'local';
}

async function parseOAuthBody(request: Request): Promise<Record<string, unknown>> {
  const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';
  const raw = await request.text();
  if (!raw.trim()) return {};
  if (contentType.includes('application/json')) {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  }
  const params = new URLSearchParams(raw);
  return Object.fromEntries(params.entries());
}

function oauthJson(payload: unknown, httpStatus: number, extraHeaders?: Record<string, string>) {
  return new Response(JSON.stringify(payload), {
    status: httpStatus,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      pragma: 'no-cache',
      ...extraHeaders
    }
  });
}

function redirectResponse(location: string) {
  return new Response(null, {
    status: 302,
    headers: { location, 'cache-control': 'no-store' }
  });
}

function dashboardErrorUrl(error: string, errorDescription: string): string {
  const url = new URL(`${getDashboardOrigin()}/oauth/authorize`);
  url.searchParams.set('error', error);
  url.searchParams.set('error_description', errorDescription);
  return url.toString();
}

/** Build the public OAuth 2.1 discovery, DCR, authorize, token, and revocation routes plus Dashboard API routes. */
export function createMcpOAuthModules(
  service: McpOAuthService = mcpOAuthService,
  authGuard: () => ReturnType<typeof authenticated> = () => authenticated()
) {
  const publicModule = new Elysia({ name: 'modules.mcpOAuth.public' })
    .get('/.well-known/oauth-protected-resource', ({ request }) => buildProtectedResourceMetadata(request), {
      detail: { hide: true }
    })
    .get('/.well-known/oauth-protected-resource/mcp', ({ request }) => buildProtectedResourceMetadata(request), {
      detail: { hide: true }
    })
    .get('/.well-known/oauth-authorization-server', ({ request }) => buildAuthorizationServerMetadata(request), {
      detail: { hide: true }
    })
    .get('/.well-known/openid-configuration', ({ request }) => buildOpenIdMetadata(request), {
      detail: { hide: true }
    })
    .post(
      '/oauth/register',
      async ({ request }) => {
        try {
          const body = await parseOAuthBody(request);
          const created = await service.registerClient(body, extractClientIp(request));
          return oauthJson(created, 201);
        } catch (err) {
          if (err instanceof McpOAuthError) {
            return oauthJson({ error: err.error, error_description: err.errorDescription }, err.status);
          }
          if (err instanceof SyntaxError) {
            return oauthJson({ error: 'invalid_client_metadata', error_description: 'Malformed JSON body' }, 400);
          }
          throw err;
        }
      },
      { parse: 'none', detail: { hide: true } }
    )
    .get(
      '/oauth/authorize',
      async ({ request }) => {
        const url = new URL(request.url);
        const query = Object.fromEntries(url.searchParams.entries());
        try {
          const result = await service.createAuthorizationRequest(query, getIssuerUrl(request));
          return redirectResponse(result.dashboardRedirectUrl);
        } catch (err) {
          if (err instanceof McpOAuthError) {
            if (err.redirectUrl) return redirectResponse(err.redirectUrl);
            return redirectResponse(dashboardErrorUrl(err.error, err.errorDescription));
          }
          throw err;
        }
      },
      { detail: { hide: true } }
    )
    .post(
      '/oauth/token',
      async ({ request }) => {
        try {
          const body = await parseOAuthBody(request);
          const tokens = await service.exchangeToken(
            body as Record<string, string | undefined>,
            request.headers.get('authorization'),
            getIssuerUrl(request)
          );
          return oauthJson(tokens, 200);
        } catch (err) {
          if (err instanceof McpOAuthError) {
            return oauthJson({ error: err.error, error_description: err.errorDescription }, err.status);
          }
          if (err instanceof SyntaxError) {
            return oauthJson({ error: 'invalid_request', error_description: 'Malformed request body' }, 400);
          }
          throw err;
        }
      },
      { parse: 'none', detail: { hide: true } }
    )
    .post(
      '/oauth/revoke',
      async ({ request }) => {
        try {
          const body = await parseOAuthBody(request);
          await service.revokeToken(body as Record<string, string | undefined>, request.headers.get('authorization'));
        } catch {
          // RFC 7009 §2.2: revocation endpoints return 200 even on malformed/unknown tokens.
        }
        return oauthJson({ revoked: true }, 200);
      },
      { parse: 'none', detail: { hide: true } }
    );

  const apiModule = new Elysia({ name: 'modules.mcpOAuth.api', prefix: '/mcp-oauth' })
    .use(authGuard())
    .onError(({ error, code }) => {
      if (error instanceof McpOAuthError) {
        return status(error.status, { code: error.error, message: error.errorDescription });
      }
      if (code === 'VALIDATION' || code === 'NOT_FOUND') return;
      return status(500, { code: 'INTERNAL_ERROR', message: 'Internal server error' });
    })
    .get('/requests/:id', ({ params }) => service.getAuthorizationRequest(params.id), {
      params: requestIdParams,
      response: oauthRequestDetailsSchema,
      detail: { summary: 'Get pending MCP OAuth authorization request details', tags: ['MCP OAuth'] }
    })
    .post(
      '/requests/:id/approve',
      ({ params, session }) => service.approveAuthorizationRequest(params.id, session.sub),
      {
        params: requestIdParams,
        response: oauthRedirectResultSchema,
        detail: { summary: 'Approve MCP OAuth authorization request for the signed-in staff user', tags: ['MCP OAuth'] }
      }
    )
    .post('/requests/:id/deny', ({ params }) => service.denyAuthorizationRequest(params.id), {
      params: requestIdParams,
      response: oauthRedirectResultSchema,
      detail: { summary: 'Deny MCP OAuth authorization request', tags: ['MCP OAuth'] }
    })
    .get('/connections', ({ session }) => service.listUserConnections(session.sub), {
      response: t.Object({ connections: t.Array(mcpConnectionSchema) }),
      detail: { summary: 'List active MCP OAuth client connections for the current staff user', tags: ['MCP OAuth'] }
    })
    .delete('/connections/:id', ({ params, session }) => service.revokeUserConnection(session.sub, params.id), {
      params: requestIdParams,
      response: t.Object({ success: t.Boolean() }),
      detail: { summary: 'Revoke an active MCP OAuth client connection', tags: ['MCP OAuth'] }
    });

  return { publicModule, apiModule };
}

const defaultModules = createMcpOAuthModules();
export const mcpOAuthPublicModule = defaultModules.publicModule;
export const mcpOAuthApiModule = defaultModules.apiModule;
