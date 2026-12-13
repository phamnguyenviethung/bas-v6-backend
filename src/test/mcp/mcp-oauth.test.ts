import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import {
  discoverOAuthServerInfo,
  exchangeAuthorization,
  extractWWWAuthenticateParams,
  refreshAuthorization,
  registerClient,
  startAuthorization
} from '@modelcontextprotocol/sdk/client/auth.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Elysia } from 'elysia';
import { createAccessGuards } from '@/lib/access-guards';
import type { ResolvedSession } from '@/lib/session-resolver';
import { createMcpModule } from '@/modules/mcp/mcp.module';
import { createMcpOAuthModules } from '@/modules/mcp-oauth/mcp-oauth.module';
import { createMcpOAuthService } from '@/modules/mcp-oauth/mcp-oauth.service';
import type {
  McpOAuthStore,
  McpOauthAuthRequestRow,
  McpOauthClientRow,
  McpOauthCodeRow,
  McpOauthTokenRow
} from '@/modules/mcp-oauth/mcp-oauth.store';

function createMemoryOAuthStore(): McpOAuthStore {
  const clients = new Map<string, McpOauthClientRow>();
  const requests = new Map<string, McpOauthAuthRequestRow>();
  const codes = new Map<string, McpOauthCodeRow>();
  const tokens = new Map<string, McpOauthTokenRow>();

  return {
    async createClient(row) {
      const now = new Date();
      const saved: McpOauthClientRow = {
        clientId: row.clientId,
        clientSecretHash: row.clientSecretHash ?? null,
        clientName: row.clientName,
        clientUri: row.clientUri ?? null,
        logoUri: row.logoUri ?? null,
        redirectUris: [...row.redirectUris],
        grantTypes: [...row.grantTypes],
        responseTypes: [...row.responseTypes],
        tokenEndpointAuthMethod: row.tokenEndpointAuthMethod ?? 'none',
        scope: row.scope ?? 'mcp:tools',
        createdAt: now,
        updatedAt: now
      };
      clients.set(saved.clientId, saved);
      return saved;
    },
    async findClient(clientId) {
      return clients.get(clientId) ?? null;
    },
    async createAuthRequest(row) {
      const saved: McpOauthAuthRequestRow = {
        id: row.id,
        clientId: row.clientId,
        redirectUri: row.redirectUri,
        codeChallenge: row.codeChallenge,
        codeChallengeMethod: row.codeChallengeMethod ?? 'S256',
        scope: row.scope ?? 'mcp:tools',
        state: row.state ?? null,
        resource: row.resource ?? null,
        expiresAt: row.expiresAt,
        consumedAt: null,
        createdAt: new Date()
      };
      requests.set(saved.id, saved);
      return saved;
    },
    async findAuthRequestWithClient(requestId) {
      const request = requests.get(requestId);
      if (!request) return null;
      const client = clients.get(request.clientId);
      if (!client) return null;
      return { request, client };
    },
    async consumeAuthRequest(requestId, now) {
      const row = requests.get(requestId);
      if (!row || row.consumedAt || row.expiresAt <= now) return null;
      row.consumedAt = now;
      return row;
    },
    async createCode(row) {
      codes.set(row.codeHash, {
        codeHash: row.codeHash,
        clientId: row.clientId,
        userId: row.userId,
        redirectUri: row.redirectUri,
        codeChallenge: row.codeChallenge,
        codeChallengeMethod: row.codeChallengeMethod ?? 'S256',
        scope: row.scope ?? 'mcp:tools',
        resource: row.resource ?? null,
        expiresAt: row.expiresAt,
        consumedAt: null,
        createdAt: new Date()
      });
    },
    async findCode(codeHash) {
      return codes.get(codeHash) ?? null;
    },
    async consumeCode(codeHash, now) {
      const row = codes.get(codeHash);
      if (!row || row.consumedAt) return null;
      row.consumedAt = now;
      return row;
    },
    async createToken(row) {
      tokens.set(row.id, {
        id: row.id,
        familyId: row.familyId,
        clientId: row.clientId,
        userId: row.userId,
        accessTokenHash: row.accessTokenHash,
        refreshTokenHash: row.refreshTokenHash,
        scope: row.scope ?? 'mcp:tools',
        resource: row.resource ?? null,
        accessExpiresAt: row.accessExpiresAt,
        refreshExpiresAt: row.refreshExpiresAt,
        lastUsedAt: null,
        rotatedAt: null,
        revokedAt: null,
        createdAt: new Date()
      });
    },
    async findTokenByAccessHash(hash) {
      return [...tokens.values()].find((t) => t.accessTokenHash === hash) ?? null;
    },
    async findTokenByRefreshHash(hash) {
      return [...tokens.values()].find((t) => t.refreshTokenHash === hash) ?? null;
    },
    async findTokenByAnyHash(hash) {
      return [...tokens.values()].find((t) => t.accessTokenHash === hash || t.refreshTokenHash === hash) ?? null;
    },
    async rotateToken(oldId, now, nextRow) {
      const existing = tokens.get(oldId);
      if (!existing || existing.rotatedAt || existing.revokedAt) return false;
      existing.rotatedAt = now;
      await this.createToken(nextRow);
      return true;
    },
    async touchTokenLastUsed(id, now) {
      const row = tokens.get(id);
      if (row) row.lastUsedAt = now;
    },
    async revokeTokenFamily(familyId, now, userId) {
      let count = 0;
      for (const row of tokens.values()) {
        if (row.familyId === familyId && !row.revokedAt && (!userId || row.userId === userId)) {
          row.revokedAt = now;
          count++;
        }
      }
      return count;
    },
    async revokeClientUserTokens(clientId, userId, now) {
      for (const row of tokens.values()) {
        if (row.clientId === clientId && row.userId === userId && !row.revokedAt) {
          row.revokedAt = now;
        }
      }
    },
    async listActiveUserConnections(userId, now) {
      return [...tokens.values()]
        .filter((t) => t.userId === userId && !t.rotatedAt && !t.revokedAt && t.refreshExpiresAt > now)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map((t) => {
          const client = clients.get(t.clientId)!;
          return {
            id: t.familyId,
            clientId: client.clientId,
            clientName: client.clientName,
            clientUri: client.clientUri,
            scope: t.scope,
            createdAt: t.createdAt,
            lastUsedAt: t.lastUsedAt,
            expiresAt: t.refreshExpiresAt
          };
        });
    }
  };
}

