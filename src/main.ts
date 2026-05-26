import { auth, betterAuthView, generateOpenAPISchema } from '@/lib/auth';
import { authModule } from '@/modules/auth/auth.module';
import { confessionModule } from '@/modules/confession/confession.module';
import { staffModule } from '@/modules/staff/staff.module';
import openapi, { fromTypes } from '@elysia/openapi';
import { cors } from '@elysiajs/cors';
import { Elysia } from 'elysia';
import logger from './configs/logger.config';

const app = new Elysia()
  .use(cors({ origin: 'http://localhost:5173' }))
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
      scalar: {
        theme: 'fastify',
        layout: 'classic'
      },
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
      .use(authModule)
      .use(confessionModule)
      .use(staffModule)
  )
  .listen(process.env.PORT || 3344);

logger.info(`🦊 Elysia is running at ${app.server?.hostname}:${app.server?.port}`);
