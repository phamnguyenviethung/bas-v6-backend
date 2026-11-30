import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { APIError } from 'better-auth/api';
import { jwt } from 'better-auth/plugins/jwt';
import { openAPI } from 'better-auth/plugins/open-api';
import { withoutSessionStorage } from './stateless-adapter';

export const STAFF_LOGIN_SECONDS = 8 * 60 * 60;
type AuthDependencies = {
  database: NonNullable<BetterAuthOptions['database']> &
    ((options: BetterAuthOptions) => import('@better-auth/core/db/adapter').DBAdapter);
  isActiveStaff: (id: string) => Promise<boolean>;
  baseURL?: string;
  secret?: string;
  trustedOrigins: string[];
  google?: { clientId: string; clientSecret: string };
};

/** Production configuration is also exercised against real Better Auth in integration tests. */
export function createStaffAuth(dependencies: AuthDependencies) {
  return betterAuth({
    database: withoutSessionStorage(dependencies.database),
    ...(dependencies.baseURL ? { baseURL: dependencies.baseURL } : {}),
    ...(dependencies.secret ? { secret: dependencies.secret } : {}),
    trustedOrigins: dependencies.trustedOrigins,
    emailAndPassword: { enabled: true, disableSignUp: true },
    session: {
      expiresIn: STAFF_LOGIN_SECONDS,
      disableSessionRefresh: true,
      cookieCache: {
        enabled: true,
        strategy: 'jwe',
        maxAge: STAFF_LOGIN_SECONDS,
        refreshCache: false,
        version: 'staff-v1'
      }
    },
    account: {
      storeStateStrategy: 'cookie',
      // Accounts are provisioned by an admin without an email verification flow.
      // Only Google's cryptographically verified, exact email can link to that allowlist.
      accountLinking: {
        enabled: true,
        trustedProviders: [],
        allowDifferentEmails: false,
        requireLocalEmailVerified: false
      }
    },
    socialProviders: dependencies.google
      ? {
          google: {
            ...dependencies.google,
            disableSignUp: true,
            mapProfileToUser(profile) {
              if (profile.email_verified !== true)
                throw new APIError('FORBIDDEN', { message: 'Google email must be verified' });
              return {};
            }
          }
        }
      : {},
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            if (!(await dependencies.isActiveStaff(session.userId)))
              throw new APIError('FORBIDDEN', { message: 'Staff account is inactive' });
          }
        }
      },
      account: {
        create: {
          before: async (account) => {
            if (account.providerId === 'google' && !(await dependencies.isActiveStaff(account.userId)))
              throw new APIError('FORBIDDEN', { message: 'Staff account is inactive' });
          }
        }
      }
    },
    // These stateful self-service features are not part of the staff workspace.
    // Keep Better Auth's authoritative-session middleware intact; do not expose unusable endpoints.
    disabledPaths: [
      '/sign-up/email',
      '/list-sessions',
      '/revoke-session',
      '/revoke-sessions',
      '/revoke-other-sessions',
      '/update-session',
      '/update-user',
      '/change-password',
      '/set-password',
      '/delete-user',
      '/change-email',
      '/link-social',
      '/unlink-account',
      '/get-access-token',
      '/refresh-token',
      '/account-info',
      '/list-accounts',
      '/request-password-reset',
      '/reset-password'
    ],
    plugins: [jwt({ jwt: { definePayload: ({ user }) => ({ id: user.id }) } }), openAPI()]
  });
}