function setupHarness(options?: { registrationRateLimit?: { max: number; windowMs: number } | false }) {
  let currentNow = new Date('2026-12-13T08:00:00Z');
  const staffMap = new Map<string, ResolvedSession>([
    [
      'staff-1',
      {
        sub: 'staff-1',
        roles: ['staff'],
        permissions: ['confessions:read', 'confessions:manage'],
        isSuperAdmin: false,
        onboardingCompleted: true
      }
    ],
    [
      'staff-2',
      {
        sub: 'staff-2',
        roles: ['staff'],
        permissions: ['confessions:read'],
        isSuperAdmin: false,
        onboardingCompleted: true
      }
    ]
  ]);

  const service = createMcpOAuthService({
    store: createMemoryOAuthStore(),
    staffAccess: async (userId) => staffMap.get(userId) ?? null,
    now: () => currentNow,
    registrationRateLimit: options?.registrationRateLimit ?? false
  });

  const resolveTestSession = async (request: Request): Promise<ResolvedSession | null> => {
    const cookieUser = request.headers.get('x-test-user');
    if (cookieUser) return staffMap.get(cookieUser) ?? null;
    const authHeader = request.headers.get('authorization');
    if (authHeader?.startsWith('Bearer ')) {
      const resolved = await service.resolveOAuthAccessToken(authHeader.slice(7).trim());
      if (resolved) return staffMap.get(resolved.sub) ?? null;
    }
    return null;
  };

  const guards = createAccessGuards(resolveTestSession);
  const { publicModule, apiModule } = createMcpOAuthModules(service, () => guards.authenticated());
  const mcp = createMcpModule(resolveTestSession);

  const testApp = new Elysia()
    .use(publicModule)
    .use(mcp)
    .group('/api', (g) => g.use(apiModule));

  const fetchApp = ((input: Request | URL | string, init?: RequestInit) =>
    testApp.handle(input instanceof Request ? input : new Request(String(input), init))) as typeof fetch;

  return {
    app: testApp,
    fetchApp,
    service,
    staffMap,
    advanceSeconds(seconds: number) {
      currentNow = new Date(currentNow.getTime() + seconds * 1000);
    }
  };
}

