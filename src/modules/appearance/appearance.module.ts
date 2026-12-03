import { StaffError } from '../staff/staff.rules';
import { Elysia, status, t } from 'elysia';
import { superAdmin } from '@/lib/auth-guard';
import { publicAppearance, validAppearance } from './appearance.rules';
import { readAppearance, saveAppearance } from './appearance.service';
const fields = {
  themeId: t.Union([t.Literal('default'), t.Literal('xmas')]),
  decorEnabled: t.Boolean(),
  effectsEnabled: t.Boolean()
};
const publicSchema = t.Object(fields, { additionalProperties: false });
const adminSchema = t.Object({ ...fields, updatedAt: t.Nullable(t.Date()), updatedBy: t.Nullable(t.String()) });
function adminAppearance(row: Awaited<ReturnType<typeof readAppearance>>) {
  return { ...publicAppearance(row), updatedAt: row.updatedAt, updatedBy: row.updatedBy };
}
export const appearanceModule = new Elysia({ name: 'modules.appearance' })
  .onError(({ code, error }) => {
    if (error instanceof StaffError) return status(error.status, { message: error.message });
    if (code === 'UNKNOWN') return status(503, { message: 'Appearance temporarily unavailable' });
  })
  .get(
    '/site-appearance',
    async ({ set }) => {
      set.headers['Cache-Control'] = 'no-store';
      return publicAppearance(await readAppearance('confessions'));
    },
    { response: publicSchema, detail: { tags: ['Appearance'], summary: 'Read public Confessions appearance' } }
  )
  .get(
    '/dashboard-appearance',
    async ({ set }) => {
      set.headers['Cache-Control'] = 'no-store';
      return publicAppearance(await readAppearance('dashboard'));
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
      body: publicSchema,
      response: { 200: adminSchema, 422: t.Object({ message: t.String() }) },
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
      body: publicSchema,
      response: { 200: adminSchema, 422: t.Object({ message: t.String() }) },
      detail: { tags: ['AdminAppearance'], summary: 'Apply dashboard appearance settings' }
    }
  );
