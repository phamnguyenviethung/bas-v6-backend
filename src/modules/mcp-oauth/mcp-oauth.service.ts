import { loadStaffAccess } from '@/lib/staff-access';
import type { ResolvedSession } from '@/lib/session-resolver';
import {
  ACCESS_TOKEN_PREFIX,
  ACCESS_TOKEN_TTL_SECONDS,
  AUTH_CODE_PREFIX,
  AUTH_CODE_TTL_MS,
  AUTH_REQUEST_PREFIX,
  AUTH_REQUEST_TTL_MS,
  CLIENT_ID_PREFIX,
  CLIENT_SECRET_PREFIX,
  LAST_USED_TOUCH_INTERVAL_MS,
  MCP_OAUTH_SCOPE,
  REFRESH_TOKEN_PREFIX,
  REFRESH_TOKEN_TTL_SECONDS,
  SUPPORTED_SCOPES,
  generateOpaqueToken,
  getDashboardOrigin,
  isAllowedRedirectUri,
  isAllowedResource,
  isValidClientInfoUri,
  isValidPkceChallenge,
  matchesRegisteredRedirectUri,
  safeEqualStrings,
  sha256Hex,
  verifyPkceS256
} from './mcp-oauth.config';
import { createDrizzleMcpOAuthStore, type McpOAuthStore, type McpOauthClientRow } from './mcp-oauth.store';

export class McpOAuthError extends Error {
  constructor(
    readonly status: number,
    readonly error: string,
    readonly errorDescription: string,
    readonly redirectUrl?: string
  ) {
    super(errorDescription);
    this.name = 'McpOAuthError';
  }
}

export interface RegisterClientInput {
  redirect_uris?: unknown;
  client_name?: unknown;
  client_uri?: unknown;
  logo_uri?: unknown;
  token_endpoint_auth_method?: unknown;
  grant_types?: unknown;
  response_types?: unknown;
  scope?: unknown;
}

export interface AuthorizeQueryInput {
  response_type?: string;
  client_id?: string;
  redirect_uri?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  scope?: string;
  state?: string;
  resource?: string;
}

export interface TokenFormInput {
  grant_type?: string;
  code?: string;
  redirect_uri?: string;
  code_verifier?: string;
  refresh_token?: string;
  client_id?: string;
  client_secret?: string;
  resource?: string;
}

export interface RevokeFormInput {
  token?: string;
  client_id?: string;
  client_secret?: string;
}

export interface McpOAuthServiceDependencies {
  store?: McpOAuthStore;
  staffAccess?: (userId: string) => Promise<ResolvedSession | null>;
  now?: () => Date;
  registrationRateLimit?: { max: number; windowMs: number } | false;
}

type TokenAuthMethod = 'none' | 'client_secret_post' | 'client_secret_basic';
const ALLOWED_AUTH_METHODS = new Set<TokenAuthMethod>(['none', 'client_secret_post', 'client_secret_basic']);
const ALLOWED_GRANT_TYPES = new Set(['authorization_code', 'refresh_token']);

function normalizeResourceUrl(resource: string): string {
  return new URL(resource).href.replace(/\/+$/, '');
}

function appendQueryParams(baseUrl: string, params: Record<string, string | undefined>): string {
  const url = new URL(baseUrl);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  return url.toString();
}

function normalizeRequestedScope(scope?: string): string {
  if (!scope || !scope.trim()) return MCP_OAUTH_SCOPE;
  const parts = [...new Set(scope.trim().split(/\s+/))];
  if (parts.some((part) => !(SUPPORTED_SCOPES as readonly string[]).includes(part))) {
    throw new McpOAuthError(400, 'invalid_scope', `Phạm vi (scope) không được hỗ trợ. Chỉ hỗ trợ: ${MCP_OAUTH_SCOPE}`);
  }
  return parts.join(' ');
}

function decodeFormPart(value: string): string {
  return decodeURIComponent(value.replace(/\+/g, ' '));
}

