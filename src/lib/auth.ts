import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import db from '@/lib/db/orm';
import { adminAc, userAc } from 'better-auth/plugins/admin/access';
import { admin, bearer, jwt, openAPI, username } from 'better-auth/plugins';
import type { Context } from 'elysia';
import * as schema from '@/lib/db/schema/auth-schema';

export enum Role {
  STAFF = 'staff',
  ADMIN = 'admin'
}

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: 'pg',
    usePlural: true,
    schema
  }),
  emailAndPassword: {
    enabled: true
  },
  session: {
    cookieCache: {
      enabled: false,
      strategy: 'jwt'
    }
  },
  trustedOrigins: ['http://localhost:5173'],
  advanced: {
    disableOriginCheck: true,
    disableCSRFCheck: true
  },
  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID as string,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET as string
    }
  },
  plugins: [
    jwt(),
    bearer(),
    username(),
    openAPI(),
    admin({
      defaultRole: Role.STAFF,
      adminRoles: [Role.ADMIN],
      roles: {
        [Role.STAFF]: userAc,
        [Role.ADMIN]: adminAc
      }
    })
  ]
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
