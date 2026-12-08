import { t } from 'elysia';
import type { TNumber } from '@sinclair/typebox';
import { CONFESSION_REACTIONS, CONFESSION_STATUSES, type ConfessionReaction } from './confession.constants';
import { categorySummarySchema, classificationSchema } from '../confession-categories/category.schema';

const statusValues = Object.fromEntries(CONFESSION_STATUSES.map((value) => [value, value])) as {
  [Status in (typeof CONFESSION_STATUSES)[number]]: Status;
};

export const confessionMediaSchema = t.Object({
  id: t.String(),
  confessionId: t.String(),
  type: t.Union([t.Literal('image'), t.Literal('video')]),
  publicId: t.String(),
  url: t.String(),
  format: t.Nullable(t.String()),
  width: t.Nullable(t.Number()),
  height: t.Nullable(t.Number()),
  bytes: t.Nullable(t.Number()),
  duration: t.Nullable(t.Number()),
  position: t.Number(),
  createdAt: t.Date()
});

export const statusActorSchema = t.Object({
  kind: t.Union([t.Literal('staff'), t.Literal('system'), t.Literal('unknown')]),
  nickname: t.Nullable(t.String())
});

export const confessionSchema = t.Object({
  id: t.String(),
  content: t.String(),
  status: t.Enum(statusValues),
  statusAppliedAt: t.Nullable(t.Date()),
  statusAppliedBy: statusActorSchema,
  statusReason: t.Nullable(t.String()),
  mediaCount: t.Number(),
  visitorId: t.Nullable(t.String()),
  ipHash: t.Nullable(t.String()),
  userAgent: t.Nullable(t.String()),
  createdAt: t.Date(),
  updatedAt: t.Date(),
  media: t.Array(confessionMediaSchema),
  categories: t.Array(categorySummarySchema)
});

export const aiHighlightSchema = t.Object({
  summary: t.String(),
  highlights: t.Array(
    t.Object({
      text: t.String(),
      kind: t.Union([t.Literal('sensitive'), t.Literal('key')]),
      reason: t.String()
    })
  ),
  model: t.String(),
  updatedAt: t.Date(),
  updatedBy: t.Nullable(t.String())
});

const reactionValues = Object.fromEntries(CONFESSION_REACTIONS.map((value) => [value, value])) as {
  [Reaction in ConfessionReaction]: Reaction;
};
const reactionCounts = Object.fromEntries(CONFESSION_REACTIONS.map((code) => [code, t.Number()])) as Record<
  ConfessionReaction,
  TNumber
>;

export const reactionSchema = t.Enum(reactionValues);
export const reactionSummarySchema = t.Object({
  counts: t.Object(reactionCounts),
  mine: t.Nullable(reactionSchema)
});

export const moderationConfessionSchema = t.Object({
  ...confessionSchema.properties,
  reactions: reactionSummarySchema,
  classification: classificationSchema,
  aiHighlight: t.Nullable(aiHighlightSchema)
});
export const moderationPageSchema = t.Object({
  items: t.Array(moderationConfessionSchema),
  nextCursor: t.Nullable(t.String())
});

export const confessionPageSchema = t.Object({
  items: t.Array(confessionSchema),
  nextCursor: t.Nullable(t.String())
});

export const publicConfessionMediaSchema = t.Object(
  {
    id: t.String(),
    type: t.Union([t.Literal('image'), t.Literal('video')]),
    url: t.String(),
    bytes: t.Nullable(t.Number()),
    position: t.Number()
  },
  { additionalProperties: false }
);

export const publicStatusActorSchema = t.Object(
  {
    kind: t.Union([t.Literal('staff'), t.Literal('system'), t.Literal('unknown')]),
    nickname: t.Nullable(t.String())
  },
  { additionalProperties: false }
);

export const publicConfessionSchema = t.Object(
  {
    id: t.String(),
    content: t.String(),
    status: t.Enum(statusValues),
    statusAppliedAt: t.Nullable(t.Date()),
    statusAppliedBy: publicStatusActorSchema,
    createdAt: t.Date(),
    media: t.Array(publicConfessionMediaSchema)
  },
  { additionalProperties: false }
);

export const publicConfessionPageSchema = t.Object(
  {
    items: t.Array(publicConfessionSchema),
    nextCursor: t.Nullable(t.String())
  },
  { additionalProperties: false }
);

export const uploadSignatureSchema = t.Object({
  signature: t.String(),
  timestamp: t.Number(),
  apiKey: t.String(),
  cloudName: t.String(),
  folder: t.String()
});