function parseBasicAuthHeader(authHeader: string | null): { clientId: string; clientSecret: string } | null {
  if (!authHeader) return null;
  const match = authHeader.match(/^Basic\s+(.+)$/i);
  if (!match) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(match[1]!.trim(), 'base64').toString('utf8');
  } catch {
    throw new McpOAuthError(401, 'invalid_client', 'Malformed Basic authorization header');
  }
  const colonIdx = decoded.indexOf(':');
  if (colonIdx <= 0) throw new McpOAuthError(401, 'invalid_client', 'Malformed Basic credentials');
  try {
    return {
      clientId: decodeFormPart(decoded.slice(0, colonIdx)),
      clientSecret: decodeFormPart(decoded.slice(colonIdx + 1))
    };
  } catch {
    throw new McpOAuthError(401, 'invalid_client', 'Invalid URL encoding in Basic credentials');
  }
}

function createRateLimiter(max: number, windowMs: number) {
  const buckets = new Map<string, number[]>();
  return (key: string, nowMs: number): boolean => {
    const cutoff = nowMs - windowMs;
    const recent = (buckets.get(key) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= max) {
      buckets.set(key, recent);
      return false;
    }
    recent.push(nowMs);
    buckets.set(key, recent);
    if (buckets.size > 1000) {
      for (const [k, hits] of buckets) {
        if (hits.every((ts) => ts <= cutoff)) buckets.delete(k);
      }
    }
    return true;
  };
}