const savedIssuer = process.env.BETTER_AUTH_URL;
const savedDashboard = process.env.DASHBOARD_URL;

beforeEach(() => {
  delete process.env.BETTER_AUTH_URL;
  process.env.DASHBOARD_URL = 'https://dashboard.bas.test';
});

afterEach(() => {
  if (savedIssuer === undefined) delete process.env.BETTER_AUTH_URL;
  else process.env.BETTER_AUTH_URL = savedIssuer;
  if (savedDashboard === undefined) delete process.env.DASHBOARD_URL;
  else process.env.DASHBOARD_URL = savedDashboard;
});

test('full MCP SDK OAuth 2.1 flow: discovery -> DCR -> authorize -> approve -> token -> MCP -> refresh', async () => {
  const { app, fetchApp, advanceSeconds } = setupHarness();
  const serverUrl = 'http://localhost/mcp';

  // 1. Unauthenticated /mcp call yields 401 + RFC 9728 WWW-Authenticate
  const initialRes = await fetchApp(serverUrl, { method: 'POST', body: '{}' });
  expect(initialRes.status).toBe(401);
  const wwwParams = extractWWWAuthenticateParams(initialRes);
  expect(wwwParams.resourceMetadataUrl?.toString()).toBe('http://localhost/.well-known/oauth-protected-resource/mcp');
  expect(wwwParams.scope).toBe('mcp:tools');

  // 2. Discover OAuth Protected Resource + Authorization Server Metadata via MCP SDK
  const serverInfo = await discoverOAuthServerInfo(serverUrl, {
    resourceMetadataUrl: wwwParams.resourceMetadataUrl,
    fetchFn: fetchApp
  });
  expect(serverInfo.authorizationServerUrl).toBe('http://localhost');
  expect(serverInfo.resourceMetadata?.resource).toBe('http://localhost/mcp');
  expect(serverInfo.authorizationServerMetadata?.registration_endpoint).toBe('http://localhost/oauth/register');
  expect(serverInfo.authorizationServerMetadata?.client_id_metadata_document_supported).toBe(false);

  // 3. Dynamic Client Registration (RFC 7591) via MCP SDK
  const redirectUri = 'http://127.0.0.1:41234/callback';
  const clientInfo = await registerClient(serverInfo.authorizationServerUrl, {
    metadata: serverInfo.authorizationServerMetadata,
    clientMetadata: {
      client_name: 'Claude Desktop Test',
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code']
    },
    scope: 'mcp:tools',
    fetchFn: fetchApp
  });
  expect(clientInfo.client_id).toStartWith('bas_cid_');
  expect(clientInfo.client_secret).toBeUndefined();

  // 4. Start Authorization (PKCE S256)
  const { authorizationUrl, codeVerifier } = await startAuthorization(serverInfo.authorizationServerUrl, {
    metadata: serverInfo.authorizationServerMetadata,
    clientInformation: clientInfo,
    redirectUrl: redirectUri,
    scope: 'mcp:tools',
    state: 'random-state-123',
    resource: serverInfo.resourceMetadata!.resource
  });

  const authorizeRes = await app.handle(new Request(authorizationUrl.toString()));
  expect(authorizeRes.status).toBe(302);
  const dashboardUrl = new URL(authorizeRes.headers.get('location')!);
  expect(dashboardUrl.origin).toBe('https://dashboard.bas.test');
  expect(dashboardUrl.pathname).toBe('/oauth/authorize');
  const requestId = dashboardUrl.searchParams.get('request')!;
  expect(requestId).toStartWith('req_');

  // 5. Dashboard fetches request details & approves on behalf of staff-1
  const detailsRes = await app.handle(
    new Request(`http://localhost/api/mcp-oauth/requests/${requestId}`, {
      headers: { 'x-test-user': 'staff-1' }
    })
  );
  expect(detailsRes.status).toBe(200);
  const details = (await detailsRes.json()) as { clientName: string; redirectUri: string; scope: string };
  expect(details.clientName).toBe('Claude Desktop Test');
  expect(details.redirectUri).toBe(redirectUri);

  const approveRes = await app.handle(
    new Request(`http://localhost/api/mcp-oauth/requests/${requestId}/approve`, {
      method: 'POST',
      headers: { 'x-test-user': 'staff-1' }
    })
  );
  expect(approveRes.status).toBe(200);
  const { redirectUrl } = (await approveRes.json()) as { redirectUrl: string };
  const callbackUrl = new URL(redirectUrl);
  expect(callbackUrl.origin).toBe('http://127.0.0.1:41234');
  expect(callbackUrl.searchParams.get('state')).toBe('random-state-123');
  const code = callbackUrl.searchParams.get('code')!;
  expect(code).toStartWith('bas_oac_');

  // 6. Exchange Authorization Code for Tokens via MCP SDK
  const tokens = await exchangeAuthorization(serverInfo.authorizationServerUrl, {
    metadata: serverInfo.authorizationServerMetadata,
    clientInformation: clientInfo,
    authorizationCode: code,
    codeVerifier,
    redirectUri,
    resource: serverInfo.resourceMetadata!.resource,
    fetchFn: fetchApp
  });
  expect(tokens.access_token).toStartWith('bas_oat_');
  expect(tokens.refresh_token).toStartWith('bas_ort_');
  expect(tokens.expires_in).toBe(3600);

  // 7. Connect real MCP Client with Bearer access_token
  const mcpClient = new Client({ name: 'test-oauth-client', version: '1.0.0' });
  await mcpClient.connect(
    new StreamableHTTPClientTransport(new URL(serverUrl), {
      requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } },
      fetch: fetchApp
    })
  );
  const tools = await mcpClient.listTools();
  expect(tools.tools.map((t) => t.name)).toContain('get_moderation_summary');
  await mcpClient.close();

  // 8. Refresh token rotation
  advanceSeconds(120);
  const refreshed = await refreshAuthorization(serverInfo.authorizationServerUrl, {
    metadata: serverInfo.authorizationServerMetadata,
    clientInformation: clientInfo,
    refreshToken: tokens.refresh_token!,
    resource: serverInfo.resourceMetadata!.resource,
    fetchFn: fetchApp
  });
  expect(refreshed.access_token).not.toBe(tokens.access_token);
  expect(refreshed.refresh_token).not.toBe(tokens.refresh_token);

  // Old rotated access token is rejected immediately
  const staleRes = await fetchApp(serverUrl, {
    method: 'POST',
    headers: { authorization: `Bearer ${tokens.access_token}` },
    body: '{}'
  });
  expect(staleRes.status).toBe(401);

  // New access token works
  const mcpClient2 = new Client({ name: 'test-oauth-client-2', version: '1.0.0' });
  await mcpClient2.connect(
    new StreamableHTTPClientTransport(new URL(serverUrl), {
      requestInit: { headers: { authorization: `Bearer ${refreshed.access_token}` } },
      fetch: fetchApp
    })
  );
  expect((await mcpClient2.listTools()).tools.length).toBeGreaterThan(0);
  await mcpClient2.close();
});

