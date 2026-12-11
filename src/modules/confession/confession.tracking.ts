import { createHash } from 'node:crypto';
import { and, eq, gte, or, sql } from 'drizzle-orm';
import db from '@/lib/db/orm';
import logger from '@/configs/logger.config';
import { confessions } from '@/lib/db/schema/main-schema';
import { RATE_LIMIT } from './confession.constants';

const IP_HASH_SALT = process.env.IP_HASH_SALT || 'confession-ip-salt';

/**
 * Best-effort client IP. Behind a proxy we trust the first hop of
 * `x-forwarded-for`; fall back to `x-real-ip`. `Bun.serve` exposes the socket
 * address via `server.requestIP`, but at this layer we only have the Request,
 * so headers are the reliable source.
 */
export const getClientIp = (request: Request): string => {
  const xff = request.headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }
  return request.headers.get('x-real-ip')?.trim() || 'unknown';
};

/** One-way hash so raw IPs are never stored — keeps tracking anonymous-at-rest. */
export const hashIp = (ip: string): string => createHash('sha256').update(`${ip}${IP_HASH_SALT}`).digest('hex');

export interface Fingerprint {
  visitorId: string | null;
  ipHash: string;
  userAgent: string | null;
}

/**
 * Build the anonymous fingerprint for a request. `visitorId` comes from
 * FingerprintJS on the client (request body or `x-visitor-id` header).
 */
export const extractFingerprint = (request: Request, bodyVisitorId?: string): Fingerprint => {
  const visitorId = bodyVisitorId?.trim() || request.headers.get('x-visitor-id')?.trim() || null;
  return {
    visitorId,
    ipHash: hashIp(getClientIp(request)),
    userAgent: request.headers.get('user-agent')
  };
};

export class RateLimitError extends Error {
  constructor(public retryAfterMs: number) {
    super('Rate limit exceeded');
    this.name = 'RateLimitError';
  }
}

/**
 * DB-backed rate limit: count this visitor's / ip's posts inside the window.
 * Cheap thanks to the visitor_id and ip_hash indexes. Throws RateLimitError
 * when the cap is reached. Swap for `Bun.redis` later if volume demands it.
 */
export const assertWithinRateLimit = async (fp: Fingerprint): Promise<void> => {
  const windowStart = new Date(Date.now() - RATE_LIMIT.windowMs);

  const identityMatch = fp.visitorId
    ? or(eq(confessions.visitorId, fp.visitorId), eq(confessions.ipHash, fp.ipHash))
    : eq(confessions.ipHash, fp.ipHash);

  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(confessions)
    .where(and(gte(confessions.createdAt, windowStart), identityMatch));

  if ((row?.count ?? 0) >= RATE_LIMIT.max) {
    logger.info('cfs.submit.rate_limited visitor=%s count=%s', fp.visitorId ?? 'none', row?.count ?? 0);
    throw new RateLimitError(RATE_LIMIT.windowMs);
  }
};
