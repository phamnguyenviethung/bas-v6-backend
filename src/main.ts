import { auth, betterAuthView, generateOpenAPISchema } from '@/lib/auth';
import { confessionModule } from '@/modules/confession/confession.module';
import { staffModule } from '@/modules/staff/staff.module';
import { rolesModule } from '@/modules/roles/roles.module';
import openapi, { fromTypes } from '@elysia/openapi';
import { cors } from '@elysiajs/cors';
import { Elysia } from 'elysia';
import logger from './configs/logger.config';
import { trustedOrigins } from './configs/origins.config';
import { moderationModule } from './modules/confession/moderation.module';

const app = new Elysia()
  .use(cors({ origin: trustedOrigins, credentials: true }))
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
  .group('/api', (app) =>
    app
      .get('/', () => ({ status: 'ok' }))
      .use(confessionModule)
      .use(moderationModule)
      .use(staffModule)
      .use(rolesModule)
  )
  .listen(process.env.PORT || 3344);

logger.info(`🦊 Elysia is running at ${app.server?.hostname}:${app.server?.port}`);