test('supports confidential clients with HTTP Basic and POST credentials', async () => {
  const { app, fetchApp } = setupHarness();
  const metadata = (await (await fetchApp('http://localhost/.well-known/oauth-authorization-server')).json()) as any;

  for (const method of ['client_secret_basic', 'client_secret_post'] as const) {
    const redirectUri = 'https://claude.ai/api/mcp/auth_callback';
    const clientInfo = await registerClient('http://localhost', {
      metadata,
      clientMetadata: {
        client_name: `Confidential ${method}`,
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: method
      },
      fetchFn: fetchApp
    });
    expect(clientInfo.client_secret).toStartWith('bas_cs_');

    const { authorizationUrl, codeVerifier } = await startAuthorization('http://localhost', {
      metadata,
      clientInformation: clientInfo,
      redirectUrl: redirectUri
    });
    const reqId = new URL(
      (await app.handle(new Request(authorizationUrl.toString()))).headers.get('location')!
    ).searchParams.get('request')!;
    const { redirectUrl } = (await (
      await app.handle(
        new Request(`http://localhost/api/mcp-oauth/requests/${reqId}/approve`, {
          method: 'POST',
          headers: { 'x-test-user': 'staff-1' }
        })
      )
    ).json()) as { redirectUrl: string };
    const code = new URL(redirectUrl).searchParams.get('code')!;

    const tokens = await exchangeAuthorization('http://localhost', {
      metadata,
      clientInformation: clientInfo,
      authorizationCode: code,
      codeVerifier,
      redirectUri,
      fetchFn: fetchApp
    });
    expect(tokens.access_token).toStartWith('bas_oat_');
  }
});

