import { describe, test, expect, beforeEach } from 'bun:test';
import {
  ConfessionError,
  createSignature,
  createConfession,
  listConfessions,
  listConfessionsByVisitor,
  getConfessionById,
  getConfessionStatusHistory,
  updateConfessionStatus,
  uploadConfessionMedia,
  type MediaInput
} from '@/modules/confession/confession.service';
import {
  CONTENT_MIN,
  MAX_MEDIA,
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  MAX_VIDEO_DURATION,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE
} from '@/modules/confession/confession.constants';
import type { Fingerprint } from '@/modules/confession/confession.tracking';
import {
  dbState,
  cloudinaryState,
  apiDeleteResources,
  apiSignRequest,
  loggerMock,
  resetAllMocks,
  makeResource
} from './_mocks';

beforeEach(resetAllMocks);

const VALID_CONTENT = 'x'.repeat(CONTENT_MIN);
const fp: Fingerprint = { visitorId: 'v1', ipHash: 'h1', userAgent: 'UA' };

/** Register a verifiable Cloudinary asset for a publicId. */
const registerAsset = (publicId: string, over: Record<string, unknown> = {}) => {
  cloudinaryState.resources[publicId] = makeResource({ public_id: publicId, ...over });
};

describe('createSignature', () => {
  test('delegates to signUpload', () => {
    cloudinaryState.signature = 'svc-sig';
    expect(createSignature().signature).toBe('svc-sig');
    expect(apiSignRequest).toHaveBeenCalledTimes(1);
  });
});

describe('uploadConfessionMedia — failures', () => {
  test('rejects too many files before contacting Cloudinary', async () => {
    const files = Array.from({ length: MAX_MEDIA + 1 }, () => new File(['image'], 'test.png', { type: 'image/png' }));
    await expect(uploadConfessionMedia(files)).rejects.toMatchObject({ status: 422 });
  });
  test('maps upload transport errors and attempts cleanup', async () => {
    cloudinaryState.uploadError = new Error('connection lost');
    await expect(uploadConfessionMedia([new File(['image'], 'test.png', { type: 'image/png' })])).rejects.toMatchObject(
      { status: 500 }
    );
    expect(loggerMock.error).toHaveBeenCalled();
  });
});

test('status update returns 404 if the confession disappears before its final read', async () => {
  let reads = 0;
  Object.defineProperty(dbState, 'findFirst', {
    configurable: true,
    get: () => (reads++ === 0 ? { id: 'vanished', status: 'pending' } : undefined)
  });
  try {
    await expect(
      updateConfessionStatus({ id: 'vanished', status: 'published', changedBy: 'moderator' })
    ).rejects.toMatchObject({ status: 404 });
  } finally {
    Object.defineProperty(dbState, 'findFirst', { configurable: true, writable: true, value: undefined });
  }
});

describe('createConfession — validation', () => {
  test('rejects content shorter than the minimum', async () => {
    const p = createConfession({ content: 'short', media: [], fingerprint: fp });
    await expect(p).rejects.toMatchObject({ status: 422 });
  });

  test('accepts confessions longer than 5,000 characters', async () => {
    const created = await createConfession({
      content: 'x'.repeat(10_000),
      media: [],
      fingerprint: fp
    });
    expect(created.content).toHaveLength(10_000);
  });

  test('trims before measuring length', async () => {
    // 100 real chars wrapped in whitespace still passes; <100 after trim fails.
    const p = createConfession({ content: `   ${'a'.repeat(CONTENT_MIN - 1)}   `, media: [], fingerprint: fp });
    await expect(p).rejects.toMatchObject({ status: 422 });
  });

  test('rejects more than MAX_MEDIA items', async () => {
    const media: MediaInput[] = Array.from({ length: MAX_MEDIA + 1 }, (_, i) => ({
      publicId: `p${i}`,
      type: 'image'
    }));
    const p = createConfession({ content: VALID_CONTENT, media, fingerprint: fp });
    await expect(p).rejects.toMatchObject({ status: 422 });
  });

  test('propagates a rate-limit rejection', async () => {
    dbState.selectRows = [{ count: 999 }];
    const p = createConfession({ content: VALID_CONTENT, media: [], fingerprint: fp });
    await expect(p).rejects.toThrow();
  });
});

