import { auth, betterAuthView, generateOpenAPISchema } from '@/lib/auth';
import { confessionModule } from '@/modules/confession/confession.module';
import { staffModule } from '@/modules/staff/staff.module';
import { permissionsModule } from '@/modules/permissions/permissions.module';
import { rolesModule } from '@/modules/roles/roles.module';
import openapi from '@elysia/openapi';
import { cors } from '@elysiajs/cors';
import { Elysia } from 'elysia';
import { categoryModule } from './modules/confession-categories/category.module';
import { corsOrigins } from './configs/origins.config';
import { faqModule } from './modules/faqs/faq.module';
import { feedbackModule } from './modules/feedback/feedback.module';
import { appearanceModule } from './modules/appearance/appearance.module';
import { moderationModule } from './modules/confession/moderation.module';
import { mcpModule } from './modules/mcp/mcp.module';
import { mcpOAuthApiModule, mcpOAuthPublicModule } from './modules/mcp-oauth/mcp-oauth.module';

const PUBLIC_MCP_CORS_PATHS = new Set([
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/mcp',
  '/.well-known/oauth-authorization-server',
  '/.well-known/openid-configuration',
  '/oauth/register',
  '/oauth/token',
  '/oauth/revoke',
  '/mcp'
]);

const PUBLIC_MCP_CORS_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
  'access-control-allow-headers': 'Authorization, Content-Type, Accept, Mcp-Protocol-Version, Mcp-Session-Id',
  'access-control-expose-headers': 'WWW-Authenticate, Mcp-Session-Id',
  'access-control-max-age': '600'
};

function isPublicMcpOAuthPath(request: Request): boolean {
  const pathname = new URL(request.url).pathname;
  return PUBLIC_MCP_CORS_PATHS.has(pathname);
}

const app = new Elysia()
  .onRequest(({ request, set }) => {
    if (isPublicMcpOAuthPath(request) && request.method === 'OPTIONS') {
      delete set.headers['access-control-allow-credentials'];
      return new Response(null, { status: 204, headers: PUBLIC_MCP_CORS_HEADERS });
    }
  })
  .use(cors({ origin: corsOrigins, credentials: true }))
  .mapResponse(({ request, response, set }) => {
    if (!isPublicMcpOAuthPath(request)) return;
    delete set.headers['access-control-allow-credentials'];
    Object.assign(set.headers, PUBLIC_MCP_CORS_HEADERS);
    if (response instanceof Response) {
      const headers = new Headers(response.headers);
      headers.delete('access-control-allow-credentials');
      for (const [key, value] of Object.entries(PUBLIC_MCP_CORS_HEADERS)) headers.set(key, value);
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }
  })
  .use(
    openapi({
      documentation: {
        components: {
          securitySchemes: {
            bearerAuth: {
              type: 'http',
              scheme: 'bearer',
              bearerFormat: 'JWT'
            }
          }
        }
      },
      provider: 'swagger-ui',
      swagger: {
        persistAuthorization: true
      }
    })
  )
  .mount(auth.handler)
  .all('/auth/*', betterAuthView, {
    detail: {
      hide: true
    }
  })
  .get('/openapi-auth', async () => generateOpenAPISchema(), {
    detail: {
      hide: true
    }
  })
  .use(mcpOAuthPublicModule)
  .use(mcpModule)
  .group('/api', (app) =>
    app
      .get('/', () => ({ status: 'ok' }))
      .use(confessionModule)
      .use(moderationModule)
      .use(staffModule)
      .use(rolesModule)
      .use(permissionsModule)
      .use(categoryModule)
      .use(appearanceModule)
      .use(faqModule)
      .use(feedbackModule)
      .use(mcpOAuthApiModule)
  );

export default app;
