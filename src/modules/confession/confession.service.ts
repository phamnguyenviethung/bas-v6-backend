import { randomUUID } from 'node:crypto';
import { and, asc, count, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import db from '@/lib/db/orm';
import {
  confessionMedia,
  confessions,
  confessionStatusHistory,
  confessionClassificationTasks,
  type ConfessionMediaType,
  type ConfessionStatus
} from '@/lib/db/schema/main-schema';
import logger from '@/configs/logger.config';
import {
  deleteAssets,
  signUpload,
  uploadAsset,
  verifyAndFetchAsset,
  type UploadSignature,
  type VerifiedAsset
} from '@/lib/cloudinary';
import {
  AUTHOR_CANCEL_REASON,
  CONTENT_MIN,
  DEFAULT_PAGE_SIZE,
  MAX_IMAGE_BYTES,
  MAX_MEDIA,
  MAX_PAGE_SIZE,
  MAX_VIDEO_BYTES,
  MAX_VIDEO_DURATION
} from './confession.constants';
import { assertWithinRateLimit, type Fingerprint } from './confession.tracking';
import { presentConfessionStatus, presentHistoryActor } from './confession-presentation';
import { notifyClassification } from '../confession-categories/classification.service';

// One relational query includes the latest transition and the actor's current nickname.
const withStatusAndMedia = {
  categoryLinks: { with: { category: true as const } },
  media: { orderBy: [asc(confessionMedia.position)] },
  statusHistory: {
    limit: 1,
    orderBy: [desc(confessionStatusHistory.createdAt), desc(confessionStatusHistory.id)],
    with: { staff: { columns: { nickname: true as const } } }
  }
};

/** Service-level error carrying an HTTP status for the route layer to map. */
export class ConfessionError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
    this.name = 'ConfessionError';
  }
}

export interface MediaInput {
  publicId: string;
  type: ConfessionMediaType;
  position?: number;
}

export interface CreateConfessionInput {
  content: string;
  media: MediaInput[];
  fingerprint: Fingerprint;
}

/** Signed params so the client can upload one file directly to Cloudinary. */
export const createSignature = (): UploadSignature => signUpload();

/** Enforce per-type size / duration limits using server-fetched metadata. */
const assertWithinMediaLimits = (asset: VerifiedAsset) => {
  if (asset.type === 'image') {
    if (asset.bytes != null && asset.bytes > MAX_IMAGE_BYTES) {
      throw new ConfessionError(422, `Image ${asset.publicId} exceeds the 10MB limit`);
    }
  } else {
    if (asset.bytes != null && asset.bytes > MAX_VIDEO_BYTES) {
      throw new ConfessionError(422, `Video ${asset.publicId} exceeds the 100MB limit`);
    }
    if (asset.duration != null && asset.duration > MAX_VIDEO_DURATION) {
      throw new ConfessionError(422, `Video ${asset.publicId} exceeds the 60s limit`);
    }
  }
};

export const uploadConfessionMedia = async (files: File[]) => {
  if (files.length > MAX_MEDIA) {
    throw new ConfessionError(422, `At most ${MAX_MEDIA} media items are allowed`);
  }

  const uploaded: VerifiedAsset[] = [];
  try {
    for (const file of files) {
      const asset = await uploadAsset(file);
      assertWithinMediaLimits(asset);
      uploaded.push(asset);
    }
  } catch (err) {
    await deleteAssets(uploaded.map((a) => ({ publicId: a.publicId, type: a.type })));
    if (err instanceof ConfessionError) throw err;
    if (err instanceof Error && err.message.startsWith('Unsupported media type')) {
      throw new ConfessionError(422, err.message);
    }
    logger.error('uploadConfessionMedia failed: %s', String(err));
    throw new ConfessionError(500, 'Failed to upload media');
  }

  return {
    media: uploaded.map((asset, position) => ({
      ...asset,
      position
    }))
  };
};