/** Create an MCP OAuth 2.1 authorization service with injectable store and access loader. */
export function createMcpOAuthService(deps: McpOAuthServiceDependencies = {}) {
  const store = deps.store ?? createDrizzleMcpOAuthStore();
  const staffAccess = deps.staffAccess ?? loadStaffAccess;
  const now = deps.now ?? (() => new Date());
  const rateLimitCfg =
    deps.registrationRateLimit === undefined ? { max: 20, windowMs: 15 * 60 * 1000 } : deps.registrationRateLimit;
  const checkRegistrationLimit = rateLimitCfg ? createRateLimiter(rateLimitCfg.max, rateLimitCfg.windowMs) : null;

  async function authenticateClient(
    params: { client_id?: string; client_secret?: string },
    authHeader: string | null,
    requireSecretOrId: boolean
  ): Promise<McpOauthClientRow | null> {
    const basic = parseBasicAuthHeader(authHeader);
    if (basic && params.client_secret) {
      throw new McpOAuthError(400, 'invalid_request', 'Multiple client authentication methods are not allowed');
    }
    if (basic && params.client_id && basic.clientId !== params.client_id) {
      throw new McpOAuthError(401, 'invalid_client', 'Client identifier mismatch');
    }
    const clientId = basic?.clientId ?? params.client_id?.trim();
    const clientSecret = basic?.clientSecret ?? params.client_secret;
    if (!clientId) {
      if (requireSecretOrId) throw new McpOAuthError(401, 'invalid_client', 'Missing client_id');
      return null;
    }
    const client = await store.findClient(clientId);
    if (!client) throw new McpOAuthError(401, 'invalid_client', 'Unknown client_id');

    if (client.tokenEndpointAuthMethod !== 'none') {
      if (client.tokenEndpointAuthMethod === 'client_secret_basic' && !basic) {
        throw new McpOAuthError(401, 'invalid_client', 'Client must authenticate via HTTP Basic');
      }
      if (client.tokenEndpointAuthMethod === 'client_secret_post' && !params.client_secret) {
        throw new McpOAuthError(401, 'invalid_client', 'Client must authenticate via POST body secret');
      }
      if (
        !clientSecret ||
        !client.clientSecretHash ||
        !safeEqualStrings(sha256Hex(clientSecret), client.clientSecretHash)
      ) {
        throw new McpOAuthError(401, 'invalid_client', 'Invalid client credentials');
      }
    }
    return client;
  }

  async function issueTokenPair(input: {
    familyId: string;
    clientId: string;
    userId: string;
    scope: string;
    resource: string | null;
    current: Date;
    rotateFromId?: string;
  }) {
    const accessToken = generateOpaqueToken(ACCESS_TOKEN_PREFIX);
    const refreshToken = generateOpaqueToken(REFRESH_TOKEN_PREFIX);
    const nextRow = {
      id: crypto.randomUUID(),
      familyId: input.familyId,
      clientId: input.clientId,
      userId: input.userId,
      accessTokenHash: sha256Hex(accessToken),
      refreshTokenHash: sha256Hex(refreshToken),
      scope: input.scope,
      resource: input.resource,
      accessExpiresAt: new Date(input.current.getTime() + ACCESS_TOKEN_TTL_SECONDS * 1000),
      refreshExpiresAt: new Date(input.current.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1000)
    };
    if (input.rotateFromId) {
      const rotated = await store.rotateToken(input.rotateFromId, input.current, nextRow);
      if (!rotated) {
        await store.revokeTokenFamily(input.familyId, input.current);
        throw new McpOAuthError(400, 'invalid_grant', 'Refresh token reuse detected');
      }
    } else {
      await store.createToken(nextRow);
    }
    return {
      access_token: accessToken,
      token_type: 'Bearer' as const,
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: refreshToken,
      scope: input.scope
    };
  }

  return {
    async registerClient(input: RegisterClientInput, clientIp: string) {
      const current = now();
      if (checkRegistrationLimit && !checkRegistrationLimit(clientIp || 'unknown', current.getTime())) {
        throw new McpOAuthError(429, 'too_many_requests', 'Too many dynamic client registrations; try again later');
      }
      if (!Array.isArray(input.redirect_uris) || input.redirect_uris.length === 0 || input.redirect_uris.length > 20) {
        throw new McpOAuthError(400, 'invalid_redirect_uri', 'redirect_uris must be a non-empty array (max 20)');
      }
      const redirectUris: string[] = [];
      for (const uri of input.redirect_uris) {
        if (typeof uri !== 'string' || !isAllowedRedirectUri(uri)) {
          throw new McpOAuthError(400, 'invalid_redirect_uri', 'One or more redirect_uris are invalid or disallowed');
        }
        if (!redirectUris.includes(uri)) redirectUris.push(uri);
      }

      const rawName = typeof input.client_name === 'string' ? input.client_name.trim() : '';
      if (rawName.length > 120) {
        throw new McpOAuthError(400, 'invalid_client_metadata', 'client_name must not exceed 120 characters');
      }
      const clientName = rawName || 'MCP Client';

      const clientUri =
        typeof input.client_uri === 'string' && input.client_uri.trim() ? input.client_uri.trim() : null;
      if (clientUri && !isValidClientInfoUri(clientUri)) {
        throw new McpOAuthError(400, 'invalid_client_metadata', 'Invalid client_uri');
      }
      const logoUri = typeof input.logo_uri === 'string' && input.logo_uri.trim() ? input.logo_uri.trim() : null;
      if (logoUri && !isValidClientInfoUri(logoUri)) {
        throw new McpOAuthError(400, 'invalid_client_metadata', 'Invalid logo_uri');
      }

      const authMethod =
        typeof input.token_endpoint_auth_method === 'string' ? input.token_endpoint_auth_method : 'none';
      if (!ALLOWED_AUTH_METHODS.has(authMethod as TokenAuthMethod)) {
        throw new McpOAuthError(400, 'invalid_client_metadata', 'Unsupported token_endpoint_auth_method');
      }

      const grantTypes =
        input.grant_types === undefined
          ? ['authorization_code', 'refresh_token']
          : Array.isArray(input.grant_types) &&
              input.grant_types.length > 0 &&
              input.grant_types.every((g): g is string => typeof g === 'string' && ALLOWED_GRANT_TYPES.has(g))
            ? [...new Set(input.grant_types)]
            : null;
      if (!grantTypes || !grantTypes.includes('authorization_code')) {
        throw new McpOAuthError(400, 'invalid_client_metadata', 'grant_types must include authorization_code');
      }

      const responseTypes =
        input.response_types === undefined
          ? ['code']
          : Array.isArray(input.response_types) &&
              input.response_types.length > 0 &&
              input.response_types.every((r): r is string => r === 'code')
            ? ['code']
            : null;
      if (!responseTypes) {
        throw new McpOAuthError(400, 'invalid_client_metadata', 'response_types must be ["code"]');
      }

      const scope = normalizeRequestedScope(typeof input.scope === 'string' ? input.scope : undefined);
      const clientId = generateOpaqueToken(CLIENT_ID_PREFIX, 16);
      const clientSecret = authMethod === 'none' ? undefined : generateOpaqueToken(CLIENT_SECRET_PREFIX, 32);

      const saved = await store.createClient({
        clientId,
        clientSecretHash: clientSecret ? sha256Hex(clientSecret) : null,
        clientName,
        clientUri,
        logoUri,
        redirectUris,
        grantTypes,
        responseTypes,
        tokenEndpointAuthMethod: authMethod,
        scope
      });

      return {
        client_id: saved.clientId,
        ...(clientSecret ? { client_secret: clientSecret, client_secret_expires_at: 0 } : {}),
        client_id_issued_at: Math.floor(current.getTime() / 1000),
        client_name: saved.clientName,
        ...(saved.clientUri ? { client_uri: saved.clientUri } : {}),
        ...(saved.logoUri ? { logo_uri: saved.logoUri } : {}),
        redirect_uris: saved.redirectUris,
        grant_types: saved.grantTypes,
        response_types: saved.responseTypes,
        token_endpoint_auth_method: saved.tokenEndpointAuthMethod,
        scope: saved.scope
      };
    },

    async createAuthorizationRequest(query: AuthorizeQueryInput, issuerUrl: string) {
      const clientId = query.client_id?.trim();
      if (!clientId) throw new McpOAuthError(400, 'invalid_request', 'Thiếu client_id.');
      const client = await store.findClient(clientId);
      if (!client) throw new McpOAuthError(400, 'invalid_client', 'Ứng dụng không tồn tại hoặc chưa đăng ký.');

      const redirectUri = query.redirect_uri?.trim();
      if (!redirectUri || !matchesRegisteredRedirectUri(client.redirectUris, redirectUri)) {
        throw new McpOAuthError(400, 'invalid_request', 'Địa chỉ chuyển hướng (redirect_uri) không hợp lệ.');
      }

      const clientError = (status: number, error: string, description: string) =>
        new McpOAuthError(
          status,
          error,
          description,
          appendQueryParams(redirectUri, { error, error_description: description, state: query.state })
        );

      if (query.response_type !== 'code') {
        throw clientError(302, 'unsupported_response_type', 'Only response_type=code is supported');
      }
      if (query.code_challenge_method !== 'S256') {
        throw clientError(302, 'invalid_request', 'PKCE code_challenge_method=S256 is required');
      }
      const codeChallenge = query.code_challenge?.trim();
      if (!codeChallenge || !isValidPkceChallenge(codeChallenge)) {
        throw clientError(302, 'invalid_request', 'Valid PKCE code_challenge is required');
      }
      let scope: string;
      try {
        scope = normalizeRequestedScope(query.scope);
      } catch (err) {
        throw clientError(302, 'invalid_scope', err instanceof Error ? err.message : 'Invalid scope');
      }
      if (!isAllowedResource(query.resource, issuerUrl)) {
        throw clientError(302, 'invalid_target', 'Invalid resource indicator');
      }

      const current = now();
      const id = generateOpaqueToken(AUTH_REQUEST_PREFIX, 24);
      await store.createAuthRequest({
        id,
        clientId: client.clientId,
        redirectUri,
        codeChallenge,
        codeChallengeMethod: 'S256',
        scope,
        state: query.state ?? null,
        resource: query.resource ? normalizeResourceUrl(query.resource) : null,
        expiresAt: new Date(current.getTime() + AUTH_REQUEST_TTL_MS)
      });

      return {
        requestId: id,
        dashboardRedirectUrl: `${getDashboardOrigin()}/oauth/authorize?request=${encodeURIComponent(id)}`
      };
    },

    async getAuthorizationRequest(requestId: string) {
      const found = await store.findAuthRequestWithClient(requestId);
      const current = now();
      if (!found || found.request.consumedAt || found.request.expiresAt <= current) {
        throw new McpOAuthError(410, 'invalid_request', 'Yêu cầu xác thực không tồn tại hoặc đã hết hạn.');
      }
      return {
        id: found.request.id,
        clientId: found.client.clientId,
        clientName: found.client.clientName,
        clientUri: found.client.clientUri,
        logoUri: found.client.logoUri,
        redirectUri: found.request.redirectUri,
        scope: found.request.scope,
        expiresAt: found.request.expiresAt
      };
    },

    async approveAuthorizationRequest(requestId: string, userId: string) {
      const access = await staffAccess(userId);
      if (!access || !access.onboardingCompleted) {
        throw new McpOAuthError(403, 'access_denied', 'Tài khoản nhân sự chưa hoàn tất thiết lập hoặc đã bị khóa.');
      }
      const current = now();
      const consumed = await store.consumeAuthRequest(requestId, current);
      if (!consumed) {
        throw new McpOAuthError(410, 'invalid_request', 'Yêu cầu xác thực không tồn tại, đã xử lý hoặc đã hết hạn.');
      }
      const code = generateOpaqueToken(AUTH_CODE_PREFIX, 32);
      await store.createCode({
        codeHash: sha256Hex(code),
        clientId: consumed.clientId,
        userId,
        redirectUri: consumed.redirectUri,
        codeChallenge: consumed.codeChallenge,
        codeChallengeMethod: consumed.codeChallengeMethod,
        scope: consumed.scope,
        resource: consumed.resource,
        expiresAt: new Date(current.getTime() + AUTH_CODE_TTL_MS)
      });
      return {
        redirectUrl: appendQueryParams(consumed.redirectUri, {
          code,
          state: consumed.state ?? undefined
        })
      };
    },

    async denyAuthorizationRequest(requestId: string) {
      const current = now();
      const consumed = await store.consumeAuthRequest(requestId, current);
      if (!consumed) {
        throw new McpOAuthError(410, 'invalid_request', 'Yêu cầu xác thực không tồn tại, đã xử lý hoặc đã hết hạn.');
      }
      return {
        redirectUrl: appendQueryParams(consumed.redirectUri, {
          error: 'access_denied',
          error_description: 'The user denied the authorization request',
          state: consumed.state ?? undefined
        })
      };
    },

    async exchangeToken(params: TokenFormInput, authHeader: string | null, issuerUrl: string) {
      if (params.grant_type === 'authorization_code') {
        const client = await authenticateClient(params, authHeader, true);
        if (!client) throw new McpOAuthError(401, 'invalid_client', 'Client authentication failed');
        const code = params.code?.trim();
        const redirectUri = params.redirect_uri?.trim();
        const codeVerifier = params.code_verifier?.trim();
        if (!code || !redirectUri || !codeVerifier) {
          throw new McpOAuthError(400, 'invalid_request', 'Missing code, redirect_uri, or code_verifier');
        }
        const current = now();
        const codeHash = sha256Hex(code);
        const existing = await store.findCode(codeHash);
        if (!existing) throw new McpOAuthError(400, 'invalid_grant', 'Invalid authorization code');
        if (existing.consumedAt) {
          await store.revokeClientUserTokens(existing.clientId, existing.userId, current);
          throw new McpOAuthError(400, 'invalid_grant', 'Authorization code has already been used');
        }
        const consumed = await store.consumeCode(codeHash, current);
        if (!consumed) {
          await store.revokeClientUserTokens(existing.clientId, existing.userId, current);
          throw new McpOAuthError(400, 'invalid_grant', 'Authorization code has already been used');
        }
        if (consumed.expiresAt <= current) {
          throw new McpOAuthError(400, 'invalid_grant', 'Authorization code has expired');
        }
        if (consumed.clientId !== client.clientId || consumed.redirectUri !== redirectUri) {
          throw new McpOAuthError(400, 'invalid_grant', 'Authorization code does not match client or redirect_uri');
        }
        if (!verifyPkceS256(codeVerifier, consumed.codeChallenge)) {
          throw new McpOAuthError(400, 'invalid_grant', 'PKCE verification failed');
        }
        if (!isAllowedResource(params.resource, issuerUrl)) {
          throw new McpOAuthError(400, 'invalid_target', 'Invalid resource indicator');
        }
        if (consumed.resource && params.resource && normalizeResourceUrl(params.resource) !== consumed.resource) {
          throw new McpOAuthError(400, 'invalid_grant', 'Resource mismatch');
        }
        const access = await staffAccess(consumed.userId);
        if (!access || !access.onboardingCompleted) {
          throw new McpOAuthError(400, 'invalid_grant', 'Staff account is inactive or incomplete');
        }
        return issueTokenPair({
          familyId: crypto.randomUUID(),
          clientId: client.clientId,
          userId: consumed.userId,
          scope: consumed.scope,
          resource: consumed.resource ?? (params.resource ? normalizeResourceUrl(params.resource) : null),
          current
        });
      }

      if (params.grant_type === 'refresh_token') {
        const refreshToken = params.refresh_token?.trim();
        if (!refreshToken) throw new McpOAuthError(400, 'invalid_request', 'Missing refresh_token');
        const current = now();
        const existing = await store.findTokenByRefreshHash(sha256Hex(refreshToken));
        const client = await authenticateClient(params, authHeader, false);
        if (!existing) throw new McpOAuthError(400, 'invalid_grant', 'Invalid refresh token');

        const registeredClient = client ?? (await store.findClient(existing.clientId));
        if (!registeredClient || (client && client.clientId !== existing.clientId)) {
          throw new McpOAuthError(400, 'invalid_grant', 'Client mismatch for refresh token');
        }
        if (registeredClient.tokenEndpointAuthMethod !== 'none' && !client) {
          throw new McpOAuthError(401, 'invalid_client', 'Confidential client authentication required');
        }
        if (existing.rotatedAt) {
          await store.revokeTokenFamily(existing.familyId, current);
          throw new McpOAuthError(400, 'invalid_grant', 'Refresh token reuse detected');
        }
        if (existing.revokedAt || existing.refreshExpiresAt <= current) {
          throw new McpOAuthError(400, 'invalid_grant', 'Refresh token has been revoked or expired');
        }
        if (!isAllowedResource(params.resource, issuerUrl)) {
          throw new McpOAuthError(400, 'invalid_target', 'Invalid resource indicator');
        }
        if (existing.resource && params.resource && normalizeResourceUrl(params.resource) !== existing.resource) {
          throw new McpOAuthError(400, 'invalid_grant', 'Resource mismatch');
        }
        const access = await staffAccess(existing.userId);
        if (!access || !access.onboardingCompleted) {
          throw new McpOAuthError(400, 'invalid_grant', 'Staff account is inactive or incomplete');
        }
        return issueTokenPair({
          familyId: existing.familyId,
          clientId: existing.clientId,
          userId: existing.userId,
          scope: existing.scope,
          resource: existing.resource,
          current,
          rotateFromId: existing.id
        });
      }

      throw new McpOAuthError(
        400,
        'unsupported_grant_type',
        'Supported grant_types: authorization_code, refresh_token'
      );
    },

    async revokeToken(params: RevokeFormInput, authHeader: string | null) {
      const token = params.token?.trim();
      if (!token) return { revoked: true };
      const existing = await store.findTokenByAnyHash(sha256Hex(token));
      if (!existing) return { revoked: true };

      try {
        const client = await authenticateClient(params, authHeader, false);
        const owner = await store.findClient(existing.clientId);
        if (client && client.clientId !== existing.clientId) return { revoked: true };
        if (owner && owner.tokenEndpointAuthMethod !== 'none' && !client) return { revoked: true };
      } catch {
        return { revoked: true };
      }

      await store.revokeTokenFamily(existing.familyId, now());
      return { revoked: true };
    },

    async resolveOAuthAccessToken(rawToken: string): Promise<{ sub: string } | null> {
      if (!rawToken.startsWith(ACCESS_TOKEN_PREFIX)) return null;
      const current = now();
      const row = await store.findTokenByAccessHash(sha256Hex(rawToken));
      if (!row || row.revokedAt || row.rotatedAt || row.accessExpiresAt <= current) return null;
      if (!row.lastUsedAt || current.getTime() - row.lastUsedAt.getTime() >= LAST_USED_TOUCH_INTERVAL_MS) {
        void store.touchTokenLastUsed(row.id, current).catch(() => {});
      }
      return { sub: row.userId };
    },

    async listUserConnections(userId: string) {
      const connections = await store.listActiveUserConnections(userId, now());
      return { connections };
    },

    async revokeUserConnection(userId: string, familyId: string) {
      const count = await store.revokeTokenFamily(familyId, now(), userId);
      if (count === 0) {
        throw new McpOAuthError(404, 'not_found', 'Không tìm thấy kết nối hoặc kết nối đã được thu hồi.');
      }
      return { success: true };
    }
  };
}

export type McpOAuthService = ReturnType<typeof createMcpOAuthService>;

export const mcpOAuthService = createMcpOAuthService();

export const resolveOAuthAccessToken = (rawToken: string) => mcpOAuthService.resolveOAuthAccessToken(rawToken);