test('enforces redirect_uri allowlist, loopback ports, and avoids open redirects', async () => {
  const { app } = setupHarness();

  // DCR rejects unsafe redirect URIs
  for (const badUri of [
    'javascript:alert(1)',
    'data:text/html,hi',
    'http://evil.example/cb',
    'https://ok.test/cb#frag'
  ]) {
    const res = await app.handle(
      new Request('http://localhost/oauth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ redirect_uris: [badUri] })
      })
    );
    expect(res.status).toBe(400);
  }

  // Register valid loopback + custom native scheme
  const regRes = await app.handle(
    new Request('http://localhost/oauth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Cursor',
        redirect_uris: ['http://127.0.0.1/callback', 'cursor://anysphere.cursor-retrieval/oauth/callback']
      })
    })
  );
  expect(regRes.status).toBe(201);
  const client = (await regRes.json()) as { client_id: string };

  // Unregistered redirect_uri MUST NOT redirect to attacker URL
  const evilAuth = await app.handle(
    new Request(
      `http://localhost/oauth/authorize?response_type=code&client_id=${client.client_id}&redirect_uri=${encodeURIComponent('https://evil.example/steal')}&code_challenge=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&code_challenge_method=S256`
    )
  );
  expect(evilAuth.status).toBe(302);
  const evilLoc = new URL(evilAuth.headers.get('location')!);
  expect(evilLoc.origin).toBe('https://dashboard.bas.test');
  expect(evilLoc.searchParams.get('error')).toBe('invalid_request');

  // Loopback port flexibility (RFC 8252 §7.3) succeeds
  const loopbackAuth = await app.handle(
    new Request(
      `http://localhost/oauth/authorize?response_type=code&client_id=${client.client_id}&redirect_uri=${encodeURIComponent('http://127.0.0.1:59999/callback')}&code_challenge=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&code_challenge_method=S256`
    )
  );
  expect(loopbackAuth.status).toBe(302);
  expect(new URL(loopbackAuth.headers.get('location')!).searchParams.get('request')).toStartWith('req_');

  // Custom native scheme succeeds
  const cursorAuth = await app.handle(
    new Request(
      `http://localhost/oauth/authorize?response_type=code&client_id=${client.client_id}&redirect_uri=${encodeURIComponent('cursor://anysphere.cursor-retrieval/oauth/callback')}&code_challenge=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&code_challenge_method=S256`
    )
  );
  expect(cursorAuth.status).toBe(302);
  expect(new URL(cursorAuth.headers.get('location')!).searchParams.get('request')).toStartWith('req_');

  // Verified client with unsupported scope redirects error to client's redirect_uri
  const badScope = await app.handle(
    new Request(
      `http://localhost/oauth/authorize?response_type=code&client_id=${client.client_id}&redirect_uri=${encodeURIComponent('http://127.0.0.1:59999/callback')}&code_challenge=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&code_challenge_method=S256&scope=admin:all&state=s1`
    )
  );
  expect(badScope.status).toBe(302);
  const badScopeLoc = new URL(badScope.headers.get('location')!);
  expect(badScopeLoc.origin).toBe('http://127.0.0.1:59999');
  expect(badScopeLoc.searchParams.get('error')).toBe('invalid_scope');
  expect(badScopeLoc.searchParams.get('state')).toBe('s1');
});

