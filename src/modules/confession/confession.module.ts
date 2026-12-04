import { Elysia, status, t } from 'elysia';
import { permitted } from '@/lib/auth-guard';
import {
  cancelConfessionForVisitor,
  ConfessionError,
  createConfession,
  createSignature,
  getConfessionById,
  getConfessionStatusHistory,
  hideConfessionForVisitor,
  listConfessions,
  listConfessionsByVisitor,
  uploadConfessionMedia,
  updateConfessionStatus
} from './confession.service';
import { extractFingerprint, RateLimitError } from './confession.tracking';
import { presentPublicConfession, presentPublicConfessionPage } from './confession-presentation';
import { publicConfessionPageSchema, publicConfessionSchema, uploadSignatureSchema } from './confession.schema';
import { CONFESSION_STATUSES, CONTENT_MIN, MAX_MEDIA, MAX_PAGE_SIZE, STATUS_REASON_MAX } from './confession.constants';
import { permissionDenied } from '@/lib/access-guards';

/** Validation union over every confession status, from the shared list. */
const statusSchema = t.Union(CONFESSION_STATUSES.map((s) => t.Literal(s)));

const mediaItemSchema = t.Object({
  publicId: t.String({ minLength: 1 }),
  type: t.Union([t.Literal('image'), t.Literal('video')]),
  position: t.Optional(t.Integer({ minimum: 0 }))
});

/**
 * Public routes — no auth. Anonymous visitors send confessions and read back
 * their own posts, identified by their FingerprintJS visitorId.
 */
const publicRoutes = new Elysia({ name: 'modules.confession.public' })
  .model({
    Confession: publicConfessionSchema,
    ConfessionPage: publicConfessionPageSchema,
    UploadSignature: uploadSignatureSchema
  })
  // Signed params for a direct client → Cloudinary upload.
  .post('/upload/signature', () => createSignature(), {
    response: { 200: 'UploadSignature' },
    detail: { summary: 'Get a signed Cloudinary upload signature', tags: ['Confession'] }
  })

  // Development-only helper that mirrors the client → Cloudinary upload step.
  .post(
    '/upload',
    ({ body }) => {
      if (process.env.NODE_ENV !== 'development') {
        return status(403, { message: 'Cloudinary upload endpoint is development-only' });
      }

      return uploadConfessionMedia(body.files);
    },
    {
      body: t.Object({
        files: t.Files({ minItems: 1, maxItems: MAX_MEDIA })
      }),
      type: 'multipart/form-data',
      detail: { summary: 'Upload confession media to Cloudinary (development only)', tags: ['Confession'] }
    }
  )

  // Create a confession. Fingerprinted + rate-limited.
  .post(
    '/',
    async ({ body, request }) => {
      const fingerprint = extractFingerprint(request, body.visitorId);
      const created = await createConfession({
        content: body.content,
        media: body.media ?? [],
        fingerprint
      });
      return status(201, presentPublicConfession(created));
    },
    {
      body: t.Object({
        content: t.String({ minLength: CONTENT_MIN }),
        visitorId: t.Optional(t.String({ minLength: 1 })),
        media: t.Optional(t.Array(mediaItemSchema, { maxItems: MAX_MEDIA }))
      }),
      response: { 201: 'Confession' },
      detail: { summary: 'Create a confession', tags: ['Confession'] }
    }
  )

  // A visitor's own confessions, by FingerprintJS id (query or x-visitor-id header).
  .get(
    '/mine',
    async ({ query, request }) => {
      const { visitorId } = extractFingerprint(request, query.visitorId);
      if (!visitorId) {
        throw new ConfessionError(400, 'visitorId is required (query or x-visitor-id header)');
      }
      return presentPublicConfessionPage(
        await listConfessionsByVisitor({ visitorId, cursor: query.cursor, limit: query.limit })
      );
    },
    {
      query: t.Object({
        visitorId: t.Optional(t.String({ minLength: 1 })),
        cursor: t.Optional(t.String()),
        limit: t.Optional(t.Integer({ minimum: 1, maximum: MAX_PAGE_SIZE }))
      }),
      response: { 200: 'ConfessionPage' },
      detail: { summary: "List the current visitor's own confessions", tags: ['Confession'] }
    }
  )

  // Hide one of the visitor's own confessions from /mine; status and moderation are unchanged.
  .post(
    '/mine/:id/hide',
    async ({ params, query, request }) => {
      const { visitorId } = extractFingerprint(request, query.visitorId);
      if (!visitorId) {
        throw new ConfessionError(400, 'visitorId is required (query or x-visitor-id header)');
      }
      await hideConfessionForVisitor({ id: params.id, visitorId });
      return status(204);
    },
    {
      params: t.Object({ id: t.String({ minLength: 1 }) }),
      query: t.Object({ visitorId: t.Optional(t.String({ minLength: 1 })) }),
      detail: { summary: "Hide one of the current visitor's confessions from their list", tags: ['Confession'] }
    }
  )

  // The author withdraws a pending confession: rejected with a note and hidden from /mine.
  .post(
    '/mine/:id/cancel',
    async ({ params, query, request }) => {
      const { visitorId } = extractFingerprint(request, query.visitorId);
      if (!visitorId) {
        throw new ConfessionError(400, 'visitorId is required (query or x-visitor-id header)');
      }
      await cancelConfessionForVisitor({ id: params.id, visitorId });
      return status(204);
    },
    {
      params: t.Object({ id: t.String({ minLength: 1 }) }),
      query: t.Object({ visitorId: t.Optional(t.String({ minLength: 1 })) }),
      detail: { summary: "Withdraw one of the current visitor's pending confessions", tags: ['Confession'] }
    }
  );

