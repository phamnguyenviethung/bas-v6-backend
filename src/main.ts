import { auth, betterAuthView, generateOpenAPISchema } from '@/lib/auth';
import { cors } from '@elysiajs/cors';
import { Elysia, status } from 'elysia';

type Role = 'staff' | 'admin';

const requireRole = (...roles: Role[]) =>
  async ({ request }: { request: Request }) => {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return status(401, { message: 'Unauthorized' });
    if (!roles.includes(session.user.role as Role))
      return status(403, { message: 'Forbidden' });
  };

const app = new Elysia()
  .use(cors({ origin: 'http://localhost:5173' }))
  .mount(auth.handler)
  .all('/auth/*', betterAuthView)
  .get('/openapi', async () => generateOpenAPISchema())

  // Public API — no auth required
  .group('/api', (app) => app.get('/', () => ({ status: 'ok' })))

  // Private API — requires valid Bearer token
  .guard(
    {
      beforeHandle: async ({ request }) => {
        const session = await auth.api.getSession({ headers: request.headers });
        if (!session) return status(401, { message: 'Unauthorized' });
      },
    },
    (app) =>
      app
        .resolve(async ({ request }) => ({
          session: (await auth.api.getSession({ headers: request.headers }))!,
        }))
        .group('/api/private', (app) =>
          app
            .get('/me', ({ session }) => session)
            // Example: admin-only route
            // .get('/users', handler, { beforeHandle: requireRole('admin') })
            // Example: staff or admin route
            // .get('/reports', handler, { beforeHandle: requireRole('staff', 'admin') })
        )
  )

  .listen(process.env.PORT || 3344);

console.log(`🦊 Elysia is running at ${app.server?.hostname}:${app.server?.port}`);

export { requireRole };