test('prevents PKCE bypass, code replay, refresh token reuse, expired tokens, and inactive staff', async () => {
  const { app, fetchApp, staffMap, advanceSeconds } = setupHarness();
  const metadata = (await (await fetchApp('http://localhost/.well-known/oauth-authorization-server')).json()) as any;
  const redirectUri = 'http://localhost:6274/oauth/callback';
  const clientInfo = await registerClient('http://localhost', {
    metadata,
    clientMetadata: { client_name: 'Inspector', redirect_uris: [redirectUri], token_endpoint_auth_method: 'none' },
    fetchFn: fetchApp
  });

  async function obtainCode(userId = 'staff-1') {
    const { authorizationUrl, codeVerifier } = await startAuthorization('http://localhost', {
      metadata,
      clientInformation: clientInfo,
      redirectUrl: redirectUri,
      state: 'st'
    });
    const reqId = new URL(
      (await app.handle(new Request(authorizationUrl.toString()))).headers.get('location')!
    ).searchParams.get('request')!;
    const approve = await app.handle(
      new Request(`http://localhost/api/mcp-oauth/requests/${reqId}/approve`, {
        method: 'POST',
        headers: { 'x-test-user': userId }
      })
    );
    const { redirectUrl } = (await approve.json()) as { redirectUrl: string };
    return { code: new URL(redirectUrl).searchParams.get('code')!, codeVerifier };
  }

  // Wrong PKCE verifier rejected
  const first = await obtainCode();
  const wrongPkce = await app.handle(
    new Request('http://localhost/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: first.code,
        redirect_uri: redirectUri,
        client_id: clientInfo.client_id,
        code_verifier: 'wrong-verifier-that-is-at-least-forty-three-characters-long'
      })
    })
  );
  expect(wrongPkce.status).toBe(400);
  expect(((await wrongPkce.json()) as { error: string }).error).toBe('invalid_grant');

  // Replaying an already-consumed code revokes issued tokens
  const second = await obtainCode();
  const initialTokens = await exchangeAuthorization('http://localhost', {
    metadata,
    clientInformation: clientInfo,
    authorizationCode: second.code,
    codeVerifier: second.codeVerifier,
    redirectUri,
    fetchFn: fetchApp
  });
  expect(
    (
      await fetchApp('http://localhost/mcp', {
        method: 'POST',
        headers: { authorization: `Bearer ${initialTokens.access_token}` },
        body: '{}'
      })
    ).status
  ).not.toBe(401);

  await expect(
    exchangeAuthorization('http://localhost', {
      metadata,
      clientInformation: clientInfo,
      authorizationCode: second.code,
      codeVerifier: second.codeVerifier,
      redirectUri,
      fetchFn: fetchApp
    })
  ).rejects.toThrow();

  expect(
    (
      await fetchApp('http://localhost/mcp', {
        method: 'POST',
        headers: { authorization: `Bearer ${initialTokens.access_token}` },
        body: '{}'
      })
    ).status
  ).toBe(401);

  // Refresh token reuse detection revokes entire family
  const third = await obtainCode();
  const t1 = await exchangeAuthorization('http://localhost', {
    metadata,
    clientInformation: clientInfo,
    authorizationCode: third.code,
    codeVerifier: third.codeVerifier,
    redirectUri,
    fetchFn: fetchApp
  });
  const t2 = await refreshAuthorization('http://localhost', {
    metadata,
    clientInformation: clientInfo,
    refreshToken: t1.refresh_token!,
    fetchFn: fetchApp
  });
  // Replay old t1.refresh_token -> must revoke t2 as well!
  await expect(
    refreshAuthorization('http://localhost', {
      metadata,
      clientInformation: clientInfo,
      refreshToken: t1.refresh_token!,
      fetchFn: fetchApp
    })
  ).rejects.toThrow();
  expect(
    (
      await fetchApp('http://localhost/mcp', {
        method: 'POST',
        headers: { authorization: `Bearer ${t2.access_token}` },
        body: '{}'
      })
    ).status
  ).toBe(401);

  // Live staff deactivation blocks access immediately
  const fourth = await obtainCode();
  const t3 = await exchangeAuthorization('http://localhost', {
    metadata,
    clientInformation: clientInfo,
    authorizationCode: fourth.code,
    codeVerifier: fourth.codeVerifier,
    redirectUri,
    fetchFn: fetchApp
  });
  staffMap.delete('staff-1');
  expect(
    (
      await fetchApp('http://localhost/mcp', {
        method: 'POST',
        headers: { authorization: `Bearer ${t3.access_token}` },
        body: '{}'
      })
    ).status
  ).toBe(401);
  await expect(
    refreshAuthorization('http://localhost', {
      metadata,
      clientInformation: clientInfo,
      refreshToken: t3.refresh_token!,
      fetchFn: fetchApp
    })
  ).rejects.toThrow();

  // Expired access token rejected after 3601s (staff-2)
  const fifth = await obtainCode('staff-2');
  const t4 = await exchangeAuthorization('http://localhost', {
    metadata,
    clientInformation: clientInfo,
    authorizationCode: fifth.code,
    codeVerifier: fifth.codeVerifier,
    redirectUri,
    fetchFn: fetchApp
  });
  advanceSeconds(3601);
  expect(
    (
      await fetchApp('http://localhost/mcp', {
        method: 'POST',
        headers: { authorization: `Bearer ${t4.access_token}` },
        body: '{}'
      })
    ).status
  ).toBe(401);
});