/**
 * Private routes — require a valid session via the shared `authenticated()` guard.
 * Browsing the global feed and opening a confession by id are login-only.
 */
const privateRoutes = new Elysia({ name: 'modules.confession.private', detail: { security: [{ bearerAuth: [] }] } })
  .use(permitted('confessions:read'))

  // Cursor-paginated feed of published confessions.
  .get('/', ({ query }) => listConfessions({ cursor: query.cursor, limit: query.limit }), {
    query: t.Object({
      cursor: t.Optional(t.String()),
      limit: t.Optional(t.Integer({ minimum: 1, maximum: MAX_PAGE_SIZE }))
    }),
    detail: { summary: 'List confessions (cursor paginated)', tags: ['Confession'] }
  })

  // Single confession by id.
  .get('/:id', ({ params }) => getConfessionById(params.id), {
    params: t.Object({ id: t.String({ minLength: 1 }) }),
    detail: { summary: 'Get a confession by id', tags: ['Confession'] }
  })

  // Change a confession's status; the change is recorded in history.
  .patch(
    '/:id/status',
    ({ params, body, session }) =>
      updateConfessionStatus({
        id: params.id,
        status: body.status,
        changedBy: session.sub as string,
        reason: body.reason
      }),
    {
      params: t.Object({ id: t.String({ minLength: 1 }) }),
      body: t.Object({
        status: statusSchema,
        reason: t.Optional(t.String({ maxLength: STATUS_REASON_MAX }))
      }),
      beforeHandle: ({ session }) => {
        return permissionDenied(session, 'confessions:manage');
      },
      detail: { summary: 'Change a confession status', tags: ['Confession'] }
    }
  )

  // Status-change history for a confession, newest first.
  .get('/:id/history', ({ params }) => getConfessionStatusHistory(params.id), {
    params: t.Object({ id: t.String({ minLength: 1 }) }),
    detail: { summary: 'List a confession status-change history', tags: ['Confession'] }
  });

export const confessionModule = new Elysia({
  name: 'modules.confession',
  prefix: '/confessions'
})
  // Map service / rate-limit errors to HTTP responses for every route below.
  .onError(({ error, code }) => {
    if (error instanceof RateLimitError) {
      return status(429, { message: 'Too many confessions, please slow down' });
    }
    if (error instanceof ConfessionError) {
      return status(error.status, { message: error.message });
    }
    // Let Elysia handle validation/not-found; re-surface everything else as 500.
    if (code === 'VALIDATION' || code === 'NOT_FOUND') return;
    return status(500, { message: 'Internal server error' });
  })
  .use(publicRoutes)
  .use(privateRoutes);
