import { StaffError } from '../staff/staff.rules';
import { Elysia, status, t } from 'elysia';
import { superAdmin } from '@/lib/auth-guard';
import { AppearanceError, publicAppearance, SCHEDULE_LABEL_MAX, validAppearance } from './appearance.rules';
import {
  createSchedule,
  deleteSchedule,
  listSchedules,
  readAppearance,
  resolveAppearance,
  saveAppearance,
  updateSchedule
} from './appearance.service';
const fields = {
  themeId: t.Union([t.Literal('default'), t.Literal('xmas')]),
  decorEnabled: t.Boolean(),
  effectsEnabled: t.Boolean()
};
const appearanceBody = t.Object(fields, { additionalProperties: false });
const publicSchema = t.Object({
  ...fields,
  source: t.Union([t.Literal('default'), t.Literal('schedule')]),
  label: t.Nullable(t.String()),
  activeUntil: t.Nullable(t.Date())
});
const adminSchema = t.Object({ ...fields, updatedAt: t.Nullable(t.Date()), updatedBy: t.Nullable(t.String()) });
const targetParam = t.Union([t.Literal('confessions'), t.Literal('dashboard')]);
const scheduleBody = t.Object(
  {
    ...fields,
    label: t.Optional(t.Nullable(t.String({ maxLength: SCHEDULE_LABEL_MAX }))),
    startsAt: t.Date(),
    endsAt: t.Date()
  },
  { additionalProperties: false }
);
const scheduleSchema = t.Object({
  id: t.String(),
  target: targetParam,
  ...fields,
  label: t.Nullable(t.String()),
  startsAt: t.Date(),
  endsAt: t.Date(),
  createdAt: t.Date(),
  updatedAt: t.Date(),
  updatedBy: t.Nullable(t.String())
});
const errorSchema = t.Object({ message: t.String() });
const conflictSchema = t.Object({
  message: t.String(),
  conflict: t.Optional(
    t.Object({ id: t.String(), label: t.Nullable(t.String()), startsAt: t.Date(), endsAt: t.Date() })
  )
});
function adminAppearance(row: Awaited<ReturnType<typeof readAppearance>>) {
  return { ...publicAppearance(row), updatedAt: row.updatedAt, updatedBy: row.updatedBy };
}
function presentSchedule(row: Awaited<ReturnType<typeof createSchedule>>) {
  return {
    id: row.id,
    target: row.target,
    ...publicAppearance(row),
    label: row.label,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy
  };
}
export const appearanceModule = new Elysia({ name: 'modules.appearance' })
  .onError(({ code, error }) => {
    if (error instanceof AppearanceError) {
      return status(error.status, { message: error.message, ...(error.conflict ? { conflict: error.conflict } : {}) });
    }
    if (error instanceof StaffError) return status(error.status, { message: error.message });
    if (code === 'UNKNOWN') return status(503, { message: 'Appearance temporarily unavailable' });
  })
  .get(
    '/site-appearance',
    async ({ set }) => {
      set.headers['Cache-Control'] = 'no-store';
      return resolveAppearance('confessions');
    },
    { response: publicSchema, detail: { tags: ['Appearance'], summary: 'Read public Confessions appearance' } }
  )
  .get(
    '/dashboard-appearance',
    async ({ set }) => {
      set.headers['Cache-Control'] = 'no-store';
      return resolveAppearance('dashboard');
    },
    { response: publicSchema, detail: { tags: ['Appearance'], summary: 'Read public Dashboard appearance' } }
  )
  .use(superAdmin())
  .get(
    '/admin/site-appearance',
    async ({ set }) => {
      set.headers['Cache-Control'] = 'private, no-store';
      return adminAppearance(await readAppearance('confessions'));
    },
    { response: adminSchema, detail: { tags: ['AdminAppearance'], summary: 'Read site appearance settings' } }
  )
  .put(
    '/admin/site-appearance',
    async ({ body, session, set }) => {
      set.headers['Cache-Control'] = 'private, no-store';
      if (!validAppearance(body)) return status(422, { message: 'Effects require Xmas decorations' });
      return adminAppearance(await saveAppearance(body, session.sub, 'confessions'));
    },
    {
      body: appearanceBody,
      response: { 200: adminSchema, 422: errorSchema },
      detail: { tags: ['AdminAppearance'], summary: 'Apply site appearance settings' }
    }
  )
  .get(
    '/admin/dashboard-appearance',
    async ({ set }) => {
      set.headers['Cache-Control'] = 'private, no-store';
      return adminAppearance(await readAppearance('dashboard'));
    },
    { response: adminSchema, detail: { tags: ['AdminAppearance'], summary: 'Read dashboard appearance settings' } }
  )
  .put(
    '/admin/dashboard-appearance',
    async ({ body, session, set }) => {
      set.headers['Cache-Control'] = 'private, no-store';
      if (!validAppearance(body)) return status(422, { message: 'Effects require Xmas decorations' });
      return adminAppearance(await saveAppearance(body, session.sub, 'dashboard'));
    },
    {
      body: appearanceBody,
      response: { 200: adminSchema, 422: errorSchema },
      detail: { tags: ['AdminAppearance'], summary: 'Apply dashboard appearance settings' }
    }
  )
  .get(
    '/admin/appearance/:target/schedules',
    async ({ params, query, set }) => {
      set.headers['Cache-Control'] = 'private, no-store';
      return (await listSchedules(params.target, query.includeEnded ?? false)).map(presentSchedule);
    },
    {
      params: t.Object({ target: targetParam }),
      query: t.Object({ includeEnded: t.Optional(t.Boolean()) }),
      response: t.Array(scheduleSchema),
      detail: { tags: ['AdminAppearance'], summary: 'List theme schedules (running and upcoming by default)' }
    }
  )
  .post(
    '/admin/appearance/:target/schedules',
    async ({ params, body, session }) =>
      status(201, presentSchedule(await createSchedule(params.target, body, session.sub))),
    {
      params: t.Object({ target: targetParam }),
      body: scheduleBody,
      response: { 201: scheduleSchema, 409: conflictSchema, 422: errorSchema },
      detail: { tags: ['AdminAppearance'], summary: 'Schedule a theme for a time range' }
    }
  )
  .patch(
    '/admin/appearance/:target/schedules/:id',
    async ({ params, body, session }) =>
      presentSchedule(await updateSchedule(params.target, params.id, body, session.sub)),
    {
      params: t.Object({ target: targetParam, id: t.String({ minLength: 1 }) }),
      body: scheduleBody,
      response: { 200: scheduleSchema, 404: errorSchema, 409: conflictSchema, 422: errorSchema },
      detail: { tags: ['AdminAppearance'], summary: 'Update a theme schedule' }
    }
  )
  .delete(
    '/admin/appearance/:target/schedules/:id',
    async ({ params, session }) => {
      await deleteSchedule(params.target, params.id, session.sub);
      return status(204);
    },
    {
      params: t.Object({ target: targetParam, id: t.String({ minLength: 1 }) }),
      detail: { tags: ['AdminAppearance'], summary: 'Delete a theme schedule' }
    }
  );
