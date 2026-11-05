import { t } from 'elysia';
export const categorySchema = t.Object({
  id: t.String(),
  name: t.String(),
  description: t.Nullable(t.String()),
  isActive: t.Boolean(),
  createdAt: t.Date(),
  updatedAt: t.Date()
});
export const categorySummarySchema = t.Object({ id: t.String(), name: t.String(), isActive: t.Boolean() });
export const classificationSchema = t.Object({
  status: t.Union([
    t.Literal('unclassified'),
    t.Literal('pending'),
    t.Literal('processing'),
    t.Literal('completed'),
    t.Literal('failed'),
    t.Literal('skipped'),
    t.Literal('manual')
  ]),
  source: t.Nullable(t.Union([t.Literal('ai'), t.Literal('manual')])),
  model: t.Nullable(t.String()),
  attempts: t.Number(),
  error: t.Nullable(t.String()),
  completedAt: t.Nullable(t.Date())
});
export class CategoryError extends Error {
  constructor(
    public status: 400 | 404 | 409 | 422,
    message: string
  ) {
    super(message);
  }
}
export function databaseErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return;
  const value = error as { code?: string; cause?: unknown };
  return value.code ?? (value.cause ? databaseErrorCode(value.cause) : undefined);
}
