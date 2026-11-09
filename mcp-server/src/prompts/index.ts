import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { BasApiClient } from '../client/api-client.js';

export function registerAllPrompts(server: McpServer, client: BasApiClient): void {
  // Prompt 1: review_confessions_batch
  server.registerPrompt(
    'review_confessions_batch',
    {
      description:
        'Quy trình tự động lấy danh sách confessions chờ duyệt (pending), phân tích nội dung, đánh giá vi phạm tiêu chuẩn và đề xuất duyệt/từ chối.',
      argsSchema: {
        limit: z
          .number()
          .min(1)
          .max(30)
          .optional()
          .default(10)
          .describe('Số lượng bài cần lấy để kiểm duyệt (mặc định 10)')
      }
    },
    async ({ limit }) => {
      let pendingListText = '';
      try {
        const page = await client.listConfessions({ status: 'pending', limit: limit || 10 });
        pendingListText = JSON.stringify(
          page.items.map((item) => ({
            id: item.id,
            content: item.content,
            createdAt: item.createdAt,
            mediaCount: item.media.length,
            categories: item.categories.map((c) => c.name),
            aiHighlight: item.aiHighlight?.summary
          })),
          null,
          2
        );
      } catch (err) {
        pendingListText = `(Không thể tự động nạp danh sách: ${err}. Vui lòng gọi tool list_confessions)`;
      }

      const promptText = `Bạn là trợ lý kiểm duyệt nội dung cho nền tảng BAS Confessions.
Dưới đây là danh sách các confession đang chờ duyệt (pending):

\`\`\`json
${pendingListText}
\`\`\`

Nhiệm vụ của bạn:
1. Đọc kỹ từng confession, kiểm tra tiêu chuẩn cộng đồng:
   - Nghiêm cấm: Ngôn từ thù ghét, quấy rối, xúc phạm cá nhân có định danh, bôi nhọ danh dự, lộ thông tin cá nhân (doxxing/SĐT/địa chỉ), nội dung 18+ đồi trụy.
   - Chấp nhận: Tâm sự tình cảm, chuyện học tập, chia sẻ đời sống học đường/sinh viên lành mạnh.
2. Với mỗi confession, đưa ra:
   - ID confession
   - Tóm tắt 1 câu
   - Đánh giá vi phạm (nếu có)
   - Đề xuất: **DUYỆT (Approve)** hoặc **TỪ CHỐI (Reject)** kèm lý do ngắn gọn.
3. Hỏi xác nhận người kiểm duyệt trước khi gọi tool \`approve_confessions\` hoặc \`reject_confession\` để thực thi.`;

      return {
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: promptText
            }
          }
        ]
      };
    }
  );

  // Prompt 2: audit_confession
  server.registerPrompt(
    'audit_confession',
    {
      description:
        'Xem xét chi tiết và kiểm toán toàn diện một confession theo ID (lịch sử duyệt, người duyệt, nội dung, AI highlight).',
      argsSchema: {
        id: z.string().describe('ID của confession cần kiểm toán')
      }
    },
    async ({ id }) => {
      return {
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: `Vui lòng sử dụng tool \`get_confession_detail\` và \`get_confession_history\` đối với confession ID \`${id}\`. Sau đó phân tích nội dung, tóm tắt diễn biến kiểm duyệt và báo cáo cho tôi.`
            }
          }
        ]
      };
    }
  );
}
