import { and, desc, eq, gt, isNull, or } from 'drizzle-orm';
import db from '@/lib/db/orm';
import { mcpOauthAuthRequests, mcpOauthClients, mcpOauthCodes, mcpOauthTokens } from '@/lib/db/schema/mcp-oauth-schema';

export type McpOauthClientRow = typeof mcpOauthClients.$inferSelect;
export type NewMcpOauthClientRow = typeof mcpOauthClients.$inferInsert;
export type McpOauthAuthRequestRow = typeof mcpOauthAuthRequests.$inferSelect;
export type NewMcpOauthAuthRequestRow = typeof mcpOauthAuthRequests.$inferInsert;
export type McpOauthCodeRow = typeof mcpOauthCodes.$inferSelect;
export type NewMcpOauthCodeRow = typeof mcpOauthCodes.$inferInsert;
export type McpOauthTokenRow = typeof mcpOauthTokens.$inferSelect;
export type NewMcpOauthTokenRow = typeof mcpOauthTokens.$inferInsert;

export interface ActiveMcpConnection {
  id: string;
  clientId: string;
  clientName: string;
  clientUri: string | null;
  scope: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  expiresAt: Date;
}

export interface McpOAuthStore {
  createClient(row: NewMcpOauthClientRow): Promise<McpOauthClientRow>;
  findClient(clientId: string): Promise<McpOauthClientRow | null>;
  createAuthRequest(row: NewMcpOauthAuthRequestRow): Promise<McpOauthAuthRequestRow>;
  findAuthRequestWithClient(
    requestId: string
  ): Promise<{ request: McpOauthAuthRequestRow; client: McpOauthClientRow } | null>;
  consumeAuthRequest(requestId: string, now: Date): Promise<McpOauthAuthRequestRow | null>;
  createCode(row: NewMcpOauthCodeRow): Promise<void>;
  findCode(codeHash: string): Promise<McpOauthCodeRow | null>;
  consumeCode(codeHash: string, now: Date): Promise<McpOauthCodeRow | null>;
  createToken(row: NewMcpOauthTokenRow): Promise<void>;
  findTokenByAccessHash(accessTokenHash: string): Promise<McpOauthTokenRow | null>;
  findTokenByRefreshHash(refreshTokenHash: string): Promise<McpOauthTokenRow | null>;
  findTokenByAnyHash(tokenHash: string): Promise<McpOauthTokenRow | null>;
  rotateToken(oldId: string, now: Date, nextRow: NewMcpOauthTokenRow): Promise<boolean>;
  touchTokenLastUsed(id: string, now: Date): Promise<void>;
  revokeTokenFamily(familyId: string, now: Date, userId?: string): Promise<number>;
  revokeClientUserTokens(clientId: string, userId: string, now: Date): Promise<void>;
  listActiveUserConnections(userId: string, now: Date): Promise<ActiveMcpConnection[]>;
}

