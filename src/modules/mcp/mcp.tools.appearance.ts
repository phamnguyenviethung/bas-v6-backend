import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { appearanceTargets, themeIds } from '@/lib/db/schema/appearance-schema';
import type { McpApi } from './mcp.api';
import { ADDITIVE, DESTRUCTIVE, formatDate, READ_ONLY, toolRegistrar } from './mcp.tool-helpers';

const SA = '[Chỉ Super Admin] ';
const RULE = 'Hiệu ứng (effectsEnabled) chỉ bật được khi decorEnabled=true và themeId khác "default".';

const target = z
  .enum(appearanceTargets)
  .optional()
  .default('confessions')
  .describe('confessions = trang gửi confession công khai; dashboard = trang quản trị');
const appearance = {
  themeId: z.enum(themeIds).describe(`Theme: ${themeIds.join(', ')}`),
  decorEnabled: z.boolean().describe('Bật trang trí theo theme'),
  effectsEnabled: z.boolean().describe('Bật hiệu ứng động (tuyết rơi, pháo hoa...)')
};
const isoDate = (label: string) =>
  z.iso.datetime({ offset: true }).describe(`${label} (ISO 8601, ví dụ 2026-01-25T00:00:00+07:00)`);
const schedule = {
  ...appearance,
  startsAt: isoDate('Thời điểm bắt đầu'),
  endsAt: isoDate('Thời điểm kết thúc (không bao gồm)'),
  label: z.string().max(80).nullable().optional().describe('Nhãn, ví dụ "Tết 2027"')
};

const toSchedule = <T extends { startsAt: string; endsAt: string }>(input: T) => ({
  ...input,
  startsAt: new Date(input.startsAt),
  endsAt: new Date(input.endsAt)
});

type Look = { themeId: string; decorEnabled: boolean; effectsEnabled: boolean };
const lookText = (a: Look) =>
  `theme **${a.themeId}**, trang trí ${a.decorEnabled ? 'bật' : 'tắt'}, hiệu ứng ${a.effectsEnabled ? 'bật' : 'tắt'}`;
type Window = Look & { id: string; label: string | null; startsAt: Date; endsAt: Date };
const scheduleLine = (s: Window) =>
  `- ${s.label ? `**${s.label}** ` : ''}\`${s.id}\`: ${formatDate(s.startsAt)} → ${formatDate(s.endsAt)} · ${lookText(s)}`;

/** Registered only for Super Admin sessions; the API layer re-checks the flag on every call. */
export function registerAppearanceTools(server: McpServer, client: McpApi): void {
  const add = toolRegistrar(server, client.actorId);

  add(
    'get_appearance',
    {
      description: `${SA}Xem theme mặc định đã cấu hình và theme đang thực sự hiển thị (có thể đến từ lịch theme) cho trang confessions hoặc dashboard.`,
      input: { target },
      annotations: READ_ONLY,
      errorPrefix: 'Lỗi khi đọc giao diện'
    },
    async ({ target }) => {
      const { configured, active } = await client.getAppearance(target);
      const text = [
        `# Giao diện: ${target}`,
        `- **Mặc định:** ${lookText(configured)}`,
        `- **Đang hiển thị:** ${lookText(active)} (nguồn: ${active.source === 'schedule' ? `lịch "${active.label ?? ''}"` : 'mặc định'})`,
        `- **Thay đổi tiếp theo:** ${formatDate(active.activeUntil)}`
      ].join('\n');
      return { text, data: { target, configured, active } };
    }
  );

  add(
    'set_appearance',
    {
      description: `${SA}Đặt theme mặc định cho trang confessions hoặc dashboard. Lịch theme đang chạy (nếu có) vẫn được ưu tiên hơn. ${RULE}`,
      input: { target, ...appearance },
      annotations: DESTRUCTIVE,
      errorPrefix: 'Lỗi khi lưu giao diện'
    },
    async ({ target, ...input }) => {
      const saved = await client.saveAppearance(target, input);
      return { text: `Đã đặt giao diện mặc định cho ${target}: ${lookText(saved)}.`, data: saved };
    }
  );

  add(
    'list_theme_schedules',
    {
      description: `${SA}Danh sách lịch theme (tự đổi theme trong một khoảng thời gian, áp dụng cho cả confessions và dashboard).`,
      input: {
        includeEnded: z.boolean().optional().default(false).describe('Bao gồm cả lịch đã kết thúc')
      },
      annotations: READ_ONLY,
      errorPrefix: 'Lỗi khi lấy lịch theme'
    },
    async ({ includeEnded }) => {
      const schedules = await client.listSchedules(includeEnded);
      const text = schedules.length
        ? [`# Lịch theme (${schedules.length}):`, ...schedules.map(scheduleLine)].join('\n')
        : 'Không có lịch theme nào.';
      return { text, data: schedules };
    }
  );

  add(
    'create_theme_schedule',
    {
      description: `${SA}Tạo lịch theme mới. Các lịch không được chồng thời gian lên nhau. ${RULE}`,
      input: schedule,
      annotations: ADDITIVE,
      errorPrefix: 'Lỗi khi tạo lịch theme'
    },
    async (input) => {
      const created = await client.createSchedule(toSchedule(input));
      return { text: `Đã tạo lịch theme:\n${scheduleLine(created)}`, data: created };
    }
  );

  add(
    'update_theme_schedule',
    {
      description: `${SA}Sửa một lịch theme (phải truyền đầy đủ thông tin mới). ${RULE}`,
      input: { id: z.string().describe('ID lịch theme'), ...schedule },
      annotations: DESTRUCTIVE,
      errorPrefix: 'Lỗi khi cập nhật lịch theme'
    },
    async ({ id, ...input }) => {
      const updated = await client.updateSchedule(id, toSchedule(input));
      return { text: `Đã cập nhật lịch theme:\n${scheduleLine(updated)}`, data: updated };
    }
  );

  add(
    'delete_theme_schedule',
    {
      description: `${SA}Xóa một lịch theme.`,
      input: { id: z.string().describe('ID lịch theme') },
      annotations: DESTRUCTIVE,
      errorPrefix: 'Lỗi khi xóa lịch theme'
    },
    async ({ id }) => {
      await client.deleteSchedule(id);
      return { text: `Đã xóa lịch theme \`${id}\`.` };
    }
  );
}
