import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import db from '@/lib/db/orm';
import type { Context } from 'elysia';
import * as schema from '@/lib/db/schema/auth-schema';
import { trustedOrigins } from '@/configs/origins.config';
import { createStaffAuth } from './staff-auth';
import { loadStaffAccess } from './staff-access';
export { Role } from './staff-access';

export const auth = createStaffAuth({
  database: drizzleAdapter(db, {
    provider: 'pg',
    usePlural: true,
    schema
  }),
  trustedOrigins,
  isActiveStaff: async (id) => Boolean(await loadStaffAccess(id)),
  google:
    process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
      ? {
          clientId: process.env.GOOGLE_CLIENT_ID as string,
          clientSecret: process.env.GOOGLE_CLIENT_SECRET as string
        }
      : undefined
});

export const betterAuthView = (context: Context) => {
  const BETTER_AUTH_ACCEPT_METHODS = ['POST', 'GET'];
  if (BETTER_AUTH_ACCEPT_METHODS.includes(context.request.method)) {
    return auth.handler(context.request);
  } else {
    return context.status(405);
  }
};

export const generateOpenAPISchema = async () => {
  const openAPISchema = await auth.api.generateOpenAPISchema();
  return openAPISchema;
};