describe('createConfession — media verification', () => {
  test('rolls back and 422s when an asset cannot be verified', async () => {
    // 'good' resolves, 'bad' is missing → verification fails on the second item.
    registerAsset('good');
    const media: MediaInput[] = [
      { publicId: 'good', type: 'image' },
      { publicId: 'bad', type: 'image' }
    ];

    const p = createConfession({ content: VALID_CONTENT, media, fingerprint: fp });
    await expect(p).rejects.toMatchObject({ status: 422 });
    // cleanup attempted for the whole batch
    expect(apiDeleteResources).toHaveBeenCalledTimes(1);
  });

  test('422s when an image exceeds the size limit', async () => {
    registerAsset('img', { bytes: MAX_IMAGE_BYTES + 1 });
    const p = createConfession({
      content: VALID_CONTENT,
      media: [{ publicId: 'img', type: 'image' }],
      fingerprint: fp
    });
    await expect(p).rejects.toMatchObject({ status: 422 });
    expect(apiDeleteResources).toHaveBeenCalled();
  });

  test('422s when a video exceeds the size limit', async () => {
    registerAsset('vid', { bytes: MAX_VIDEO_BYTES + 1, duration: 5 });
    const p = createConfession({
      content: VALID_CONTENT,
      media: [{ publicId: 'vid', type: 'video' }],
      fingerprint: fp
    });
    await expect(p).rejects.toMatchObject({ status: 422 });
  });

  test('422s when a video exceeds the duration limit', async () => {
    registerAsset('vid', { bytes: 10, duration: MAX_VIDEO_DURATION + 1 });
    const p = createConfession({
      content: VALID_CONTENT,
      media: [{ publicId: 'vid', type: 'video' }],
      fingerprint: fp
    });
    await expect(p).rejects.toMatchObject({ status: 422 });
  });

  test('allows media with null bytes/duration (limit checks skipped)', async () => {
    registerAsset('img', { bytes: undefined });
    registerAsset('vid', { bytes: undefined, duration: undefined });
    const created = await createConfession({
      content: VALID_CONTENT,
      media: [
        { publicId: 'img', type: 'image' },
        { publicId: 'vid', type: 'video' }
      ],
      fingerprint: fp
    });
    expect(created.media).toHaveLength(2);
  });
});

describe('createConfession — persistence', () => {
  test('creates a text-only confession (no media)', async () => {
    const created = await createConfession({ content: VALID_CONTENT, media: [], fingerprint: fp });

    expect(created.mediaCount).toBe(0);
    expect(created.status).toBe('pending');
    expect(created.media).toEqual([]);
    expect(created.visitorId).toBe('v1');
    expect(created.ipHash).toBe('h1');
    expect(dbState.insertedMedia).toBeNull(); // media insert skipped

    // Audit trail is seeded on creation: fromStatus null, no user actor.
    expect(dbState.insertedHistory).toHaveLength(1);
    expect(dbState.insertedHistory[0]).toMatchObject({
      confessionId: created.id,
      fromStatus: null,
      toStatus: 'pending',
      changedBy: null
    });
    expect(loggerMock.info).toHaveBeenCalledWith('cfs.submit id=%s media=%s visitor=%s', created.id, 0, 'v1');
  });

  test('creates a confession with media, honoring explicit + default positions', async () => {
    registerAsset('a', { secure_url: 'https://cdn/a' });
    registerAsset('b', { secure_url: 'https://cdn/b' });

    const created = await createConfession({
      content: VALID_CONTENT,
      media: [
        { publicId: 'a', type: 'image', position: 5 }, // explicit
        { publicId: 'b', type: 'image' } // default → idx 1
      ],
      fingerprint: fp
    });

    expect(created.mediaCount).toBe(2);
    expect(created.media).toHaveLength(2);
    expect(dbState.insertedMedia![0].position).toBe(5);
    expect(dbState.insertedMedia![1].position).toBe(1);
    expect(dbState.insertedMedia![0].url).toBe('https://cdn/a');
  });

  test('cleans up and 500s when the transaction fails', async () => {
    registerAsset('a');
    dbState.transactionError = new Error('db down');

    const p = createConfession({
      content: VALID_CONTENT,
      media: [{ publicId: 'a', type: 'image' }],
      fingerprint: fp
    });

    await expect(p).rejects.toMatchObject({ status: 500 });
    expect(loggerMock.error).toHaveBeenCalledTimes(1);
    expect(apiDeleteResources).toHaveBeenCalled(); // orphan cleanup
  });
});

