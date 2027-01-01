import { describe, test, expect, beforeEach } from 'bun:test';
import { Elysia } from 'elysia';
import openapi from '@elysia/openapi';
import { confessionModule } from '@/modules/confession/confession.module';
import { CONTENT_MIN } from '@/modules/confession/confession.constants';
import { apiDeleteResources, dbState, cloudinaryState, loggerMock, resetAllMocks, makeResource } from './_mocks';

beforeEach(() => {
  resetAllMocks();
  process.env.NODE_ENV = 'test';
});

const BASE = 'http://localhost/confessions';
const VALID_CONTENT = 'x'.repeat(CONTENT_MIN);

test('OpenAPI publishes typed public responses and includes multipart dev uploads', async () => {
  const app = new Elysia().use(openapi()).use(confessionModule);
  const response = await app.handle(new Request('http://localhost/openapi/json'));
  const document = await json(response);
  expect(document.paths['/confessions/'].post.responses['201'].content['application/json'].schema.$ref).toBe(
    '#/components/schemas/Confession'
  );
  expect(document.paths['/confessions/mine'].get.responses['200'].content['application/json'].schema.$ref).toBe(
    '#/components/schemas/ConfessionPage'
  );
  expect(
    document.paths['/confessions/upload/signature'].post.responses['200'].content['application/json'].schema.$ref
  ).toBe('#/components/schemas/UploadSignature');
  expect(document.paths['/confessions/upload'].post.requestBody.content).toHaveProperty('multipart/form-data');
  expect(
    document.paths['/confessions/'].post.requestBody.content['application/json'].schema.properties.content.maxLength
  ).toBeUndefined();
});

/** Drive the Elysia app in-memory, no socket. */
const call = (path: string, init?: RequestInit) => confessionModule.handle(new Request(`${BASE}${path}`, init));

/** Read a response body as JSON (untyped — these are integration assertions). */
const json = (res: Response): Promise<any> => res.json();

const postJson = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  call(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body)
  });

const postFiles = (files: File[]) => {
  const body = new FormData();
  for (const file of files) body.append('files', file);
  return call('/upload', { method: 'POST', body });
};

describe('POST /upload/signature', () => {
  test('returns a signature payload', async () => {
    cloudinaryState.signature = 'route-sig';
    const res = await call('/upload/signature', { method: 'POST' });
    expect(res.status).toBe(200);
    expect((await json(res)).signature).toBe('route-sig');
  });
});

describe('POST /upload (development-only Cloudinary upload)', () => {
  test('403 outside development', async () => {
    const res = await postFiles([new File(['abc'], 'img.jpg', { type: 'image/jpeg' })]);

    expect(res.status).toBe(403);
    expect((await json(res)).message).toContain('development-only');
  });

  test('200 in development with multiple files and ordered positions', async () => {
    process.env.NODE_ENV = 'development';
    cloudinaryState.uploadResponses = [
      makeResource({
        public_id: 'confessions/img',
        secure_url: 'https://cdn/img.jpg',
        bytes: 3
      }),
      makeResource({
        public_id: 'confessions/vid',
        secure_url: 'https://cdn/vid.mp4',
        format: 'mp4',
        bytes: 3,
        duration: 4
      })
    ];

    const res = await postFiles([
      new File(['abc'], 'img.jpg', { type: 'image/jpeg' }),
      new File(['def'], 'vid.mp4', { type: 'video/mp4' })
    ]);

    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.media).toEqual([
      expect.objectContaining({ publicId: 'confessions/img', type: 'image', position: 0 }),
      expect.objectContaining({ publicId: 'confessions/vid', type: 'video', position: 1 })
    ]);
  });

  test('422 for unsupported MIME types', async () => {
    process.env.NODE_ENV = 'development';

    const res = await postFiles([new File(['abc'], 'note.txt', { type: 'text/plain' })]);

    expect(res.status).toBe(422);
    expect((await json(res)).message).toContain('Unsupported media type');
  });

  test('cleans up already-uploaded files when a later file fails', async () => {
    process.env.NODE_ENV = 'development';
    cloudinaryState.uploadResponses = [
      makeResource({
        public_id: 'confessions/first',
        secure_url: 'https://cdn/first.jpg'
      })
    ];

    const res = await postFiles([
      new File(['abc'], 'first.jpg', { type: 'image/jpeg' }),
      new File(['def'], 'note.txt', { type: 'text/plain' })
    ]);

    expect(res.status).toBe(422);
    expect(apiDeleteResources).toHaveBeenCalledWith(['confessions/first'], { resource_type: 'image' });
  });
});