/** Drizzle-backed store for MCP OAuth 2.1 clients, authorization requests, codes, and rotating tokens. */
export function createDrizzleMcpOAuthStore(executor: typeof db = db): McpOAuthStore {
  return {
    async createClient(row) {
      const [created] = await executor.insert(mcpOauthClients).values(row).returning();
      return created!;
    },

    async findClient(clientId) {
      const [client] = await executor.select().from(mcpOauthClients).where(eq(mcpOauthClients.clientId, clientId));
      return client ?? null;
    },

    async createAuthRequest(row) {
      const [created] = await executor.insert(mcpOauthAuthRequests).values(row).returning();
      return created!;
    },

    async findAuthRequestWithClient(requestId) {
      const [row] = await executor
        .select({ request: mcpOauthAuthRequests, client: mcpOauthClients })
        .from(mcpOauthAuthRequests)
        .innerJoin(mcpOauthClients, eq(mcpOauthAuthRequests.clientId, mcpOauthClients.clientId))
        .where(eq(mcpOauthAuthRequests.id, requestId));
      return row ?? null;
    },

    async consumeAuthRequest(requestId, now) {
      const [consumed] = await executor
        .update(mcpOauthAuthRequests)
        .set({ consumedAt: now })
        .where(
          and(
            eq(mcpOauthAuthRequests.id, requestId),
            isNull(mcpOauthAuthRequests.consumedAt),
            gt(mcpOauthAuthRequests.expiresAt, now)
          )
        )
        .returning();
      return consumed ?? null;
    },

    async createCode(row) {
      await executor.insert(mcpOauthCodes).values(row);
    },

    async findCode(codeHash) {
      const [code] = await executor.select().from(mcpOauthCodes).where(eq(mcpOauthCodes.codeHash, codeHash));
      return code ?? null;
    },

    async consumeCode(codeHash, now) {
      const [consumed] = await executor
        .update(mcpOauthCodes)
        .set({ consumedAt: now })
        .where(and(eq(mcpOauthCodes.codeHash, codeHash), isNull(mcpOauthCodes.consumedAt)))
        .returning();
      return consumed ?? null;
    },

    async createToken(row) {
      await executor.insert(mcpOauthTokens).values(row);
    },

    async findTokenByAccessHash(accessTokenHash) {
      const [token] = await executor
        .select()
        .from(mcpOauthTokens)
        .where(eq(mcpOauthTokens.accessTokenHash, accessTokenHash));
      return token ?? null;
    },

    async findTokenByRefreshHash(refreshTokenHash) {
      const [token] = await executor
        .select()
        .from(mcpOauthTokens)
        .where(eq(mcpOauthTokens.refreshTokenHash, refreshTokenHash));
      return token ?? null;
    },

    async findTokenByAnyHash(tokenHash) {
      const [token] = await executor
        .select()
        .from(mcpOauthTokens)
        .where(or(eq(mcpOauthTokens.accessTokenHash, tokenHash), eq(mcpOauthTokens.refreshTokenHash, tokenHash)));
      return token ?? null;
    },

    async rotateToken(oldId, now, nextRow) {
      return executor.transaction(async (tx) => {
        const [updated] = await tx
          .update(mcpOauthTokens)
          .set({ rotatedAt: now })
          .where(and(eq(mcpOauthTokens.id, oldId), isNull(mcpOauthTokens.rotatedAt), isNull(mcpOauthTokens.revokedAt)))
          .returning({ id: mcpOauthTokens.id });
        if (!updated) return false;
        await tx.insert(mcpOauthTokens).values(nextRow);
        return true;
      });
    },

    async touchTokenLastUsed(id, now) {
      await executor.update(mcpOauthTokens).set({ lastUsedAt: now }).where(eq(mcpOauthTokens.id, id));
    },

    async revokeTokenFamily(familyId, now, userId) {
      const conditions = [eq(mcpOauthTokens.familyId, familyId), isNull(mcpOauthTokens.revokedAt)];
      if (userId) conditions.push(eq(mcpOauthTokens.userId, userId));
      const updated = await executor
        .update(mcpOauthTokens)
        .set({ revokedAt: now })
        .where(and(...conditions))
        .returning({ id: mcpOauthTokens.id });
      return updated.length;
    },

    async revokeClientUserTokens(clientId, userId, now) {
      await executor
        .update(mcpOauthTokens)
        .set({ revokedAt: now })
        .where(
          and(
            eq(mcpOauthTokens.clientId, clientId),
            eq(mcpOauthTokens.userId, userId),
            isNull(mcpOauthTokens.revokedAt)
          )
        );
    },

    async listActiveUserConnections(userId, now) {
      return executor
        .select({
          id: mcpOauthTokens.familyId,
          clientId: mcpOauthClients.clientId,
          clientName: mcpOauthClients.clientName,
          clientUri: mcpOauthClients.clientUri,
          scope: mcpOauthTokens.scope,
          createdAt: mcpOauthTokens.createdAt,
          lastUsedAt: mcpOauthTokens.lastUsedAt,
          expiresAt: mcpOauthTokens.refreshExpiresAt
        })
        .from(mcpOauthTokens)
        .innerJoin(mcpOauthClients, eq(mcpOauthTokens.clientId, mcpOauthClients.clientId))
        .where(
          and(
            eq(mcpOauthTokens.userId, userId),
            isNull(mcpOauthTokens.rotatedAt),
            isNull(mcpOauthTokens.revokedAt),
            gt(mcpOauthTokens.refreshExpiresAt, now)
          )
        )
        .orderBy(desc(mcpOauthTokens.createdAt));
    }
  };
}