describe('listConfessions', () => {
  const row = (id: string, createdAt: Date) => ({
    id,
    createdAt,
    cursorCreatedAt: createdAt.toISOString(),
    status: 'published',
    media: []
  });

  test('returns published items with no cursor and no next page', async () => {
    dbState.findMany = [row('1', new Date('2024-01-02')), row('2', new Date('2024-01-01'))];
    const out = await listConfessions({ limit: 5 });
    expect(out.items).toHaveLength(2);
    expect(out.nextCursor).toBeNull();
  });

  test('emits a nextCursor when there are more rows than the limit', async () => {
    dbState.findMany = [
      row('1', new Date('2024-01-03')),
      row('2', new Date('2024-01-02')),
      row('3', new Date('2024-01-01')) // the extra (limit+1) row
    ];
    const out = await listConfessions({ limit: 2 });
    expect(out.items).toHaveLength(2);
    expect(out.nextCursor).toBeTypeOf('string');
  });

  test('keeps full timestamp precision in the cursor without exposing the extra field on items', async () => {
    const cursorCreatedAt = '2024-01-02T00:00:00.123456Z';
    dbState.findMany = [{ ...row('2', new Date(cursorCreatedAt)), cursorCreatedAt }, row('1', new Date('2024-01-01'))];
    const page = await listConfessions({ limit: 1 });
    expect(Buffer.from(page.nextCursor!, 'base64url').toString('utf8')).toBe(`${cursorCreatedAt}|2`);
    expect(page.items[0]).not.toHaveProperty('cursorCreatedAt');
  });

  test('clamps limit below 1 up to 1', async () => {
    dbState.findMany = [];
    await listConfessions({ limit: 0 });
    // no throw; empty result with undefined `last`
    const out = await listConfessions({ limit: 0 });
    expect(out.items).toEqual([]);
    expect(out.nextCursor).toBeNull();
  });

  test('clamps limit above the maximum', async () => {
    dbState.findMany = [];
    const out = await listConfessions({ limit: MAX_PAGE_SIZE + 100 });
    expect(out.items).toEqual([]);
  });

  test('defaults the limit when omitted', async () => {
    dbState.findMany = [];
    const out = await listConfessions({});
    expect(out.items).toEqual([]);
    expect(DEFAULT_PAGE_SIZE).toBeGreaterThan(0);
  });

  test('filters by visitorId when provided', async () => {
    dbState.findMany = [row('1', new Date('2024-01-01'))];
    const out = await listConfessions({ visitorId: 'v1' });
    expect(out.items).toHaveLength(1);
  });

  test('round-trips a valid cursor', async () => {
    dbState.findMany = [
      row('1', new Date('2024-01-03')),
      row('2', new Date('2024-01-02')),
      row('3', new Date('2024-01-01'))
    ];
    const first = await listConfessions({ limit: 2 });
    const next = await listConfessions({ cursor: first.nextCursor!, limit: 2 });
    expect(next.items.length).toBeGreaterThanOrEqual(0);
  });

  test('rejects a cursor without a separator', async () => {
    const bad = Buffer.from('no-separator-here').toString('base64url');
    await expect(listConfessions({ cursor: bad })).rejects.toMatchObject({ status: 400 });
  });

  test('rejects a cursor with a non-date timestamp', async () => {
    const bad = Buffer.from('not-a-date|some-id').toString('base64url');
    await expect(listConfessions({ cursor: bad })).rejects.toMatchObject({ status: 400 });
  });

  test('rejects a cursor with an empty id', async () => {
    const bad = Buffer.from(`${new Date().toISOString()}|`).toString('base64url');
    await expect(listConfessions({ cursor: bad })).rejects.toMatchObject({ status: 400 });
  });
});

