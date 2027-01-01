import { describe, test, expect, beforeEach } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  getClientIp,
  hashIp,
  extractFingerprint,
  assertWithinRateLimit,
  RateLimitError,
  type Fingerprint
} from '@/modules/confession/confession.tracking';
import { RATE_LIMIT } from '@/modules/confession/confession.constants';
import { dbState, loggerMock, resetAllMocks } from './_mocks';

beforeEach(resetAllMocks);

const req = (headers: Record<string, string> = {}) => new Request('http://localhost/', { headers });

describe('getClientIp', () => {
  test('uses the first x-forwarded-for hop', () => {
    expect(getClientIp(req({ 'x-forwarded-for': '1.1.1.1, 2.2.2.2' }))).toBe('1.1.1.1');
  });

  test('falls through to x-real-ip when xff first hop is blank', () => {
    expect(getClientIp(req({ 'x-forwarded-for': ' , 9.9.9.9', 'x-real-ip': '8.8.8.8' }))).toBe('8.8.8.8');
  });

  test('uses x-real-ip when no xff', () => {
    expect(getClientIp(req({ 'x-real-ip': '8.8.8.8' }))).toBe('8.8.8.8');
  });

  test("returns 'unknown' when nothing is present", () => {
    expect(getClientIp(req())).toBe('unknown');
  });
});

describe('hashIp', () => {
  test('is a deterministic salted sha256', () => {
    const expected = createHash('sha256').update('1.2.3.4test-salt').digest('hex');
    expect(hashIp('1.2.3.4')).toBe(expected);
  });

  test('differs by input', () => {
    expect(hashIp('a')).not.toBe(hashIp('b'));
  });
});

describe('extractFingerprint', () => {
  test('prefers the body visitorId (trimmed)', () => {
    const fp = extractFingerprint(req({ 'user-agent': 'UA' }), '  visitor-1  ');
    expect(fp.visitorId).toBe('visitor-1');
    expect(fp.userAgent).toBe('UA');
    expect(fp.ipHash).toBe(hashIp('unknown'));
  });

  test('falls back to the x-visitor-id header', () => {
    const fp = extractFingerprint(req({ 'x-visitor-id': 'hdr-visitor' }));
    expect(fp.visitorId).toBe('hdr-visitor');
    expect(fp.userAgent).toBeNull();
  });

  test('visitorId is null when absent', () => {
    const fp = extractFingerprint(req());
    expect(fp.visitorId).toBeNull();
  });
});

describe('assertWithinRateLimit', () => {
  const withVisitor: Fingerprint = { visitorId: 'v1', ipHash: 'h1', userAgent: null };
  const ipOnly: Fingerprint = { visitorId: null, ipHash: 'h1', userAgent: null };

  test('resolves under the limit (visitorId branch)', async () => {
    dbState.selectRows = [{ count: RATE_LIMIT.max - 1 }];
    await expect(assertWithinRateLimit(withVisitor)).resolves.toBeUndefined();
  });

  test('resolves under the limit (ip-only branch)', async () => {
    dbState.selectRows = [{ count: 0 }];
    await expect(assertWithinRateLimit(ipOnly)).resolves.toBeUndefined();
  });

  test('treats a missing count row as zero', async () => {
    dbState.selectRows = [];
    await expect(assertWithinRateLimit(ipOnly)).resolves.toBeUndefined();
  });

  test('throws RateLimitError at the cap', async () => {
    dbState.selectRows = [{ count: RATE_LIMIT.max }];
    await expect(assertWithinRateLimit(withVisitor)).rejects.toBeInstanceOf(RateLimitError);
    expect(loggerMock.info).toHaveBeenCalledWith('cfs.submit.rate_limited visitor=%s count=%s', 'v1', RATE_LIMIT.max);
  });

  test('RateLimitError carries the window as retryAfterMs', () => {
    const err = new RateLimitError(1234);
    expect(err.retryAfterMs).toBe(1234);
    expect(err.name).toBe('RateLimitError');
  });
});