describe('POST / (create)', () => {
  test('201 for content beyond the former 5,000-character cap', async () => {
    const content = 'Nội dung dài. '.repeat(1_000);
    const res = await postJson('/', { content, visitorId: 'long-content-browser' });
    expect(res.status).toBe(201);
    expect((await json(res)).content).toBe(content.trim());
  });
  test('201 on a valid text-only body (media omitted) and strips internal tracking fields', async () => {
    const res = await postJson('/', { content: VALID_CONTENT, visitorId: 'secret-visitor' });
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body.media).toEqual([]);
    expect(body.statusAppliedBy).toEqual({ kind: 'system', nickname: null });
    expect(body).not.toHaveProperty('visitorId');
    expect(body).not.toHaveProperty('ipHash');
    expect(body).not.toHaveProperty('userAgent');
    expect(body).not.toHaveProperty('mediaCount');
    expect(body).not.toHaveProperty('updatedAt');
    expect(body).not.toHaveProperty('categories');
  });

  test('422 (VALIDATION) when content is too short', async () => {
    const res = await postJson('/', { content: 'short' });
    expect(res.status).toBe(422);
  });

  test('429 when the rate limit is tripped (RateLimitError → onError)', async () => {
    dbState.selectRows = [{ count: 9999 }];
    const res = await postJson('/', { content: VALID_CONTENT });
    expect(res.status).toBe(429);
    expect((await json(res)).message).toContain('slow down');
  });

  test('500 on an unexpected service error (unknown → onError)', async () => {
    cloudinaryState.resources['a'] = makeResource({ public_id: 'a' });
    dbState.transactionError = new Error('boom'); // forces 500 inside createConfession
    const res = await postJson('/', {
      content: VALID_CONTENT,
      media: [{ publicId: 'a', type: 'image' }]
    });
    expect(res.status).toBe(500);
  });
});

