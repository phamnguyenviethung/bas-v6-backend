import { index, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from './auth-schema';

export const mcpOauthClients = pgTable('mcp_oauth_clients', {
  clientId: text('client_id').primaryKey(),
  clientSecretHash: text('client_secret_hash'),
  clientName: text('client_name').notNull(),
  clientUri: text('client_uri'),
  logoUri: text('logo_uri'),
  redirectUris: jsonb('redirect_uris').$type<string[]>().notNull(),
  grantTypes: jsonb('grant_types').$type<string[]>().notNull(),
  responseTypes: jsonb('response_types').$type<string[]>().notNull(),
  tokenEndpointAuthMethod: text('token_endpoint_auth_method').notNull().default('none'),
  scope: text('scope').notNull().default('mcp:tools'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at')
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull()
});

export const mcpOauthAuthRequests = pgTable(
  'mcp_oauth_auth_requests',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => mcpOauthClients.clientId, { onDelete: 'cascade' }),
    redirectUri: text('redirect_uri').notNull(),
    codeChallenge: text('code_challenge').notNull(),
    codeChallengeMethod: text('code_challenge_method').notNull().default('S256'),
    scope: text('scope').notNull().default('mcp:tools'),
    state: text('state'),
    resource: text('resource'),
    expiresAt: timestamp('expires_at').notNull(),
    consumedAt: timestamp('consumed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull()
  },
  (table) => [
    index('mcp_oauth_auth_requests_client_idx').on(table.clientId),
    index('mcp_oauth_auth_requests_expires_idx').on(table.expiresAt)
  ]
);

export const mcpOauthCodes = pgTable(
  'mcp_oauth_codes',
  {
    codeHash: text('code_hash').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => mcpOauthClients.clientId, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    redirectUri: text('redirect_uri').notNull(),
    codeChallenge: text('code_challenge').notNull(),
    codeChallengeMethod: text('code_challenge_method').notNull().default('S256'),
    scope: text('scope').notNull().default('mcp:tools'),
    resource: text('resource'),
    expiresAt: timestamp('expires_at').notNull(),
    consumedAt: timestamp('consumed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull()
  },
  (table) => [index('mcp_oauth_codes_client_user_idx').on(table.clientId, table.userId)]
);

export const mcpOauthTokens = pgTable(
  'mcp_oauth_tokens',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id').notNull(),
    clientId: text('client_id')
      .notNull()
      .references(() => mcpOauthClients.clientId, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accessTokenHash: text('access_token_hash').notNull().unique(),
    refreshTokenHash: text('refresh_token_hash').notNull().unique(),
    scope: text('scope').notNull().default('mcp:tools'),
    resource: text('resource'),
    accessExpiresAt: timestamp('access_expires_at').notNull(),
    refreshExpiresAt: timestamp('refresh_expires_at').notNull(),
    lastUsedAt: timestamp('last_used_at'),
    rotatedAt: timestamp('rotated_at'),
    revokedAt: timestamp('revoked_at'),
    createdAt: timestamp('created_at').defaultNow().notNull()
  },
  (table) => [
    index('mcp_oauth_tokens_family_idx').on(table.familyId),
    index('mcp_oauth_tokens_user_idx').on(table.userId),
    index('mcp_oauth_tokens_client_idx').on(table.clientId)
  ]
);
