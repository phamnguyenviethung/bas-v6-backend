import type { FaqDocument } from '../faqs/faq.schema';

type Paragraph = FaqDocument['content'][number];
type Inline = NonNullable<Paragraph['content']>[number];

/** Blank lines separate paragraphs; single newlines become hard breaks. */
export function faqTextToDoc(text: string): FaqDocument {
  const paragraphs = text
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block): Paragraph => {
      const content: Inline[] = [];
      block.split('\n').forEach((line, index) => {
        if (index > 0) content.push({ type: 'hardBreak' });
        const text = line.trimEnd();
        if (text) content.push({ type: 'text', text });
      });
      return { type: 'paragraph', content };
    });
  return { type: 'doc', content: paragraphs.length ? paragraphs : [{ type: 'paragraph' }] };
}

export function faqDocToText(doc: FaqDocument): string {
  return doc.content
    .map((paragraph) => (paragraph.content ?? []).map((node) => (node.type === 'text' ? node.text : '\n')).join(''))
    .join('\n\n');
}
