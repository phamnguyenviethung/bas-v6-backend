import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { BasApiClient } from '../client/api-client.js';

export function registerAllTools(server: McpServer, client: BasApiClient): void {
  // 1. get_moderation_summary
  server.registerTool(
    'get_moderation_summary',
    {
      description:
        'Lấy tổng quan số lượng confession theo từng trạng thái (tổng số, đang chờ duyệt - pending, đã duyệt - published, ẩn - hidden, từ chối - rejected).',
      inputSchema: {}
    },
    async () => {
      try {
        const summary = await client.getModerationSummary();
        const text = [
          '# Confession Moderation Summary',
          `- **Tổng số confession:** ${summary.total}`,
          `- ⏳ **Đang chờ duyệt (pending):** ${summary.pending}`,
          `- ✅ **Đã duyệt / Xuất bản (published):** ${summary.published}`,
          `- 🚫 **Đã từ chối (rejected):** ${summary.rejected}`,
          `- 👁️ **Đang ẩn (hidden):** ${summary.hidden}`
        ].join('\n');

        return {
          content: [
            { type: 'text', text },
            { type: 'text', text: JSON.stringify(summary, null, 2) }
          ]
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [{ type: 'text', text: `Lỗi khi lấy summary: ${message}` }]
        };
      }
    }
  );

  // 2. list_confessions
  server.registerTool(
    'list_confessions',
    {
      description:
        'Lấy danh sách confession để xem và duyệt. Mặc định lấy các bài "pending" (chờ duyệt). Hỗ trợ tìm kiếm từ khóa, giới hạn số lượng và phân trang keyset.',
      inputSchema: {
        status: z
          .enum(['pending', 'published', 'hidden', 'rejected', 'all'])
          .optional()
          .default('pending')
          .describe('Trạng thái confession cần lọc: pending, published, hidden, rejected, all'),
        search: z.string().optional().describe('Từ khóa tìm kiếm theo nội dung confession hoặc ID'),
        limit: z
          .number()
          .min(1)
          .max(50)
          .optional()
          .default(10)
          .describe('Số lượng bài cần lấy (tối đa 50, mặc định 10)'),
        cursor: z.string().optional().describe('Cursor phân trang lấy từ kết quả lần trước (nextCursor)')
      }
    },
    async ({ status, search, limit, cursor }) => {
      try {
        const page = await client.listConfessions({
          status: status === 'all' ? undefined : status,
          search,
          limit,
          cursor
        });

        if (page.items.length === 0) {
          return {
            content: [
              {
                type: 'text',
                text: `Không có confession nào thỏa mãn điều kiện (status: ${status}${search ? `, search: "${search}"` : ''}).`
              }
            ]
          };
        }

        const lines = [
          `# Danh sách Confessions (${page.items.length} bài) [Filter: ${status}]`,
          ...(page.nextCursor ? [`*nextCursor cho trang tiếp theo:* \`${page.nextCursor}\`\n`] : [])
        ];

        page.items.forEach((item, index) => {
          const excerpt = item.content.length > 200 ? `${item.content.slice(0, 200)}...` : item.content;
          const mediaInfo = item.media.length > 0 ? ` 📷 ${item.media.length} media` : '';
          const cats = item.categories.map((c) => `#${c.name}`).join(' ');
          const date = new Date(item.createdAt).toLocaleString('vi-VN');

          lines.push(
            `### ${index + 1}. [${item.status.toUpperCase()}] ID: \`${item.id}\``,
            `- **Ngày gửi:** ${date}${mediaInfo}`,
            cats ? `- **Danh mục:** ${cats}` : '- **Danh mục:** Chưa phân loại',
            item.aiHighlight?.summary ? `- **AI tóm tắt:** ${item.aiHighlight.summary}` : '',
            `- **Nội dung:**\n> ${excerpt.replace(/\n/g, '\n> ')}`,
            ''
          );
        });

        return {
          content: [
            { type: 'text', text: lines.filter(Boolean).join('\n') },
            { type: 'text', text: JSON.stringify(page, null, 2) }
          ]
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [{ type: 'text', text: `Lỗi khi lấy danh sách confession: ${message}` }]
        };
      }
    }
  );

  // 3. get_confession_detail
  server.registerTool(
    'get_confession_detail',
    {
      description:
        'Xem đầy đủ thông tin chi tiết của 1 confession theo ID (nội dung gốc, tất cả hình ảnh/video, phân loại AI, điểm nhạy cảm / điểm mấu chốt, lịch sử kiểm duyệt).',
      inputSchema: {
        id: z.string().describe('ID của confession cần xem chi tiết')
      }
    },
    async ({ id }) => {
      try {
        const [cfs, history] = await Promise.all([
          client.getConfession(id),
          client.getConfessionHistory(id).catch(() => [])
        ]);

        const lines = [
          `# Chi tiết Confession: \`${cfs.id}\``,
          `- **Trạng thái:** ${cfs.status.toUpperCase()}`,
          `- **Thời gian gửi:** ${new Date(cfs.createdAt).toLocaleString('vi-VN')}`,
          `- **Người áp trạng thái:** ${cfs.statusAppliedBy.nickname || cfs.statusAppliedBy.kind}`,
          `- **Danh mục:** ${cfs.categories.length ? cfs.categories.map((c) => c.name).join(', ') : 'Chưa gắn nhãn'}`,
          '',
          '## Nội dung đầy đủ:',
          '```text',
          cfs.content,
          '```'
        ];

        if (cfs.media.length > 0) {
          lines.push('', '## File đính kèm (Media):');
          cfs.media.forEach((m, idx) => {
            lines.push(
              `${idx + 1}. [${m.type.toUpperCase()}] ${m.url} (${m.format || 'unknown'}, ${m.bytes ? `${Math.round(m.bytes / 1024)} KB` : ''})`
            );
          });
        }

        if (cfs.aiHighlight) {
          lines.push(
            '',
            '## AI Phân tích & Tóm tắt:',
            `- **Tóm tắt:** ${cfs.aiHighlight.summary}`,
            `- **Model:** ${cfs.aiHighlight.model}`
          );
          if (cfs.aiHighlight.highlights?.length) {
            lines.push('- **Các điểm cần chú ý / Nhạy cảm:**');
            cfs.aiHighlight.highlights.forEach((h) => {
              lines.push(`  - [${h.kind.toUpperCase()}] "${h.text}": ${h.reason}`);
            });
          }
        }

        if (history.length > 0) {
          lines.push('', '## Lịch sử kiểm duyệt (Audit Trail):');
          history.forEach((h) => {
            lines.push(
              `- ${new Date(h.createdAt).toLocaleString('vi-VN')}: **${h.fromStatus || 'gốc'}** ➔ **${h.toStatus}** bởi *${h.actor.nickname || h.actor.kind}*${h.reason ? ` (Lý do: ${h.reason})` : ''}`
            );
          });
        }

        return {
          content: [
            { type: 'text', text: lines.join('\n') },
            { type: 'text', text: JSON.stringify({ confession: cfs, history }, null, 2) }
          ]
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [{ type: 'text', text: `Lỗi khi lấy chi tiết confession ${id}: ${message}` }]
        };
      }
    }
  );

  // 4. approve_confessions
  server.registerTool(
    'approve_confessions',
    {
      description: 'Duyệt và xuất bản một hoặc nhiều confession đang ở trạng thái pending (chuyển sang published).',
      inputSchema: {
        ids: z
          .array(z.string().min(1))
          .min(1)
          .max(50)
          .describe('Mảng chứa các ID confession cần duyệt xuất bản (tối đa 50 ID)')
      }
    },
    async ({ ids }) => {
      try {
        const result = await client.approveConfessions(ids);
        return {
          content: [
            {
              type: 'text',
              text:
                `✅ Đã duyệt thành công ${result.approvedIds.length} confession:\n` +
                result.approvedIds.map((id) => `- \`${id}\``).join('\n')
            },
            { type: 'text', text: JSON.stringify(result, null, 2) }
          ]
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: `❌ Lỗi khi duyệt confession [${ids.join(', ')}]: ${message}. (Lưu ý: Chỉ những bài còn ở trạng thái pending mới có thể duyệt).`
            }
          ]
        };
      }
    }
  );

  // 5. reject_confession
  server.registerTool(
    'reject_confession',
    {
      description:
        'Từ chối một confession (chuyển sang trạng thái rejected), kèm theo lý do từ chối để lưu vào lịch sử kiểm duyệt.',
      inputSchema: {
        id: z.string().describe('ID của confession cần từ chối'),
        reason: z
          .string()
          .max(300)
          .optional()
          .describe('Lý do từ chối (ví dụ: Vi phạm tiêu chuẩn cộng đồng, công kích cá nhân, lộ thông tin bí mật...)')
      }
    },
    async ({ id, reason }) => {
      try {
        const result = await client.updateConfessionStatus(id, 'rejected', reason);
        return {
          content: [
            {
              type: 'text',
              text: `🚫 Đã từ chối confession \`${id}\`.\n- Trạng thái hiện tại: REJECTED\n- Lý do: ${reason || 'Không ghi rõ lý do'}`
            },
            { type: 'text', text: JSON.stringify(result, null, 2) }
          ]
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [{ type: 'text', text: `❌ Lỗi khi từ chối confession ${id}: ${message}` }]
        };
      }
    }
  );

  // 6. update_confession_status
  server.registerTool(
    'update_confession_status',
    {
      description: 'Cập nhật trạng thái confession linh hoạt sang pending, published, hidden hoặc rejected kèm lý do.',
      inputSchema: {
        id: z.string().describe('ID của confession'),
        status: z
          .enum(['pending', 'published', 'hidden', 'rejected'])
          .describe('Trạng thái mới: pending | published | hidden | rejected'),
        reason: z.string().max(300).optional().describe('Lý do thay đổi trạng thái (tối đa 300 ký tự)')
      }
    },
    async ({ id, status, reason }) => {
      try {
        const result = await client.updateConfessionStatus(id, status, reason);
        return {
          content: [
            {
              type: 'text',
              text: `Đã cập nhật trạng thái confession \`${id}\` thành **${status.toUpperCase()}**${reason ? ` (Lý do: ${reason})` : ''}.`
            },
            { type: 'text', text: JSON.stringify(result, null, 2) }
          ]
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [{ type: 'text', text: `Lỗi khi cập nhật trạng thái confession ${id}: ${message}` }]
        };
      }
    }
  );

  // 7. get_confession_history
  server.registerTool(
    'get_confession_history',
    {
      description:
        'Xem nhật ký kiểm duyệt (audit history) của một confession: ai đã đổi trạng thái, từ trạng thái nào sang trạng thái nào, lý do và thời điểm.',
      inputSchema: {
        id: z.string().describe('ID của confession')
      }
    },
    async ({ id }) => {
      try {
        const history = await client.getConfessionHistory(id);
        if (history.length === 0) {
          return {
            content: [{ type: 'text', text: `Confession \`${id}\` chưa có lịch sử thay đổi trạng thái.` }]
          };
        }

        const lines = [
          `# Lịch sử kiểm duyệt confession \`${id}\` (${history.length} sự kiện):`,
          ...history.map((h, i) => {
            const time = new Date(h.createdAt).toLocaleString('vi-VN');
            const actor = h.actor.nickname ? `${h.actor.nickname} (${h.actor.kind})` : h.actor.kind;
            return `${i + 1}. [${time}] **${h.fromStatus || 'Khởi tạo'}** ➔ **${h.toStatus}**\n   - Người thực hiện: *${actor}*\n   - Lý do: ${h.reason || 'Không có'}`;
          })
        ];

        return {
          content: [
            { type: 'text', text: lines.join('\n') },
            { type: 'text', text: JSON.stringify(history, null, 2) }
          ]
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [{ type: 'text', text: `Lỗi khi lấy lịch sử confession ${id}: ${message}` }]
        };
      }
    }
  );

  // 8. get_pending_insights
  server.registerTool(
    'get_pending_insights',
    {
      description:
        'Xem phân tích chi tiết hàng đợi confession đang chờ duyệt: phân bố theo độ tuổi/thời gian chờ và phân bố theo chủ đề/danh mục.',
      inputSchema: {}
    },
    async () => {
      try {
        const insights = await client.getPendingInsights();
        return {
          content: [
            { type: 'text', text: '# Phân tích hàng đợi Pending Confessions:' },
            { type: 'text', text: JSON.stringify(insights, null, 2) }
          ]
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [{ type: 'text', text: `Lỗi khi lấy pending insights: ${message}` }]
        };
      }
    }
  );

  // 9. request_ai_highlight
  server.registerTool(
    'request_ai_highlight',
    {
      description:
        'Yêu cầu AI tóm tắt nội dung và bóc tách các đoạn nhạy cảm (sensitive) hoặc điểm chính (key) của confession để hỗ trợ kiểm duyệt nhanh.',
      inputSchema: {
        id: z.string().describe('ID của confession')
      }
    },
    async ({ id }) => {
      try {
        const highlight = await client.requestAiHighlight(id);
        const lines = [
          `# Kết quả AI Highlight cho confession \`${id}\`:`,
          `- **Tóm tắt:** ${highlight.summary}`,
          `- **Model sử dụng:** ${highlight.model}`
        ];

        if (highlight.highlights?.length) {
          lines.push('', '### Các đoạn văn bản quan trọng / nhạy cảm:');
          highlight.highlights.forEach((h, i) => {
            lines.push(`${i + 1}. [${h.kind.toUpperCase()}] "${h.text}"\n   ➔ Lý do: ${h.reason}`);
          });
        }

        return {
          content: [
            { type: 'text', text: lines.join('\n') },
            { type: 'text', text: JSON.stringify(highlight, null, 2) }
          ]
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [{ type: 'text', text: `Lỗi khi yêu cầu AI highlight cho ${id}: ${message}` }]
        };
      }
    }
  );

  // 10. list_categories
  server.registerTool(
    'list_categories',
    {
      description:
        'Lấy danh sách các danh mục confession (chủ đề) trong hệ thống để tham chiếu khi duyệt hoặc phân loại bài.',
      inputSchema: {
        search: z.string().optional().describe('Tìm kiếm theo tên danh mục'),
        isActive: z.boolean().optional().describe('Lọc danh mục còn hoạt động hay không')
      }
    },
    async ({ search, isActive }) => {
      try {
        const { categories } = await client.listCategories({ search, isActive });
        const lines = [
          `# Danh mục Confession (${categories.length} danh mục):`,
          ...categories.map(
            (c) => `- **${c.name}** (\`${c.id}\`) - slug: \`${c.slug}\`${c.description ? ` - ${c.description}` : ''}`
          )
        ];

        return {
          content: [
            { type: 'text', text: lines.join('\n') },
            { type: 'text', text: JSON.stringify(categories, null, 2) }
          ]
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [{ type: 'text', text: `Lỗi khi lấy danh mục: ${message}` }]
        };
      }
    }
  );

  // 11. update_confession_categories
  server.registerTool(
    'update_confession_categories',
    {
      description: 'Gán hoặc thay đổi các danh mục (chủ đề) cho confession bằng danh sách category IDs.',
      inputSchema: {
        id: z.string().describe('ID của confession'),
        categoryIds: z.array(z.string().min(1)).describe('Danh sách category IDs cần gán')
      }
    },
    async ({ id, categoryIds }) => {
      try {
        const result = await client.updateConfessionCategories(id, categoryIds);
        return {
          content: [
            {
              type: 'text',
              text: `✅ Đã cập nhật danh mục cho confession \`${id}\`: ${categoryIds.join(', ')}`
            },
            { type: 'text', text: JSON.stringify(result, null, 2) }
          ]
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [{ type: 'text', text: `Lỗi khi cập nhật danh mục cho confession ${id}: ${message}` }]
        };
      }
    }
  );

  // 12. check_auth_status
  server.registerTool(
    'check_auth_status',
    {
      description:
        'Kiểm tra kết nối và thông tin tài khoản nhân sự / kiểm duyệt viên đang đăng nhập vào Dashboard (quyền hạn, vai trò, tên, email).',
      inputSchema: {}
    },
    async () => {
      try {
        const me = await client.getStaffMe();
        const { user } = me;
        const roles = user.roles.map((r) => r.name || r.code).join(', ');
        const text = [
          '# Thông tin phiên đăng nhập kiểm duyệt viên:',
          `- **Tên:** ${user.name}`,
          `- **Email:** ${user.email}`,
          `- **Super Admin:** ${user.isSuperAdmin ? 'Có' : 'Không'}`,
          `- **Vai trò:** ${roles || 'Chưa gán vai trò'}`,
          `- **Quyền hạn:** ${user.permissions.join(', ')}`,
          `- **Trạng thái hoạt động:** ${user.profile?.isActive ? 'Đang hoạt động' : 'Tạm khóa'}`
        ].join('\n');

        return {
          content: [
            { type: 'text', text },
            { type: 'text', text: JSON.stringify(me, null, 2) }
          ]
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [{ type: 'text', text: `Chưa đăng nhập hoặc kết nối API thất bại: ${message}` }]
        };
      }
    }
  );
}
