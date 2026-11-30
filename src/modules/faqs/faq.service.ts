import { and, eq, sql } from 'drizzle-orm';
import db from '@/lib/db/orm';
import { siteFaqs } from '@/lib/db/schema';
import type { FaqWrite } from './faq.schema';

export async function readFaqs() {
  const [row] = await db.select().from(siteFaqs).where(eq(siteFaqs.id, 'confessions'));
  if (!row) throw new Error('FAQ configuration missing');
  return row;
}

export function saveFaqs(input: FaqWrite, actor: string) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(siteFaqs)
      .set({
        items: input.items.map((item) => ({ ...item, question: item.question.trim() })),
        revision: sql`${siteFaqs.revision} + 1`,
        updatedAt: new Date(),
        updatedBy: actor
      })
      .where(and(eq(siteFaqs.id, 'confessions'), eq(siteFaqs.revision, input.revision)))
      .returning();
    return row ?? null;
  });
}