test('supports deny, RFC 7009 revoke, Dashboard connection management, and registration rate limiting', async () => {
  const { app, fetchApp } = setupHarness({ registrationRateLimit: { max: 2, windowMs: 60_000 } });
  const metadata = (await (await fetchApp('http://localhost/.well-known/oauth-authorization-server')).json()) as any;
  const redirectUri = 'http://localhost:6274/oauth/callback';

  const c1 = await registerClient('http://localhost', {
    metadata,
    clientMetadata: { client_name: 'App One', redirect_uris: [redirectUri], token_endpoint_auth_method: 'none' },
    fetchFn: fetchApp
  });
  await registerClient('http://localhost', {
    metadata,
    clientMetadata: { client_name: 'App Two', redirect_uris: [redirectUri], token_endpoint_auth_method: 'none' },
    fetchFn: fetchApp
  });
  // 3rd registration hits rate limit
  const rateLimited = await app.handle(
    new Request('http://localhost/oauth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: [redirectUri] })
    })
  );
  expect(rateLimited.status).toBe(429);

  // Deny flow
  const denyStart = await startAuthorization('http://localhost', {
    metadata,
    clientInformation: c1,
    redirectUrl: redirectUri,
    state: 'deny-state'
  });
  const denyReqId = new URL(
    (await app.handle(new Request(denyStart.authorizationUrl.toString()))).headers.get('location')!
  ).searchParams.get('request')!;
  const denyRes = await app.handle(
    new Request(`http://localhost/api/mcp-oauth/requests/${denyReqId}/deny`, {
      method: 'POST',
      headers: { 'x-test-user': 'staff-1' }
    })
  );
  expect(denyRes.status).toBe(200);
  const denyRedirect = new URL(((await denyRes.json()) as { redirectUrl: string }).redirectUrl);
  expect(denyRedirect.searchParams.get('error')).toBe('access_denied');
  expect(denyRedirect.searchParams.get('state')).toBe('deny-state');
  // Consumed request cannot be fetched again
  expect(
    (
      await app.handle(
        new Request(`http://localhost/api/mcp-oauth/requests/${denyReqId}`, {
          headers: { 'x-test-user': 'staff-1' }
        })
      )
    ).status
  ).toBe(410);

  // Approve -> list connections -> revoke from Dashboard API
  const okStart = await startAuthorization('http://localhost', {
    metadata,
    clientInformation: c1,
    redirectUrl: redirectUri
  });
  const okReqId = new URL(
    (await app.handle(new Request(okStart.authorizationUrl.toString()))).headers.get('location')!
  ).searchParams.get('request')!;
  const okApprove = (await (
    await app.handle(
      new Request(`http://localhost/api/mcp-oauth/requests/${okReqId}/approve`, {
        method: 'POST',
        headers: { 'x-test-user': 'staff-1' }
      })
    )
  ).json()) as { redirectUrl: string };
  const tokens = await exchangeAuthorization('http://localhost', {
    metadata,
    clientInformation: c1,
    authorizationCode: new URL(okApprove.redirectUrl).searchParams.get('code')!,
    codeVerifier: okStart.codeVerifier,
    redirectUri,
    fetchFn: fetchApp
  });

  const listRes = await app.handle(
    new Request('http://localhost/api/mcp-oauth/connections', { headers: { 'x-test-user': 'staff-1' } })
  );
  expect(listRes.status).toBe(200);
  const { connections } = (await listRes.json()) as { connections: Array<{ id: string; clientName: string }> };
  expect(connections).toHaveLength(1);
  expect(connections[0]!.clientName).toBe('App One');

  // staff-2 cannot revoke staff-1's connection
  const wrongUserDelete = await app.handle(
    new Request(`http://localhost/api/mcp-oauth/connections/${connections[0]!.id}`, {
      method: 'DELETE',
      headers: { 'x-test-user': 'staff-2' }
    })
  );
  expect(wrongUserDelete.status).toBe(404);

  // staff-1 revokes -> token immediately rejected
  const deleteRes = await app.handle(
    new Request(`http://localhost/api/mcp-oauth/connections/${connections[0]!.id}`, {
      method: 'DELETE',
      headers: { 'x-test-user': 'staff-1' }
    })
  );
  expect(deleteRes.status).toBe(200);
  expect(
    (
      await fetchApp('http://localhost/mcp', {
        method: 'POST',
        headers: { authorization: `Bearer ${tokens.access_token}` },
        body: '{}'
      })
    ).status
  ).toBe(401);

  // RFC 7009 revoke endpoint always returns 200
  const revokeRes = await app.handle(
    new Request('http://localhost/oauth/revoke', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: tokens.refresh_token!, client_id: c1.client_id })
    })
  );
  expect(revokeRes.status).toBe(200);
});

