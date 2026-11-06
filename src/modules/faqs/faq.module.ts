import { Elysia, status, t, ValidationError } from 'elysia';
import { Value } from '@sinclair/typebox/value';
import { authorized } from '@/lib/auth-guard';
import { Role } from '@/lib/staff-access';
import { faqAdminSchema, faqPublicSchema, faqWriteSchema, validFaqItems } from './faq.schema';
import { readFaqs, saveFaqs } from './faq.service';

const errorSchema = t.Object({ message: t.String() });
const adminRecord = (row: Awaited<ReturnType<typeof readFaqs>>) => ({
  items: row.items,
  revision: row.revision,
  updatedAt: row.updatedAt,
  updatedBy: row.updatedBy
});
export const faqModule = new Elysia({ name: 'modules.faqs' })
  .onError(({ code }) => {
    if (code === 'UNKNOWN') return status(503, { message: 'FAQs temporarily unavailable' });
  })
  .get(
    '/faqs',
    async ({ set }) => {
      set.headers['Cache-Control'] = 'no-store';
      const record = await readFaqs();
      return {
        items: record.items.filter((item) => item.visible).map(({ id, question, answer }) => ({ id, question, answer }))
      };
    },
    { response: faqPublicSchema, detail: { tags: ['Faqs'], summary: 'Read published FAQs' } }
  )
  .use(authorized(Role.ADMIN))
  .get(
    '/admin/faqs',
    async ({ set }) => {
      set.headers['Cache-Control'] = 'private, no-store';
      return adminRecord(await readFaqs());
    },
    { response: faqAdminSchema, detail: { tags: ['AdminFaqs'], summary: 'Read FAQ configuration' } }
  )
  .put(
    '/admin/faqs',
    async ({ body, session, set }) => {
      set.headers['Cache-Control'] = 'private, no-store';
      if (!validFaqItems(body.items))
        return status(422, { message: 'Câu hỏi và câu trả lời không được trống; ID không được trùng.' });
      const row = await saveFaqs(body, session.sub);
      if (!row)
        return status(409, { message: 'FAQ đã được cập nhật ở nơi khác. Tải bản mới để so sánh trước khi lưu lại.' });
      return adminRecord(row);
    },
    {
      // Validate before Elysia normalizes/strips unknown JSON properties.
      transform: ({ body }) => {
        if (!Value.Check(faqWriteSchema, body)) throw new ValidationError('body', faqWriteSchema, body);
      },
      body: faqWriteSchema,
      response: { 200: faqAdminSchema, 409: errorSchema, 422: errorSchema },
      detail: { tags: ['AdminFaqs'], summary: 'Apply the ordered FAQ list atomically' }
    }
  );
