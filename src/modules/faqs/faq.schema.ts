import { t } from 'elysia';

const exact = { additionalProperties: false };
export const faqColorSchema = t.Union([
  t.Literal('var(--faq-color-red)'),
  t.Literal('var(--faq-color-orange)'),
  t.Literal('var(--faq-color-green)'),
  t.Literal('var(--faq-color-blue)'),
  t.Literal('var(--faq-color-purple)')
]);
const markSchema = t.Union([
  t.Object({ type: t.Literal('bold') }, exact),
  t.Object({ type: t.Literal('italic') }, exact),
  t.Object({ type: t.Literal('textStyle'), attrs: t.Object({ color: faqColorSchema }, exact) }, exact)
]);
export const faqDocumentSchema = t.Object(
  {
    type: t.Literal('doc'),
    content: t.Array(
      t.Object(
        {
          type: t.Literal('paragraph'),
          content: t.Optional(
            t.Array(
              t.Union([
                t.Object(
                  { type: t.Literal('text'), text: t.String({ minLength: 1 }), marks: t.Optional(t.Array(markSchema)) },
                  exact
                ),
                t.Object({ type: t.Literal('hardBreak') }, exact)
              ])
            )
          )
        },
        exact
      ),
      { minItems: 1 }
    )
  },
  exact
);
export const faqItemSchema = t.Object(
  {
    id: t.String({ format: 'uuid' }),
    question: t.String({ minLength: 1 }),
    answer: faqDocumentSchema,
    visible: t.Boolean()
  },
  exact
);
export const faqItemsSchema = t.Array(faqItemSchema);
export const faqWriteSchema = t.Object({ revision: t.Integer({ minimum: 0 }), items: faqItemsSchema }, exact);
export const faqAdminSchema = t.Object(
  {
    ...faqWriteSchema.properties,
    updatedAt: t.Date(),
    updatedBy: t.Nullable(t.String())
  },
  exact
);
export const faqPublicSchema = t.Object(
  {
    items: t.Array(
      t.Object(
        {
          id: t.String(),
          question: t.String(),
          answer: faqDocumentSchema
        },
        exact
      )
    )
  },
  exact
);
export type FaqDocument = typeof faqDocumentSchema.static;
export type FaqItem = typeof faqItemSchema.static;
export type FaqWrite = typeof faqWriteSchema.static;

export function validFaqItems(items: FaqItem[]) {
  return (
    new Set(items.map((item) => item.id)).size === items.length &&
    items.every(
      (item) =>
        item.question.trim().length > 0 &&
        item.answer.content.some((paragraph) =>
          paragraph.content?.some((node) => node.type === 'text' && node.text.trim().length > 0)
        )
    )
  );
}
