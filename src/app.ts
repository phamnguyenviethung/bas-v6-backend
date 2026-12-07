import { auth, betterAuthView, generateOpenAPISchema } from '@/lib/auth';
import { confessionModule } from '@/modules/confession/confession.module';
import { staffModule } from '@/modules/staff/staff.module';
import { permissionsModule } from '@/modules/permissions/permissions.module';
import { rolesModule } from '@/modules/roles/roles.module';
import openapi, { fromTypes } from '@elysia/openapi';
import { cors } from '@elysiajs/cors';
import { Elysia } from 'elysia';
import { categoryModule } from './modules/confession-categories/category.module';
import { corsOrigins } from './configs/origins.config';
import { faqModule } from './modules/faqs/faq.module';
import { feedbackModule } from './modules/feedback/feedback.module';
import { appearanceModule } from './modules/appearance/appearance.module';
import { moderationModule } from './modules/confession/moderation.module';
import { mcpModule } from './modules/mcp/mcp.module';

const app = new Elysia()
  .use(cors({ origin: corsOrigins, credentials: true }))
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
  );

export default app;
