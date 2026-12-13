import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const MCP_OAUTH_SCOPE = 'mcp:tools';
export const SUPPORTED_SCOPES = [MCP_OAUTH_SCOPE] as const;

export const AUTH_REQUEST_TTL_MS = 10 * 60 * 1000;
export const AUTH_CODE_TTL_MS = 60 * 1000;
export const ACCESS_TOKEN_TTL_SECONDS = 3600;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;
export const LAST_USED_TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export const ACCESS_TOKEN_PREFIX = 'bas_oat_';
export const REFRESH_TOKEN_PREFIX = 'bas_ort_';
export const AUTH_CODE_PREFIX = 'bas_oac_';
export const CLIENT_ID_PREFIX = 'bas_cid_';
export const CLIENT_SECRET_PREFIX = 'bas_cs_';
export const AUTH_REQUEST_PREFIX = 'req_';

const BLOCKED_SCHEMES = new Set(['javascript:', 'data:', 'vbscript:', 'file:', 'blob:', 'about:']);
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const PKCE_VERIFIER_PATTERN = /^[A-Za-z0-9\-._~]{43,128}$/;
const PKCE_CHALLENGE_PATTERN = /^[A-Za-z0-9\-_]{43,128}$/;
const CUSTOM_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:$/;

/** Resolve the authorization server issuer URL from env or incoming request origin. */
export function getIssuerUrl(request?: Request): string {
  const configured = process.env.BETTER_AUTH_URL?.trim().replace(/\/+$/, '');
  if (configured) return configured;
  if (request) return new URL(request.url).origin;
  return 'http://localhost:3344';
}

/** Resolve the canonical MCP resource URL advertised in RFC 9728 metadata. */
export function getResourceUrl(request?: Request): string {
  return `${getIssuerUrl(request)}/mcp`;
}

/** Resolve the RFC 9728 protected resource metadata endpoint URL for WWW-Authenticate headers. */
export function getProtectedResourceMetadataUrl(request?: Request): string {
  return `${getIssuerUrl(request)}/.well-known/oauth-protected-resource/mcp`;
}

/** Resolve the Dashboard SPA origin hosting the interactive login and consent screen. */
export function getDashboardOrigin(): string {
  return process.env.DASHBOARD_URL?.trim().replace(/\/+$/, '') || 'http://localhost:5235';
}

/** Generate a cryptographically random opaque token with a human-identifiable prefix. */
export function generateOpaqueToken(prefix: string, bytes = 32): string {
  return `${prefix}${randomBytes(bytes).toString('base64url')}`;
}

/** Compute lowercase hex SHA-256 digest for storing tokens, codes, and client secrets at rest. */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Constant-time equality comparison for fixed-format digests or verifiers. */
export function safeEqualStrings(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Verify a PKCE S256 code_verifier against the stored code_challenge. */
export function verifyPkceS256(codeVerifier: string, codeChallenge: string): boolean {
  if (!PKCE_VERIFIER_PATTERN.test(codeVerifier) || !PKCE_CHALLENGE_PATTERN.test(codeChallenge)) return false;
  const computed = createHash('sha256').update(codeVerifier).digest('base64url');
  return safeEqualStrings(computed, codeChallenge);
}

/** Validate a PKCE S256 challenge string format before storing an authorization request. */
export function isValidPkceChallenge(codeChallenge: string): boolean {
  return PKCE_CHALLENGE_PATTERN.test(codeChallenge);
}

function parseUrlSafely(raw: string): URL | null {
  if (!raw || raw.length > 2048) return null;
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

/** Validate OAuth redirect URIs: HTTPS, http loopback, or custom native app schemes without fragments. */
export function isAllowedRedirectUri(raw: string): boolean {
  if (!raw || raw.length > 2048 || raw.includes('#')) return false;
  const url = parseUrlSafely(raw);
  if (!url) return false;
  const protocol = url.protocol.toLowerCase();
  if (BLOCKED_SCHEMES.has(protocol)) return false;
  if (protocol === 'https:') return url.hostname.length > 0;
  if (protocol === 'http:') return isLoopbackHost(url.hostname);
  if (!CUSTOM_SCHEME_PATTERN.test(protocol)) return false;
  return url.hostname.length > 0 || (url.pathname.length > 0 && url.pathname !== '/');
}

/** Match an authorize redirect_uri against registered URIs, allowing RFC 8252 §7.3 loopback port variation. */
export function matchesRegisteredRedirectUri(registeredUris: readonly string[], requestedUri: string): boolean {
  if (!isAllowedRedirectUri(requestedUri)) return false;
  if (registeredUris.includes(requestedUri)) return true;
  const requested = parseUrlSafely(requestedUri);
  if (!requested || requested.protocol !== 'http:' || !isLoopbackHost(requested.hostname)) return false;
  return registeredUris.some((candidate) => {
    const registered = parseUrlSafely(candidate);
    return (
      registered !== null &&
      registered.protocol === 'http:' &&
      isLoopbackHost(registered.hostname) &&
      registered.hostname.toLowerCase() === requested.hostname.toLowerCase() &&
      registered.pathname === requested.pathname &&
      registered.search === requested.search
    );
  });
}

/** Validate informational client URIs (client_uri / logo_uri) to https or loopback http. */
export function isValidClientInfoUri(raw: string): boolean {
  if (raw.includes('#')) return false;
  const url = parseUrlSafely(raw);
  if (!url) return false;
  const protocol = url.protocol.toLowerCase();
  if (protocol === 'https:') return url.hostname.length > 0;
  if (protocol === 'http:') return isLoopbackHost(url.hostname);
  return false;
}

/** Validate RFC 8707 resource indicators against this MCP server and issuer URL. */
export function isAllowedResource(resource: string | undefined, issuerUrl: string): boolean {
  if (!resource) return true;
  const parsed = parseUrlSafely(resource);
  if (!parsed || parsed.hash || parsed.search) return false;
  const normalized = parsed.href.replace(/\/+$/, '');
  const baseIssuer = issuerUrl.replace(/\/+$/, '');
  return normalized === `${baseIssuer}/mcp` || normalized === baseIssuer;
}

/** Build the RFC 9728 OAuth Protected Resource Metadata payload for /mcp. */
export function buildProtectedResourceMetadata(request?: Request) {
  return {
    resource: getResourceUrl(request),
    authorization_servers: [getIssuerUrl(request)],
    scopes_supported: [...SUPPORTED_SCOPES],
    bearer_methods_supported: ['header'],
    resource_name: 'BAS Dashboard MCP'
  };
}

/** Build the RFC 8414 OAuth 2.0 Authorization Server Metadata payload. */
export function buildAuthorizationServerMetadata(request?: Request) {
  const issuer = getIssuerUrl(request);
  return {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    registration_endpoint: `${issuer}/oauth/register`,
    revocation_endpoint: `${issuer}/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: [...SUPPORTED_SCOPES],
    client_id_metadata_document_supported: false
  };
}

/** Build OIDC discovery fallback metadata reusing the OAuth endpoints and Better Auth JWKS. */
export function buildOpenIdMetadata(request?: Request) {
  const issuer = getIssuerUrl(request);
  return {
    ...buildAuthorizationServerMetadata(request),
    jwks_uri: `${issuer}/api/auth/jwks`,
    subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['EdDSA', 'RS256']
  };
}