describe('GET /mine (public, by fingerprint)', () => {
  test('200 with a visitorId query param, exposing only public display fields and staff nickname', async () => {
    dbState.findMany = [
      {
        id: '1',
        content: VALID_CONTENT,
        status: 'published',
        mediaCount: 1,
        visitorId: 'v1',
        ipHash: 'secret-ip-hash',
        userAgent: 'Mozilla/5.0 SecretUA',
        createdAt: new Date(),
        updatedAt: new Date(),
        media: [
          {
            id: 'm1',
            confessionId: '1',
            type: 'image',
            publicId: 'confessions/secret-public-id',
            url: 'https://cdn/1.jpg',
            format: 'jpg',
            width: 800,
            height: 600,
            bytes: 1024,
            duration: null,
            position: 0,
            createdAt: new Date()
          }
        ],
        categoryLinks: [{ category: { id: 'cat-1', name: 'Internal', isActive: true } }],
        statusHistory: [
          {
            fromStatus: 'pending',
            toStatus: 'published',
            changedBy: 'staff-uuid-secret',
            createdAt: new Date(),
            staff: { nickname: 'Mây' }
          }
        ]
      }
    ];
    const res = await call('/mine?visitorId=v1');
    expect(res.status).toBe(200);
    const payload = await json(res);
    expect(payload.items).toHaveLength(1);
    const item = payload.items[0];
    expect(item.statusAppliedBy).toEqual({ kind: 'staff', nickname: 'Mây' });
    expect(item).not.toHaveProperty('visitorId');
    expect(item).not.toHaveProperty('ipHash');
    expect(item).not.toHaveProperty('userAgent');
    expect(item).not.toHaveProperty('mediaCount');
    expect(item).not.toHaveProperty('updatedAt');
    expect(item).not.toHaveProperty('categories');
    expect(item.media).toEqual([{ id: 'm1', type: 'image', url: 'https://cdn/1.jpg', bytes: 1024, position: 0 }]);
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain('secret-ip-hash');
    expect(serialized).not.toContain('SecretUA');
    expect(serialized).not.toContain('staff-uuid-secret');
    expect(serialized).not.toContain('secret-public-id');
  });

  test('200 with the x-visitor-id header', async () => {
    dbState.findMany = [];
    const res = await call('/mine', { headers: { 'x-visitor-id': 'v9' } });
    expect(res.status).toBe(200);
  });

  test('400 (ConfessionError → onError) without any visitorId', async () => {
    const res = await call('/mine');
    expect(res.status).toBe(400);
    expect((await json(res)).message).toContain('visitorId is required');
  });

  test('500 (unknown error → onError fallback) when the query throws a plain error', async () => {
    dbState.findManyError = new Error('connection lost');
    const res = await call('/mine?visitorId=v1');
    expect(res.status).toBe(500);
    expect((await json(res)).message).toBe('Internal server error');
  });
});

describe('POST /mine/:id/hide (public, by fingerprint)', () => {
  test('204 hides the visitor-owned confession', async () => {
    dbState.updateRows = [{ id: 'c1' }];
    const res = await call('/mine/c1/hide?visitorId=v1', { method: 'POST' });
    expect(res.status).toBe(204);
    expect(dbState.updatedConfession).toHaveProperty('hiddenFromMineAt');
    expect(dbState.updateWhere).not.toBeNull();
    expect(loggerMock.info).toHaveBeenCalledWith('cfs.user.hide id=%s visitor=%s', 'c1', 'v1');
  });

  test('204 with the x-visitor-id header', async () => {
    dbState.updateRows = [{ id: 'c1' }];
    const res = await call('/mine/c1/hide', { method: 'POST', headers: { 'x-visitor-id': 'v1' } });
    expect(res.status).toBe(204);
  });

  test('404 when no confession matches the id and visitor', async () => {
    dbState.updateRows = [];
    const res = await call('/mine/other/hide?visitorId=v1', { method: 'POST' });
    expect(res.status).toBe(404);
  });

  test('400 without any visitorId', async () => {
    const res = await call('/mine/c1/hide', { method: 'POST' });
    expect(res.status).toBe(400);
    expect(dbState.updatedConfession).toBeNull();
  });
});

describe('POST /mine/:id/cancel (public, by fingerprint)', () => {
  test('204 rejects the pending confession with the author note and hides it from /mine', async () => {
    dbState.findFirst = { id: 'c1', status: 'pending', visitorId: 'v1' };
    dbState.updateRows = [{ id: 'c1' }];
    const res = await call('/mine/c1/cancel?visitorId=v1', { method: 'POST' });
    expect(res.status).toBe(204);
    expect(dbState.updatedConfession.status).toBe('rejected');
    expect(dbState.updatedConfession.hiddenFromMineAt).toBeInstanceOf(Date);
    expect(dbState.insertedHistory).toEqual([
      expect.objectContaining({
        confessionId: 'c1',
        fromStatus: 'pending',
        toStatus: 'rejected',
        changedBy: null,
        reason: 'Người gửi không muốn đăng'
      })
    ]);
    expect(loggerMock.info).toHaveBeenCalledWith('cfs.user.cancel id=%s visitor=%s', 'c1', 'v1');
  });

  test('404 when the confession does not belong to the visitor', async () => {
    dbState.findFirst = undefined;
    const res = await call('/mine/c1/cancel?visitorId=v2', { method: 'POST' });
    expect(res.status).toBe(404);
    expect(dbState.updatedConfession).toBeNull();
  });

  test('409 once the confession has left the pending queue', async () => {
    dbState.findFirst = { id: 'c1', status: 'published', visitorId: 'v1' };
    const res = await call('/mine/c1/cancel?visitorId=v1', { method: 'POST' });
    expect(res.status).toBe(409);
    expect(dbState.insertedHistory).toEqual([]);
  });

  test('409 when a moderator decides between the check and the write', async () => {
    dbState.findFirst = { id: 'c1', status: 'pending', visitorId: 'v1' };
    dbState.updateRows = [];
    const res = await call('/mine/c1/cancel?visitorId=v1', { method: 'POST' });
    expect(res.status).toBe(409);
    expect(dbState.insertedHistory).toEqual([]);
  });

  test('400 without any visitorId', async () => {
    const res = await call('/mine/c1/cancel', { method: 'POST' });
    expect(res.status).toBe(400);
  });
});

