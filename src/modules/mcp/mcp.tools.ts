import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { McpApi } from './mcp.api';
import { ADDITIVE, DESTRUCTIVE, formatDate, quote, READ_ONLY, toolRegistrar } from './mcp.tool-helpers';

export function registerAllTools(server: McpServer, client: McpApi): void {
  const add = toolRegistrar(server, client.actorId);

  add(
    'get_moderation_summary',
    {
      description:
        'Lấy tổng quan số lượng confession theo từng trạng thái (tổng số, đang chờ duyệt - pending, đã duyệt - published, ẩn - hidden, từ chối - rejected).',
      input: {},
      annotations: READ_ONLY,
      errorPrefix: 'Lỗi khi lấy summary'
    },
    async () => {
      const summary = await client.getModerationSummary();
      const text = [
        '# Confession Moderation Summary',
        `- **Tổng số confession:** ${summary.total}`,
        `- ⏳ **Đang chờ duyệt (pending):** ${summary.pending}`,
        `- ✅ **Đã duyệt / Xuất bản (published):** ${summary.published}`,
        `- 🚫 **Đã từ chối (rejected):** ${summary.rejected}`,
        `- 👁️ **Đang ẩn (hidden):** ${summary.hidden}`
      ].join('\n');
      return { text, data: summary };
    }
  );

  add(
    'list_confessions',
    {
      description:
        'Lấy danh sách confession để xem và duyệt. Mặc định lấy các bài "pending" (chờ duyệt). Hỗ trợ tìm kiếm từ khóa, giới hạn số lượng và phân trang keyset.',
      input: {
        status: z
          .enum(['pending', 'published', 'hidden', 'rejected', 'all'])
          .optional()
          .default('pending')
          .describe('Trạng thái confession cần lọc: pending, published, hidden, rejected, all'),
        search: z.string().max(300).optional().describe('Từ khóa tìm kiếm theo nội dung confession hoặc ID'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .default(10)
          .describe('Số lượng bài cần lấy (tối đa 50, mặc định 10)'),
        cursor: z.string().optional().describe('Cursor phân trang lấy từ kết quả lần trước (nextCursor)')
      },
      annotations: READ_ONLY,
      errorPrefix: 'Lỗi khi lấy danh sách confession'
    },
    async ({ status, search, limit, cursor }) => {
      const page = await client.listConfessions({ status, search, limit, cursor });
      if (page.items.length === 0) {
        return {
          text: `Không có confession nào thỏa mãn điều kiện (status: ${status}${search ? `, search: "${search}"` : ''}).`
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
        lines.push(
          `### ${index + 1}. [${item.status.toUpperCase()}] ID: \`${item.id}\``,
          `- **Ngày gửi:** ${formatDate(item.createdAt)}${mediaInfo}`,
          cats ? `- **Danh mục:** ${cats}` : '- **Danh mục:** Chưa phân loại',
          item.aiHighlight?.summary ? `- **AI tóm tắt:** ${item.aiHighlight.summary}` : '',
          `- **Nội dung:**\n${quote(excerpt)}`,
          ''
        );
      });
      return { text: lines.filter(Boolean).join('\n'), data: page };
    }
  );

  add(
    'get_confession_detail',
    {
      description:
        'Xem đầy đủ thông tin chi tiết của 1 confession theo ID (nội dung gốc, tất cả hình ảnh/video, phân loại AI, điểm nhạy cảm / điểm mấu chốt, lịch sử kiểm duyệt).',
      input: { id: z.string().min(1).describe('ID của confession cần xem chi tiết') },
      annotations: READ_ONLY,
      errorPrefix: 'Lỗi khi lấy chi tiết confession'
    },
    async ({ id }) => {
      const [cfs, history] = await Promise.all([client.getConfession(id), client.getConfessionHistory(id)]);
      const lines = [
        `# Chi tiết Confession: \`${cfs.id}\``,
        `- **Trạng thái:** ${cfs.status.toUpperCase()}`,
        `- **Thời gian gửi:** ${formatDate(cfs.createdAt)}`,
        `- **Người áp trạng thái:** ${cfs.statusAppliedBy.nickname || cfs.statusAppliedBy.kind}`,
        `- **Danh mục:** ${cfs.categories.length ? cfs.categories.map((c) => c.name).join(', ') : 'Chưa gắn nhãn'}`,
        '',
        '## Nội dung đầy đủ:',
        quote(cfs.content)
      ];

      if (cfs.media.length > 0) {
        lines.push('', '## File đính kèm (Media):');
        cfs.media.forEach((m, idx) => {
          lines.push(
            `${idx + 1}. [${m.type.toUpperCase()}] ${m.url} (${m.format || 'unknown'}${m.bytes ? `, ${Math.round(m.bytes / 1024)} KB` : ''})`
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
            `- ${formatDate(h.createdAt)}: **${h.fromStatus || 'gốc'}** ➔ **${h.toStatus}** bởi *${h.actor.nickname || h.actor.kind}*${h.reason ? ` (Lý do: ${h.reason})` : ''}`
          );
        });
      }
      return { text: lines.join('\n'), data: { confession: cfs, history } };
    }
  );

  add(
    'approve_confessions',
    {
      description: 'Duyệt và xuất bản một hoặc nhiều confession đang ở trạng thái pending (chuyển sang published).',
      input: {
        ids: z
          .array(z.string().min(1))
          .min(1)
          .max(50)
          .describe('Mảng chứa các ID confession cần duyệt xuất bản (tối đa 50 ID)')
      },
      annotations: DESTRUCTIVE,
      errorPrefix: '❌ Lỗi khi duyệt confession (chỉ bài còn ở trạng thái pending mới duyệt được)'
    },
    async ({ ids }) => {
      const result = await client.approveConfessions([...new Set(ids)]);
      return {
        text:
          `✅ Đã duyệt thành công ${result.approvedIds.length} confession:\n` +
          result.approvedIds.map((id) => `- \`${id}\``).join('\n'),
        data: result
      };
    }
  );

  add(
    'reject_confession',
    {
      description:
        'Từ chối một confession (chuyển sang trạng thái rejected), kèm theo lý do từ chối để lưu vào lịch sử kiểm duyệt.',
      input: {
        id: z.string().min(1).describe('ID của confession cần từ chối'),
        reason: z
          .string()
          .max(300)
          .optional()
          .describe('Lý do từ chối (ví dụ: Vi phạm tiêu chuẩn cộng đồng, công kích cá nhân, lộ thông tin bí mật...)')
      },
      annotations: DESTRUCTIVE,
      errorPrefix: '❌ Lỗi khi từ chối confession'
    },
    async ({ id, reason }) => {
      const result = await client.updateConfessionStatus(id, 'rejected', reason);
      return {
        text: `🚫 Đã từ chối confession \`${id}\`.\n- Trạng thái hiện tại: REJECTED\n- Lý do: ${reason || 'Không ghi rõ lý do'}`,
        data: result
      };
    }
  );

  add(
    'update_confession_status',
    {
      description: 'Cập nhật trạng thái confession linh hoạt sang pending, published, hidden hoặc rejected kèm lý do.',
      input: {
        id: z.string().min(1).describe('ID của confession'),
        status: z
          .enum(['pending', 'published', 'hidden', 'rejected'])
          .describe('Trạng thái mới: pending | published | hidden | rejected'),
        reason: z.string().max(300).optional().describe('Lý do thay đổi trạng thái (tối đa 300 ký tự)')
      },
      annotations: DESTRUCTIVE,
      errorPrefix: 'Lỗi khi cập nhật trạng thái confession'
    },
    async ({ id, status, reason }) => {
      const result = await client.updateConfessionStatus(id, status, reason);
      return {
        text: `Đã cập nhật trạng thái confession \`${id}\` thành **${status.toUpperCase()}**${reason ? ` (Lý do: ${reason})` : ''}.`,
        data: result
      };
    }
  );

  add(
    'get_confession_history',
    {
      description:
        'Xem nhật ký kiểm duyệt (audit history) của một confession: ai đã đổi trạng thái, từ trạng thái nào sang trạng thái nào, lý do và thời điểm.',
      input: { id: z.string().min(1).describe('ID của confession') },
      annotations: READ_ONLY,
      errorPrefix: 'Lỗi khi lấy lịch sử confession'
    },
    async ({ id }) => {
      const history = await client.getConfessionHistory(id);
      if (history.length === 0) return { text: `Confession \`${id}\` chưa có lịch sử thay đổi trạng thái.` };
      const lines = [
        `# Lịch sử kiểm duyệt confession \`${id}\` (${history.length} sự kiện):`,
        ...history.map((h, i) => {
          const actor = h.actor.nickname ? `${h.actor.nickname} (${h.actor.kind})` : h.actor.kind;
          return `${i + 1}. [${formatDate(h.createdAt)}] **${h.fromStatus || 'Khởi tạo'}** ➔ **${h.toStatus}**\n   - Người thực hiện: *${actor}*\n   - Lý do: ${h.reason || 'Không có'}`;
        })
      ];
      return { text: lines.join('\n'), data: history };
    }
  );

  add(
    'get_pending_insights',
    {
      description:
        'Xem phân tích chi tiết hàng đợi confession đang chờ duyệt: phân bố theo độ tuổi/thời gian chờ và phân bố theo chủ đề/danh mục.',
      input: {},
      annotations: READ_ONLY,
      errorPrefix: 'Lỗi khi lấy pending insights'
    },
    async () => ({ text: '# Phân tích hàng đợi Pending Confessions:', data: await client.getPendingInsights() })
  );

  add(
    'request_ai_highlight',
    {
      description:
        'Yêu cầu AI tóm tắt nội dung và bóc tách các đoạn nhạy cảm (sensitive) hoặc điểm chính (key) của confession để hỗ trợ kiểm duyệt nhanh.',
      input: { id: z.string().min(1).describe('ID của confession') },
      annotations: { ...ADDITIVE, openWorldHint: true },
      errorPrefix: 'Lỗi khi yêu cầu AI highlight'
    },
    async ({ id }) => {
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
      return { text: lines.join('\n'), data: highlight };
    }
  );

  add(
    'list_categories',
    {
      description:
        'Lấy danh sách các danh mục confession (chủ đề) trong hệ thống để tham chiếu khi duyệt hoặc phân loại bài.',
      input: {
        search: z.string().max(200).optional().describe('Tìm kiếm theo tên danh mục'),
        isActive: z.boolean().optional().describe('Lọc danh mục còn hoạt động hay không')
      },
      annotations: READ_ONLY,
      errorPrefix: 'Lỗi khi lấy danh mục'
    },
    async ({ search, isActive }) => {
      const { categories } = await client.listCategories({ search, isActive });
      const lines = [
        `# Danh mục Confession (${categories.length} danh mục):`,
        ...categories.map(
          (c) =>
            `- **${c.name}** (\`${c.id}\`)${c.isActive ? '' : ' [ngừng dùng]'}${c.description ? ` - ${c.description}` : ''}`
        )
      ];
      return { text: lines.join('\n'), data: categories };
    }
  );

  add(
    'update_confession_categories',
    {
      description:
        'Gán hoặc thay đổi các danh mục (chủ đề) cho confession bằng danh sách category IDs (thay thế toàn bộ danh mục hiện có).',
      input: {
        id: z.string().min(1).describe('ID của confession'),
        categoryIds: z.array(z.string().min(1)).max(50).describe('Danh sách category IDs cần gán')
      },
      annotations: DESTRUCTIVE,
      errorPrefix: 'Lỗi khi cập nhật danh mục cho confession'
    },
    async ({ id, categoryIds }) => {
      const unique = [...new Set(categoryIds)];
      const result = await client.updateConfessionCategories(id, unique);
      return {
        text: `✅ Đã cập nhật danh mục cho confession \`${id}\`: ${unique.join(', ') || '(trống)'}`,
        data: result
      };
    }
  );

  add(
    'check_auth_status',
    {
      description:
        'Kiểm tra kết nối và thông tin tài khoản nhân sự / kiểm duyệt viên đang đăng nhập vào Dashboard (quyền hạn, vai trò, tên, email). Super Admin có thêm các tool quản trị (nhân sự, role, danh mục, giao diện).',
      input: {},
      annotations: READ_ONLY,
      errorPrefix: 'Chưa đăng nhập hoặc kết nối API thất bại'
    },
    async () => {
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
      return { text, data: me };
    }
  );
}
