import { Elysia, status, t } from 'elysia';
import { permitted } from '@/lib/auth-guard';
import { superAdminDenied } from '@/lib/access-guards';
import { CATEGORY_ICON_MAX_LENGTH } from './category.constants';
import { CategoryError, categorySchema, categoryStyleSchema } from './category.schema';
import { deleteCategory, listCategories, saveCategory } from './category.service';
const fields = {
  name: t.String({ minLength: 1, maxLength: 200 }),
  description: t.Optional(t.Nullable(t.String({ maxLength: 2000 }))),
  icon: t.Optional(t.Nullable(t.String({ maxLength: CATEGORY_ICON_MAX_LENGTH }))),
  color: t.Optional(t.Nullable(t.String({ maxLength: 7 }))),
  style: t.Optional(t.Nullable(categoryStyleSchema)),
  isActive: t.Optional(t.Boolean())
};
export const categoryModule = new Elysia({
  name: 'modules.confession-categories',
  prefix: '/admin/confession-categories'
})
  .onError(({ error }) => {
    if (error instanceof CategoryError) return status(error.status, { message: error.message });
  })
  .use(permitted('confessions:read'))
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
  .onBeforeHandle(({ session }) => superAdminDenied(session))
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