describe('GET / (private feed)', () => {
  test('401 without the auth marker', async () => {
    const res = await call('/');
    expect(res.status).toBe(401);
  });

  test('200 with the auth marker', async () => {
    dbState.findMany = [];
    const res = await call('/', { headers: { 'x-test-auth': 'ok' } });
    expect(res.status).toBe(200);
    expect((await json(res)).nextCursor).toBeNull();
  });
});

describe('GET /:id (private)', () => {
  test('401 without the auth marker', async () => {
    const res = await call('/some-id');
    expect(res.status).toBe(401);
  });

  test('200 when found', async () => {
    dbState.findFirst = { id: 'abc', status: 'published', media: [] };
    const res = await call('/abc', { headers: { 'x-test-auth': 'ok' } });
    expect(res.status).toBe(200);
    expect((await json(res)).id).toBe('abc');
  });

  test('404 when not found', async () => {
    dbState.findFirst = undefined;
    const res = await call('/missing', { headers: { 'x-test-auth': 'ok' } });
    expect(res.status).toBe(404);
  });
});

describe('PATCH /:id/status (private)', () => {
  test('401 without the auth marker', async () => {
    const res = await call('/abc/status', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'hidden' })
    });
    expect(res.status).toBe(401);
  });

  test('200 updates status and is recorded', async () => {
    dbState.findFirst = { id: 'abc', status: 'published', media: [] };
    const res = await call('/abc/status', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-test-auth': 'ok' },
      body: JSON.stringify({ status: 'hidden', reason: 'spam' })
    });
    expect(res.status).toBe(200);
    expect(dbState.insertedHistory[0]).toMatchObject({
      fromStatus: 'published',
      toStatus: 'hidden',
      changedBy: 'test-user'
    });
  });

  test('422 (VALIDATION) on an invalid status literal', async () => {
    const res = await call('/abc/status', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-test-auth': 'ok' },
      body: JSON.stringify({ status: 'bogus' })
    });
    expect(res.status).toBe(422);
  });

  test('404 when the confession is missing', async () => {
    dbState.findFirst = undefined;
    const res = await call('/missing/status', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-test-auth': 'ok' },
      body: JSON.stringify({ status: 'hidden' })
    });
    expect(res.status).toBe(404);
  });
});

describe('GET /:id/history (private)', () => {
  test('401 without the auth marker', async () => {
    const res = await call('/abc/history');
    expect(res.status).toBe(401);
  });

  test('200 returns the history rows', async () => {
    dbState.findFirst = { id: 'abc', status: 'published' };
    dbState.historyRows = [{ id: 'h1', toStatus: 'published', fromStatus: null }];
    const res = await call('/abc/history', { headers: { 'x-test-auth': 'ok' } });
    expect(res.status).toBe(200);
    expect(await json(res)).toHaveLength(1);
  });
});
