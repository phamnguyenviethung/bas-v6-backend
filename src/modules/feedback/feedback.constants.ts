export const FEEDBACK_RATING_MIN = 1;
export const FEEDBACK_RATING_MAX = 5;
export const FEEDBACK_MESSAGE_MAX = 1000;
export const FEEDBACK_DEFAULT_LIMIT = 20;
export const FEEDBACK_MAX_LIMIT = 50;

export const FEEDBACK_RATE_LIMIT = {
  windowMs: 10 * 60 * 1000,
  max: 5
} as const;