test('CORS allows browser MCP/OAuth clients without credentials while keeping /api strict', async () => {
  const { default: prodApp } = await import('@/app');

  for (const [method, path] of [
    ['OPTIONS', '/mcp'],
    ['POST', '/mcp'],
    ['GET', '/.well-known/oauth-protected-resource/mcp'],
    ['GET', '/.well-known/oauth-authorization-server'],
    ['GET', '/.well-known/openid-configuration'],
    ['OPTIONS', '/oauth/token']
  ] as const) {
    const res = await prodApp.handle(
      new Request(`http://localhost${path}`, {
        method,
        headers: { Origin: 'http://localhost:6274', 'Access-Control-Request-Method': 'POST' }
      })
    );
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('access-control-allow-credentials')).toBeNull();
    expect(res.headers.get('access-control-expose-headers')).toContain('WWW-Authenticate');
  }

  const evilApi = await prodApp.handle(
    new Request('http://localhost/api/staff/me', { headers: { Origin: 'http://evil.example' } })
  );
  expect(evilApi.headers.get('access-control-allow-origin')).toBeNull();

  const dashApi = await prodApp.handle(
    new Request('http://localhost/api/staff/me', { headers: { Origin: 'https://basconfession.net' } })
  );
  expect(dashApi.headers.get('access-control-allow-origin')).toBe('https://basconfession.net');
  expect(dashApi.headers.get('access-control-allow-credentials')).toBe('true');
});
