import { Elysia, status, t } from 'elysia';
import { authorized } from '@/lib/auth-guard';
import { Role } from '@/lib/staff-access';
import { sessionHasRole } from '@/lib/session-resolver';
import { CategoryError, categorySchema } from './category.schema';
import { deleteCategory, listCategories, saveCategory } from './category.service';
const fields = {
  name: t.String({ minLength: 1, maxLength: 200 }),
  description: t.Optional(t.Nullable(t.String({ maxLength: 2000 }))),
  isActive: t.Optional(t.Boolean())
};
export const categoryModule = new Elysia({
  name: 'modules.confession-categories',
  prefix: '/admin/confession-categories'
})
  .onError(({ error }) => {
    if (error instanceof CategoryError) return status(error.status, { message: error.message });
  })
  .use(authorized(Role.STAFF, Role.ADMIN))
  .get(
    '/',
    ({ query }) =>
      listCategories({
        search: query.search,
        isActive: query.isActive === undefined ? undefined : query.isActive === 'true'
      }),
    {
      query: t.Object({
        search: t.Optional(t.String({ maxLength: 200 })),
        isActive: t.Optional(t.Union([t.Literal('true'), t.Literal('false')]))
      }),
      response: t.Object({ categories: t.Array(categorySchema) }),
      detail: { tags: ['ConfessionCategories'], summary: 'List confession categories' }
    }
  )
  .onBeforeHandle(({ session }) => {
    if (!sessionHasRole(session, [Role.ADMIN])) return status(403, { message: 'Forbidden' });
  })
  .post('/', async ({ body }) => status(201, await saveCategory(undefined, body)), {
    body: t.Object(fields, { additionalProperties: false }),
    response: { 201: t.Object({ category: categorySchema }) },
    detail: { tags: ['ConfessionCategories'], summary: 'Create a confession category' }
  })
  .patch('/:id', ({ params, body }) => saveCategory(params.id, body), {
    params: t.Object({ id: t.String({ minLength: 1 }) }),
    body: t.Partial(t.Object(fields, { additionalProperties: false, minProperties: 1 })),
    response: t.Object({ category: categorySchema }),
    detail: { tags: ['ConfessionCategories'], summary: 'Update a confession category' }
  })
  .delete('/:id', ({ params }) => deleteCategory(params.id), {
    params: t.Object({ id: t.String({ minLength: 1 }) }),
    response: t.Object({ success: t.Boolean() }),
    detail: { tags: ['ConfessionCategories'], summary: 'Delete an unused confession category' }
  });
