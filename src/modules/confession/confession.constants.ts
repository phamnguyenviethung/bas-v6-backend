/** Limits and validation rules for confessions. Single source of truth. */

/** Max media attachments per confession. */
export const MAX_MEDIA = 10;

/** Image size cap (10 MB). */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/** Video size cap (100 MB). */
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;

/** Video duration cap (seconds). */
export const MAX_VIDEO_DURATION = 60;

/** Minimum text content length. There is no application-level maximum. */
export const CONTENT_MIN = 100;

/** Feed pagination. */
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 50;
export const MAX_BULK_APPROVAL_SIZE = 20;

/** All valid confession statuses. Single source of truth for validation. */
export const CONFESSION_STATUSES = ['pending', 'published', 'hidden', 'rejected'] as const;

/** System-defined reaction codes. Icons are mapped on the client. */
export const CONFESSION_REACTIONS = ['red_flag', 'green_flag', 'yellow_flag', 'love', 'angry'] as const;
export type ConfessionReaction = (typeof CONFESSION_REACTIONS)[number];

/** History note recorded when the author withdraws a pending confession. */
export const AUTHOR_CANCEL_REASON = 'Người gửi không muốn đăng';

/** Max length of an optional status-change reason note. */
export const STATUS_REASON_MAX = 500;

/** Anti-spam: at most `max` posts per `windowMs` per visitorId / ip. */
export const RATE_LIMIT = {
  windowMs: 10 * 60 * 1000,
  max: 5
} as const;