export const createConfession = async (input: CreateConfessionInput) => {
  const content = input.content.trim();
  if (content.length < CONTENT_MIN) {
    throw new ConfessionError(422, `Content must contain at least ${CONTENT_MIN} characters`);
  }
  if (input.media.length > MAX_MEDIA) {
    throw new ConfessionError(422, `At most ${MAX_MEDIA} media items are allowed`);
  }

  await assertWithinRateLimit(input.fingerprint);

  // Verify every asset against Cloudinary before persisting anything.
  const verified: VerifiedAsset[] = [];
  for (const item of input.media) {
    const asset = await verifyAndFetchAsset(item.publicId, item.type);
    if (!asset) {
      // Roll back: drop anything already verified/uploaded in this batch.
      await deleteAssets(input.media.map((m) => ({ publicId: m.publicId, type: m.type })));
      throw new ConfessionError(422, `Media ${item.publicId} could not be verified`);
    }
    try {
      assertWithinMediaLimits(asset);
    } catch (err) {
      await deleteAssets(input.media.map((m) => ({ publicId: m.publicId, type: m.type })));
      throw err;
    }
    verified.push(asset);
  }

  const confessionId = randomUUID();

  try {
    const created = await db.transaction(async (tx) => {
      const [confession] = await tx
        .insert(confessions)
        .values({
          id: confessionId,
          content,
          status: 'pending',
          mediaCount: verified.length,
          visitorId: input.fingerprint.visitorId,
          ipHash: input.fingerprint.ipHash,
          userAgent: input.fingerprint.userAgent
        })
        .returning();

      let media: (typeof confessionMedia.$inferSelect)[] = [];
      if (verified.length > 0) {
        media = await tx
          .insert(confessionMedia)
          .values(
            verified.map((asset, idx) => ({
              id: randomUUID(),
              confessionId,
              type: asset.type,
              publicId: asset.publicId,
              url: asset.url,
              format: asset.format,
              width: asset.width,
              height: asset.height,
              bytes: asset.bytes,
              duration: asset.duration,
              position: input.media[idx]?.position ?? idx
            }))
          )
          .returning();
      }

      // Seed the audit trail: creation has no prior status and no user actor.
      await tx.insert(confessionStatusHistory).values({
        id: randomUUID(),
        confessionId,
        fromStatus: null,
        toStatus: confession!.status,
        changedBy: null,
        reason: null,
        createdAt: confession!.createdAt
      });

      await tx.insert(confessionClassificationTasks).values({ confessionId });

      return {
        ...confession!,
        categories: [],
        media,
        statusAppliedAt: confession!.createdAt,
        statusAppliedBy: { kind: 'system' as const, nickname: null }
      };
    });

    notifyClassification({ confessionId, version: 1 });
    logger.info(
      'cfs.submit id=%s media=%s visitor=%s',
      confessionId,
      verified.length,
      input.fingerprint.visitorId ?? 'none'
    );
    return created;
  } catch (err) {
    // Persist failed — orphaned uploads must not linger on Cloudinary.
    logger.error('createConfession transaction failed: %s', String(err));
    await deleteAssets(verified.map((a) => ({ publicId: a.publicId, type: a.type })));
    throw new ConfessionError(500, 'Failed to create confession');
  }
};

interface Cursor {
  createdAt: string;
  id: string;
}

/** Encode a keyset cursor as base64 `<iso>|<id>`. */
const encodeCursor = (c: Cursor): string => Buffer.from(`${c.createdAt}|${c.id}`).toString('base64url');

const decodeCursor = (raw: string): Cursor => {
  const decoded = Buffer.from(raw, 'base64url').toString('utf8');
  const sep = decoded.lastIndexOf('|');
  const iso = decoded.slice(0, sep);
  const id = decoded.slice(sep + 1);
  const createdAt = new Date(iso);
  if (
    !id ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3,6}Z$/.test(iso) ||
    Number.isNaN(createdAt.getTime()) ||
    createdAt.toISOString().slice(0, 23) !== iso.slice(0, 23)
  ) {
    throw new ConfessionError(400, 'Invalid cursor');
  }
  return { createdAt: iso, id };
};

export interface ListConfessionsInput {
  cursor?: string;
  limit?: number;
  /** When set, only return this visitor's own confessions (any status). */
  visitorId?: string;
  /** Server-only moderation scope; never accepted by the public routes. */
  moderation?: { status?: ConfessionStatus; search?: string };
}

