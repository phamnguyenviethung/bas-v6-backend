import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { McpApi } from './mcp.api';
import { ADDITIVE, DESTRUCTIVE, formatDate, quote, READ_ONLY, toolRegistrar } from './mcp.tool-helpers';

/** Tools gated by individual permissions, so any staff member may see them. */
export function registerContentTools(server: McpServer, client: McpApi): void {
  const add = toolRegistrar(server, client.actorId);

  add(
    'retry_classification',
    {
      description:
        'Chạy lại AI phân loại danh mục cho một confession (khi phân loại lỗi hoặc cần làm mới). Cần quyền confessions:manage.',
      input: { id: z.string().describe('ID của confession') },
      annotations: ADDITIVE,
      errorPrefix: 'Lỗi khi chạy lại phân loại'
    },
    async ({ id }) => {
      const result = await client.retryClassification(id);
      return { text: `Đã đưa confession \`${id}\` vào hàng đợi phân loại lại.`, data: result };
    }
  );

  add(
    'get_moderation_analytics',
    {
      description:
        'Thống kê kiểm duyệt theo khoảng thời gian: số bài gửi/xử lý, tỉ lệ duyệt/ẩn/từ chối, bài quá hạn, tuổi bài chờ, phân bố danh mục, số bài chính bạn đã xử lý. Cần quyền confessions:read.',
      input: {
        days: z
          .union([z.literal(1), z.literal(7), z.literal(15), z.literal(30), z.literal(90)])
          .optional()
          .default(7)
          .describe('Số ngày gần nhất: 1, 7, 15, 30 hoặc 90')
      },
      annotations: READ_ONLY,
      errorPrefix: 'Lỗi khi lấy thống kê'
    },
    async ({ days }) => {
      const a = await client.getModerationAnalytics(days);
      const topCategories = [...a.categories.items]
        .sort((x, y) => y.periodCount - x.periodCount)
        .slice(0, 5)
        .map((c) => `  - ${c.name}: ${c.periodCount}`);
      const text = [
        `# Thống kê kiểm duyệt ${a.period.days} ngày (${a.period.startDate} → ${a.period.endDate})`,
        `- **Gửi mới:** ${a.totals.submitted} · **Đã xử lý:** ${a.totals.processed} · **Có media:** ${a.totals.withMedia}`,
        `- **Hiện tại:** ${a.snapshot.pending} chờ duyệt (${a.snapshot.overdue} quá hạn), ${a.snapshot.published} đã duyệt, ${a.snapshot.hidden} ẩn, ${a.snapshot.rejected} từ chối`,
        `- **Bạn đã xử lý:** ${a.personal.processed} (duyệt ${a.personal.published}, ẩn ${a.personal.hidden}, từ chối ${a.personal.rejected})`,
        `- **Chưa phân loại trong kỳ:** ${a.categories.periodUncategorized}`,
        ...(topCategories.length ? ['- **Danh mục nổi bật:**', ...topCategories] : [])
      ].join('\n');
      return { text, data: a };
    }
  );

  add(
    'list_feedback',
    {
      description:
        'Danh sách góp ý / đánh giá sao từ người gửi confession, mới nhất trước. Hỗ trợ lọc theo số sao, có lời nhắn hay không, tìm theo nội dung. Cần quyền feedback:read.',
      input: {
        rating: z.number().int().min(1).max(5).optional().describe('Lọc theo số sao (1-5)'),
        hasMessage: z.boolean().optional().describe('true: chỉ góp ý có lời nhắn; false: chỉ đánh giá sao'),
        search: z.string().max(300).optional().describe('Tìm trong nội dung lời nhắn'),
        limit: z.number().int().min(1).max(50).optional().default(20).describe('Số bản ghi (1-50)'),
        offset: z.number().int().min(0).optional().default(0).describe('Vị trí bắt đầu (phân trang)')
      },
      annotations: READ_ONLY,
      errorPrefix: 'Lỗi khi lấy góp ý'
    },
    async (query) => {
      const page = await client.listFeedback(query);
      const lines = [
        `# Góp ý (${page.items.length}/${page.total}, offset ${page.offset}):`,
        ...page.items.map(
          (f) =>
            `- ${'⭐'.repeat(f.rating)} · ${formatDate(f.createdAt)}${f.message ? `\n${quote(f.message, '  ')}` : ''}`
        )
      ];
      if (page.offset + page.items.length < page.total)
        lines.push(`\n*Còn tiếp — gọi lại với offset = ${page.offset + page.items.length}.*`);
      return { text: lines.join('\n'), data: page };
    }
  );

  add(
    'get_feedback_summary',
    {
      description:
        'Tổng hợp góp ý: tổng số, số có lời nhắn, điểm trung bình, phân bố theo số sao. Cần quyền feedback:read.',
      input: {},
      annotations: READ_ONLY,
      errorPrefix: 'Lỗi khi lấy tổng hợp góp ý'
    },
    async () => {
      const s = await client.getFeedbackSummary();
      const text = [
        '# Tổng hợp góp ý',
        `- **Tổng số:** ${s.total} (có lời nhắn: ${s.withMessage})`,
        `- **Điểm trung bình:** ${s.averageRating ?? '—'}`,
        ...s.distribution.map((d) => `- ${d.rating}⭐: ${d.count}`)
      ].join('\n');
      return { text, data: s };
    }
  );

  add(
    'list_faqs',
    {
      description:
        'Đọc danh sách FAQ (câu hỏi thường gặp) theo đúng thứ tự hiển thị, kèm câu trả lời dạng văn bản (answerText). Cần quyền content:manage.',
      input: {},
      annotations: READ_ONLY,
      errorPrefix: 'Lỗi khi đọc FAQ'
    },
    async () => {
      const faqs = await client.listFaqs();
      const text = [
        `# FAQ (${faqs.items.length} mục, revision ${faqs.revision}):`,
        ...faqs.items.map(
          (item, i) =>
            `${i + 1}. **${item.question}** (\`${item.id}\`)${item.visible ? '' : ' [ẩn]'}\n   ${item.answerText.replace(/\n/g, '\n   ')}`
        )
      ].join('\n');
      return { text, data: faqs };
    }
  );

  add(
    'upsert_faq',
    {
      description:
        'Thêm FAQ mới (bỏ trống id) hoặc sửa FAQ có sẵn (truyền id). Câu trả lời là văn bản thường: dòng trống tách đoạn, xuống dòng đơn giữ nguyên. Lưu ý: sửa sẽ ghi đè định dạng (đậm, màu) cũ của câu trả lời. Cần quyền content:manage.',
      input: {
        id: z.string().min(1).optional().describe('ID FAQ cần sửa; bỏ trống để thêm mới'),
        question: z.string().min(1).describe('Câu hỏi'),
        answer: z.string().min(1).describe('Câu trả lời (văn bản thường)'),
        visible: z
          .boolean()
          .optional()
          .describe('Hiển thị công khai hay không (mặc định: giữ nguyên, hoặc true nếu thêm mới)'),
        position: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Vị trí (0 = đầu danh sách). Bỏ trống: giữ vị trí cũ, hoặc cuối danh sách nếu thêm mới')
      },
      annotations: DESTRUCTIVE,
      errorPrefix: 'Lỗi khi lưu FAQ'
    },
    async (input) => {
      const faqs = await client.upsertFaq(input);
      return {
        text: `Đã ${input.id ? 'cập nhật' : 'thêm'} FAQ "${input.question.trim()}". Danh sách hiện có ${faqs.items.length} mục (revision ${faqs.revision}).`,
        data: faqs
      };
    }
  );

  add(
    'delete_faq',
    {
      description: 'Xóa một FAQ theo id. Cần quyền content:manage.',
      input: { id: z.string().min(1).describe('ID FAQ cần xóa') },
      annotations: DESTRUCTIVE,
      errorPrefix: 'Lỗi khi xóa FAQ'
    },
    async ({ id }) => {
      const faqs = await client.deleteFaq(id);
      return { text: `Đã xóa FAQ \`${id}\`. Còn ${faqs.items.length} mục.`, data: faqs };
    }
  );

  add(
    'list_permissions',
    {
      description:
        'Danh mục các quyền (permission) có thể gán cho role, kèm mô tả. Dùng khi tạo/sửa role. Super Admin luôn có toàn bộ quyền.',
      input: {},
      annotations: READ_ONLY,
      errorPrefix: 'Lỗi khi lấy danh sách quyền'
    },
    async () => {
      const permissions = client.listPermissions();
      const text = [
        '# Danh mục quyền:',
        ...permissions.map(
          (p) =>
            `- \`${p.code}\` — **${p.name}**: ${p.description}${p.includes.length ? ` (bao gồm ${p.includes.join(', ')})` : ''}`
        )
      ].join('\n');
      return { text, data: permissions };
    }
  );
}