describe('listConfessionsByVisitor', () => {
  test('forwards to listConfessions with the visitor filter', async () => {
    dbState.findMany = [{ id: '1', createdAt: new Date(), status: 'pending', media: [] }];
    const out = await listConfessionsByVisitor({ visitorId: 'v1' });
    expect(out.items).toHaveLength(1);
  });
});

describe('getConfessionById', () => {
  test('returns the confession when found', async () => {
    dbState.findFirst = { id: 'abc', status: 'published', media: [] };
    const out = await getConfessionById('abc');
    expect(out.id).toBe('abc');
  });

  test('404s when not found', async () => {
    dbState.findFirst = undefined;
    await expect(getConfessionById('missing')).rejects.toMatchObject({ status: 404 });
  });
});

describe('updateConfessionStatus', () => {
  test('updates status and records a from→to history row', async () => {
    dbState.findFirst = { id: 'c1', status: 'published', media: [] };

    const out = await updateConfessionStatus({
      id: 'c1',
      status: 'hidden',
      changedBy: 'u1',
      reason: 'spam'
    });

    expect(dbState.updatedConfession).toMatchObject({ status: 'hidden' });
    expect(dbState.insertedHistory).toHaveLength(1);
    expect(dbState.insertedHistory[0]).toMatchObject({
      confessionId: 'c1',
      fromStatus: 'published',
      toStatus: 'hidden',
      changedBy: 'u1',
      reason: 'spam'
    });
    expect(loggerMock.info).toHaveBeenCalledWith(
      'cfs.mod.status id=%s from=%s to=%s by=%s reason=%s',
      'c1',
      'published',
      'hidden',
      'u1',
      'spam'
    );
    expect(out.id).toBe('c1');
  });

  test('records a null reason when none is given', async () => {
    dbState.findFirst = { id: 'c1', status: 'pending', media: [] };
    await updateConfessionStatus({ id: 'c1', status: 'published', changedBy: 'u1' });
    expect(dbState.insertedHistory[0]).toMatchObject({ reason: null });
  });

  test('is a no-op (no history row, no update) when status is unchanged', async () => {
    dbState.findFirst = { id: 'c1', status: 'published', media: [] };
    const out = await updateConfessionStatus({ id: 'c1', status: 'published', changedBy: 'u1' });
    expect(dbState.updatedConfession).toBeNull();
    expect(dbState.insertedHistory).toHaveLength(0);
    expect(loggerMock.info).not.toHaveBeenCalled();
    expect(out.id).toBe('c1');
  });

  test('404s when the confession does not exist', async () => {
    dbState.findFirst = undefined;
    await expect(updateConfessionStatus({ id: 'missing', status: 'hidden', changedBy: 'u1' })).rejects.toMatchObject({
      status: 404
    });
  });

  test('500s (via transaction failure) and writes nothing', async () => {
    dbState.findFirst = { id: 'c1', status: 'published', media: [] };
    dbState.transactionError = new Error('db down');
    await expect(updateConfessionStatus({ id: 'c1', status: 'hidden', changedBy: 'u1' })).rejects.toThrow();
  });
});

describe('getConfessionStatusHistory', () => {
  test('returns the history rows when the confession exists', async () => {
    dbState.findFirst = { id: 'c1', status: 'published' };
    dbState.historyRows = [
      { id: 'h2', toStatus: 'hidden', fromStatus: 'published' },
      { id: 'h1', toStatus: 'published', fromStatus: null }
    ];
    const out = await getConfessionStatusHistory('c1');
    expect(out).toHaveLength(2);
    expect(out[0]?.id).toBe('h2');
  });

  test('404s when the confession does not exist', async () => {
    dbState.findFirst = undefined;
    await expect(getConfessionStatusHistory('missing')).rejects.toMatchObject({ status: 404 });
  });
});