export const listConfessions = async (input: ListConfessionsInput) => {
  const limit = Math.min(Math.max(input.limit ?? DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
  const cursor = input.cursor ? decodeCursor(input.cursor) : null;

  // A visitor sees all their own posts; the public feed shows published only.
  const search = input.moderation?.search?.trim().replace(/[\\%_]/g, '\\$&');
  const baseFilter = input.moderation
    ? and(
        input.moderation.status ? eq(confessions.status, input.moderation.status) : undefined,
        search ? or(ilike(confessions.content, `%${search}%`), ilike(confessions.id, `%${search}%`)) : undefined
      )
    : input.visitorId
      ? and(eq(confessions.visitorId, input.visitorId), isNull(confessions.hiddenFromMineAt))
      : eq(confessions.status, 'published');

  // Keyset: rows strictly "older" than the cursor in (createdAt, id) order.
  const where = cursor
    ? and(
        baseFilter,
        sql`(${confessions.createdAt}, ${confessions.id}) < (${cursor.createdAt}::timestamp, ${cursor.id})`
      )
    : baseFilter;

  // One round-trip: confessions + ordered media via the relational query API.
  const rows = await db.query.confessions.findMany({
    where,
    orderBy: [desc(confessions.createdAt), desc(confessions.id)],
    limit: limit + 1, // fetch one extra to know if there's a next page
    extras: {
      // A JS Date drops PostgreSQL's microseconds, which can skip rows at a page boundary.
      cursorCreatedAt: sql<string>`to_char(${confessions.createdAt}, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`.as(
        'cursor_created_at'
      )
    },
    with: withStatusAndMedia
  });

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  const nextCursor = hasMore && last ? encodeCursor({ createdAt: last.cursorCreatedAt, id: last.id }) : null;
  const items = page.map(({ cursorCreatedAt: _cursorCreatedAt, ...item }) => presentConfessionStatus(item));

  return { items, nextCursor };
};

/** Public: a visitor's own confessions, identified by their FingerprintJS id. */
export const listConfessionsByVisitor = (input: { visitorId: string; cursor?: string; limit?: number }) =>
  listConfessions(input);

/** Public: hide one of the visitor's own confessions from their /mine list. Idempotent. */
export const hideConfessionForVisitor = async (input: { id: string; visitorId: string }) => {
  const [hidden] = await db
    .update(confessions)
    .set({ hiddenFromMineAt: sql`coalesce(${confessions.hiddenFromMineAt}, now())` })
    .where(and(eq(confessions.id, input.id), eq(confessions.visitorId, input.visitorId)))
    .returning({ id: confessions.id });
  if (!hidden) {
    throw new ConfessionError(404, 'Confession not found');
  }
  logger.info('cfs.user.hide id=%s visitor=%s', input.id, input.visitorId);
};

/** Public: the author withdraws a still-pending confession; it is rejected and hidden from /mine. */
export const cancelConfessionForVisitor = async (input: { id: string; visitorId: string }) => {
  const current = await db.query.confessions.findFirst({
    where: and(eq(confessions.id, input.id), eq(confessions.visitorId, input.visitorId))
  });
  if (!current) {
    throw new ConfessionError(404, 'Confession not found');
  }
  if (current.status !== 'pending') {
    throw new ConfessionError(409, 'Confession is no longer pending');
  }

  await db.transaction(async (tx) => {
    const [cancelled] = await tx
      .update(confessions)
      .set({ status: 'rejected', hiddenFromMineAt: new Date() })
      .where(
        and(eq(confessions.id, input.id), eq(confessions.visitorId, input.visitorId), eq(confessions.status, 'pending'))
      )
      .returning({ id: confessions.id });
    if (!cancelled) throw new ConfessionError(409, 'Confession is no longer pending');

    await tx.insert(confessionStatusHistory).values({
      id: randomUUID(),
      confessionId: input.id,
      fromStatus: 'pending',
      toStatus: 'rejected',
      changedBy: null,
      reason: AUTHOR_CANCEL_REASON
    });
  });
  logger.info('cfs.user.cancel id=%s visitor=%s', input.id, input.visitorId);
};

export const getConfessionById = async (id: string) => {
  const confession = await db.query.confessions.findFirst({
    where: and(eq(confessions.id, id), eq(confessions.status, 'published')),
    with: withStatusAndMedia
  });

  if (!confession) {
    throw new ConfessionError(404, 'Confession not found');
  }

  return presentConfessionStatus(confession);
};

export interface UpdateStatusInput {
  id: string;
  status: ConfessionStatus;
  /** Id of the user making the change (recorded in the audit trail). */
  changedBy: string;
  reason?: string;
}

/**
 * Change a confession's status and record the transition in history. A no-op
 * (same status) is returned unchanged without writing a history row.
 */
export const updateConfessionStatus = async (input: UpdateStatusInput) => {
  // Moderators act on any status, so no status filter here.
  const current = await db.query.confessions.findFirst({
    where: eq(confessions.id, input.id)
  });
  if (!current) {
    throw new ConfessionError(404, 'Confession not found');
  }

  // Same status → nothing changed; skip the write and the audit noise.
  if (current.status === input.status) {
    return getConfessionWithMedia(input.id);
  }

  await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(confessions)
      .set({ status: input.status })
      .where(and(eq(confessions.id, input.id), eq(confessions.status, current.status)))
      .returning({ id: confessions.id });
    if (!updated) throw new ConfessionError(409, 'Confession status has changed');

    await tx.insert(confessionStatusHistory).values({
      id: randomUUID(),
      confessionId: input.id,
      fromStatus: current.status,
      toStatus: input.status,
      changedBy: input.changedBy,
      reason: input.reason ?? null
    });
  });

  const reason = input.reason ? input.reason.replace(/\s+/g, ' ').trim() : '-';
  logger.info(
    'cfs.mod.status id=%s from=%s to=%s by=%s reason=%s',
    input.id,
    current.status,
    input.status,
    input.changedBy,
    reason
  );

  return getConfessionWithMedia(input.id);
};

/** Publish the entire selection, or roll back if any post has already left the queue. */
export const approveConfessions = async (ids: string[], changedBy: string) => {
  const result = await db.transaction(async (tx) => {
    const approved = await tx
      .update(confessions)
      .set({ status: 'published' })
      .where(and(inArray(confessions.id, ids), eq(confessions.status, 'pending')))
      .returning({ id: confessions.id });

    if (approved.length !== ids.length) throw new ConfessionError(409, 'Some confessions are no longer pending');

    await tx.insert(confessionStatusHistory).values(
      approved.map<typeof confessionStatusHistory.$inferInsert>(({ id }) => ({
        id: randomUUID(),
        confessionId: id,
        fromStatus: 'pending',
        toStatus: 'published',
        changedBy
      }))
    );
    return { approvedIds: approved.map(({ id }) => id) };
  });
  logger.info(
    'cfs.mod.approve count=%s ids=%s by=%s',
    result.approvedIds.length,
    result.approvedIds.join(','),
    changedBy
  );
  return result;
};

/** Fetch a confession (any status) with its ordered media. 404 if missing. */
const getConfessionWithMedia = async (id: string) => {
  const confession = await db.query.confessions.findFirst({
    where: eq(confessions.id, id),
    with: withStatusAndMedia
  });
  if (!confession) {
    throw new ConfessionError(404, 'Confession not found');
  }
  return presentConfessionStatus(confession);
};

export const getModerationConfession = getConfessionWithMedia;

export const getModerationSummary = async () => {
  const [row] = await db
    .select({
      total: count(),
      pending: sql<number>`count(*) filter (where ${confessions.status} = 'pending')::int`,
      published: sql<number>`count(*) filter (where ${confessions.status} = 'published')::int`,
      hidden: sql<number>`count(*) filter (where ${confessions.status} = 'hidden')::int`,
      rejected: sql<number>`count(*) filter (where ${confessions.status} = 'rejected')::int`
    })
    .from(confessions)
    .where(sql`true`);
  return {
    total: Number(row?.total ?? 0),
    pending: Number(row?.pending ?? 0),
    published: Number(row?.published ?? 0),
    hidden: Number(row?.hidden ?? 0),
    rejected: Number(row?.rejected ?? 0)
  };
};

/** Status-change history for a confession, newest first. 404 if it's missing. */
export const getConfessionStatusHistory = async (id: string) => {
  const confession = await db.query.confessions.findFirst({
    where: eq(confessions.id, id)
  });
  if (!confession) {
    throw new ConfessionError(404, 'Confession not found');
  }

  const history = await db.query.confessionStatusHistory.findMany({
    where: eq(confessionStatusHistory.confessionId, id),
    orderBy: [desc(confessionStatusHistory.createdAt), desc(confessionStatusHistory.id)],
    with: { staff: { columns: { nickname: true } } }
  });
  return history.map(presentHistoryActor);
};
