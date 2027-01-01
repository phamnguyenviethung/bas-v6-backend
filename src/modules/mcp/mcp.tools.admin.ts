import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { PERMISSION_CODES, type PermissionCode } from '@/lib/access-control';
import {
  CATEGORY_COLOR_PATTERN,
  CATEGORY_ICON_MAX_LENGTH,
  CATEGORY_ICON_PATTERN,
  CATEGORY_STYLES
} from '../confession-categories/category.constants';
import type { McpApi } from './mcp.api';
import { ADDITIVE, DESTRUCTIVE, formatDate, McpInputError, READ_ONLY, toolRegistrar } from './mcp.tool-helpers';

const SA = '[Chỉ Super Admin] ';

const profileSchema = z
  .object({
    nickname: z.string().max(80).nullable().optional().describe('Biệt danh'),
    description: z.string().max(1000).nullable().optional().describe('Giới thiệu ngắn'),
    generation: z.number().int().min(1).nullable().optional().describe('Khóa / thế hệ (số nguyên ≥ 1)'),
    dob: z.iso.date().nullable().optional().describe('Ngày sinh YYYY-MM-DD; null để ẩn'),
    sex: z.enum(['male', 'female', 'other']).nullable().optional().describe('Giới tính; null để ẩn'),
    isActive: z.boolean().optional().describe('false = khóa tài khoản (không đăng nhập được)'),
    workingStatus: z.enum(['active', 'inactive']).optional().describe('Trạng thái làm việc')
  })
  .strict();
const permissionsSchema = z
  .array(z.enum(PERMISSION_CODES as [PermissionCode, ...PermissionCode[]]))
  .describe(`Danh sách quyền: ${PERMISSION_CODES.join(', ')}`);

type StaffLike = {
  id: string;
  name: string;
  email: string;
  isSuperAdmin: boolean;
  roles: { code: string; name: string }[];
  profile: { nickname: string | null; isActive: boolean; generation: number | null; workingStatus: string };
};
const staffLine = (u: StaffLike) =>
  `- **${u.name}**${u.profile.nickname ? ` (${u.profile.nickname})` : ''} <${u.email}> \`${u.id}\`` +
  `${u.isSuperAdmin ? ' 👑 Super Admin' : ''}${u.profile.isActive ? '' : ' 🔒 đã khóa'}` +
  ` · roles: ${u.roles.map((r) => r.code).join(', ') || '—'}` +
  `${u.profile.generation ? ` · khóa ${u.profile.generation}` : ''}`;

/** Registered only for Super Admin sessions; the API layer re-checks the flag on every call. */
export function registerAdminTools(server: McpServer, client: McpApi): void {
  const add = toolRegistrar(server, client.actorId);

  // Categories
  add(
    'create_category',
    {
      description: `${SA}Tạo danh mục (chủ đề) confession mới.`,
      input: {
        name: z.string().min(1).max(200).describe('Tên danh mục (duy nhất)'),
        description: z.string().max(2000).optional().describe('Mô tả, giúp AI phân loại chính xác hơn'),
        icon: z
          .string()
          .regex(CATEGORY_ICON_PATTERN)
          .max(CATEGORY_ICON_MAX_LENGTH)
          .optional()
          .describe('Tên biểu tượng (ví dụ: heart, school)'),
        color: z.string().regex(CATEGORY_COLOR_PATTERN).optional().describe('Mã màu hex (ví dụ: #e11d48)'),
        style: z.enum(CATEGORY_STYLES).optional().describe('Kiểu hiển thị badge'),
        isActive: z.boolean().optional().default(true).describe('Có đang sử dụng hay không')
      },
      annotations: ADDITIVE,
      errorPrefix: 'Lỗi khi tạo danh mục'
    },
    async (input) => {
      const { category } = await client.saveCategory(undefined, input);
      return { text: `Đã tạo danh mục **${category.name}** (\`${category.id}\`).`, data: category };
    }
  );

  add(
    'update_category',
    {
      description: `${SA}Sửa tên, mô tả, giao diện hoặc bật/tắt (isActive) một danh mục confession.`,
      input: {
        id: z.string().describe('ID danh mục'),
        name: z.string().min(1).max(200).optional().describe('Tên mới'),
        description: z.string().max(2000).nullable().optional().describe('Mô tả mới; null để xóa mô tả'),
        icon: z
          .string()
          .regex(CATEGORY_ICON_PATTERN)
          .max(CATEGORY_ICON_MAX_LENGTH)
          .nullable()
          .optional()
          .describe('Tên biểu tượng mới; null để về mặc định'),
        color: z
          .string()
          .regex(CATEGORY_COLOR_PATTERN)
          .nullable()
          .optional()
          .describe('Mã màu hex mới; null để về mặc định'),
        style: z.enum(CATEGORY_STYLES).nullable().optional().describe('Kiểu hiển thị mới; null để về mặc định'),
        isActive: z.boolean().optional().describe('false = ngừng sử dụng danh mục')
      },
      annotations: DESTRUCTIVE,
      errorPrefix: 'Lỗi khi cập nhật danh mục'
    },
    async ({ id, ...input }) => {
      const { category } = await client.saveCategory(id, input);
      return { text: `Đã cập nhật danh mục **${category.name}** (\`${category.id}\`).`, data: category };
    }
  );

  add(
    'delete_category',
    {
      description: `${SA}Xóa vĩnh viễn một danh mục. Nếu danh mục đang được gán cho confession sẽ bị từ chối — khi đó dùng update_category với isActive=false.`,
      input: { id: z.string().describe('ID danh mục') },
      annotations: DESTRUCTIVE,
      errorPrefix: 'Lỗi khi xóa danh mục'
    },
    async ({ id }) => {
      await client.deleteCategory(id);
      return { text: `Đã xóa danh mục \`${id}\`.` };
    }
  );

  // Staff
  add(
    'list_staff',
    {
      description: `${SA}Danh sách nhân sự (tài khoản dashboard) kèm role, quyền, trạng thái. Hỗ trợ tìm kiếm, lọc, sắp xếp, phân trang.`,
      input: {
        searchValue: z.string().max(300).optional().describe('Từ khóa tìm kiếm'),
        searchField: z.enum(['name', 'email']).optional().describe('Tìm theo tên (mặc định) hoặc email'),
        roleId: z.string().optional().describe('Lọc theo ID role'),
        generation: z.number().int().min(1).optional().describe('Lọc theo khóa'),
        isActive: z.boolean().optional().describe('Lọc theo tài khoản đang hoạt động / bị khóa'),
        workingStatus: z.enum(['active', 'inactive']).optional().describe('Lọc theo trạng thái làm việc'),
        sortBy: z.enum(['createdAt', 'name', 'email', 'generation']).optional().describe('Sắp xếp theo'),
        sortDirection: z.enum(['asc', 'desc']).optional().describe('Chiều sắp xếp'),
        limit: z.number().int().min(1).max(100).optional().default(20).describe('Số bản ghi (1-100)'),
        offset: z.number().int().min(0).optional().default(0).describe('Vị trí bắt đầu')
      },
      annotations: READ_ONLY,
      errorPrefix: 'Lỗi khi lấy danh sách nhân sự'
    },
    async (query) => {
      const page = await client.listStaff(query);
      const lines = [
        `# Nhân sự (${page.users.length}/${page.total}, offset ${page.offset}):`,
        ...page.users.map(staffLine)
      ];
      if (page.offset + page.users.length < page.total)
        lines.push(`\n*Còn tiếp — gọi lại với offset = ${page.offset + page.users.length}.*`);
      return { text: lines.join('\n'), data: page };
    }
  );

  add(
    'get_staff',
    {
      description: `${SA}Xem chi tiết một nhân sự: hồ sơ, role, quyền hiệu lực.`,
      input: { id: z.string().describe('ID nhân sự (user id)') },
      annotations: READ_ONLY,
      errorPrefix: 'Lỗi khi lấy thông tin nhân sự'
    },
    async ({ id }) => {
      const user = await client.getStaff(id);
      const text = [
        '# Nhân sự',
        staffLine(user),
        `- **Quyền hiệu lực:** ${user.permissions.join(', ') || '—'}`,
        `- **Onboarding:** ${user.profile.onboardingCompleted ? 'đã xong' : 'chưa xong'}`,
        `- **Tạo lúc:** ${formatDate(user.createdAt)}`
      ].join('\n');
      return { text, data: user };
    }
  );

  add(
    'create_staff',
    {
      description: `${SA}Tạo tài khoản nhân sự mới (đăng nhập bằng Google với email này). Không đặt mật khẩu qua MCP. Bỏ trống roleIds để gán role mặc định "staff".`,
      input: {
        name: z.string().min(1).max(200).describe('Họ tên'),
        email: z.email().max(320).describe('Email đăng nhập'),
        isSuperAdmin: z.boolean().optional().describe('Cấp quyền Super Admin (toàn quyền hệ thống)'),
        roleIds: z.array(z.string().min(1)).max(100).optional().describe('Danh sách ID role (xem list_roles)'),
        profile: profileSchema.optional().describe('Thông tin hồ sơ')
      },
      annotations: ADDITIVE,
      errorPrefix: 'Lỗi khi tạo nhân sự'
    },
    async (input) => {
      const user = await client.createStaff(input);
      return { text: `Đã tạo nhân sự:\n${staffLine(user)}`, data: user };
    }
  );

  add(
    'update_staff',
    {
      description: `${SA}Sửa thông tin nhân sự: tên, email, cờ Super Admin, hồ sơ (gồm khóa/mở tài khoản qua profile.isActive). Đổi email sẽ gỡ liên kết Google cũ. Không thể tự khóa hay tự gỡ Super Admin của chính mình.`,
      input: {
        id: z.string().describe('ID nhân sự'),
        name: z.string().min(1).max(200).optional().describe('Họ tên mới'),
        email: z.email().max(320).optional().describe('Email mới'),
        isSuperAdmin: z.boolean().optional().describe('Bật/tắt Super Admin'),
        profile: profileSchema.optional().describe('Các trường hồ sơ cần sửa')
      },
      annotations: DESTRUCTIVE,
      errorPrefix: 'Lỗi khi cập nhật nhân sự'
    },
    async ({ id, ...input }) => {
      if (!Object.keys(input).length) throw new McpInputError('Cần ít nhất một trường để cập nhật');
      const user = await client.updateStaff(id, input);
      return { text: `Đã cập nhật nhân sự:\n${staffLine(user)}`, data: user };
    }
  );

  add(
    'set_staff_roles',
    {
      description: `${SA}Thay toàn bộ role của một nhân sự bằng danh sách mới (mảng rỗng = gỡ hết role). Không thể đổi role của chính mình.`,
      input: {
        id: z.string().describe('ID nhân sự'),
        roleIds: z.array(z.string().min(1)).max(100).describe('Danh sách ID role mới (xem list_roles)')
      },
      annotations: DESTRUCTIVE,
      errorPrefix: 'Lỗi khi gán role'
    },
    async ({ id, roleIds }) => {
      const user = await client.setStaffRoles(id, [...new Set(roleIds)]);
      return { text: `Đã cập nhật role:\n${staffLine(user)}`, data: user };
    }
  );

  add(
    'delete_staff',
    {
      description: `${SA}Xóa vĩnh viễn tài khoản nhân sự. Không thể xóa chính mình hoặc Super Admin cuối cùng. Cân nhắc dùng update_staff với profile.isActive=false để khóa thay vì xóa.`,
      input: { id: z.string().describe('ID nhân sự') },
      annotations: DESTRUCTIVE,
      errorPrefix: 'Lỗi khi xóa nhân sự'
    },
    async ({ id }) => {
      await client.deleteStaff(id);
      return { text: `Đã xóa nhân sự \`${id}\`.` };
    }
  );

  add(
    'import_staff',
    {
      description: `${SA}Thêm hàng loạt email vào danh sách được phép đăng nhập (role "staff"). Email đã tồn tại sẽ bị bỏ qua.`,
      input: { emails: z.array(z.email()).min(1).max(100).describe('Danh sách email (1-100)') },
      annotations: ADDITIVE,
      errorPrefix: 'Lỗi khi import nhân sự'
    },
    async ({ emails }) => {
      const result = await client.importStaff(emails);
      return {
        text: `Đã thêm ${result.imported.length} email${result.skipped.length ? `, bỏ qua ${result.skipped.length} email đã tồn tại` : ''}.`,
        data: result
      };
    }
  );

  // Roles
  add(
    'list_roles',
    {
      description: `${SA}Danh sách role kèm quyền của từng role.`,
      input: {},
      annotations: READ_ONLY,
      errorPrefix: 'Lỗi khi lấy danh sách role'
    },
    async () => {
      const { roles } = await client.listRoles();
      const text = [
        `# Roles (${roles.length}):`,
        ...roles.map(
          (r) =>
            `- **${r.name}** (\`${r.code}\`, id \`${r.id}\`): ${r.permissions.join(', ') || 'không có quyền'}${r.description ? ` — ${r.description}` : ''}`
        )
      ].join('\n');
      return { text, data: roles };
    }
  );

  add(
    'create_role',
    {
      description: `${SA}Tạo role mới với tập quyền (xem list_permissions).`,
      input: {
        code: z
          .string()
          .regex(/^[a-z][a-z0-9_-]{0,63}$/)
          .describe('Mã role: chữ thường, số, "_" hoặc "-", bắt đầu bằng chữ'),
        name: z.string().min(1).max(200).describe('Tên hiển thị'),
        description: z.string().max(1000).optional().describe('Mô tả'),
        permissions: permissionsSchema.optional()
      },
      annotations: ADDITIVE,
      errorPrefix: 'Lỗi khi tạo role'
    },
    async (input) => {
      const { role } = await client.createRole(input);
      return {
        text: `Đã tạo role **${role.name}** (\`${role.code}\`): ${role.permissions.join(', ') || '—'}`,
        data: role
      };
    }
  );

  add(
    'update_role',
    {
      description: `${SA}Sửa tên, mô tả hoặc thay toàn bộ tập quyền của một role.`,
      input: {
        id: z.string().describe('ID role'),
        name: z.string().min(1).max(200).optional().describe('Tên mới'),
        description: z.string().max(1000).nullable().optional().describe('Mô tả mới; null để xóa'),
        permissions: permissionsSchema.optional().describe('Tập quyền mới (thay thế toàn bộ)')
      },
      annotations: DESTRUCTIVE,
      errorPrefix: 'Lỗi khi cập nhật role'
    },
    async ({ id, ...input }) => {
      const { role } = await client.updateRole(id, input);
      return {
        text: `Đã cập nhật role **${role.name}** (\`${role.code}\`): ${role.permissions.join(', ') || '—'}`,
        data: role
      };
    }
  );

  add(
    'delete_role',
    {
      description: `${SA}Xóa role. Không xóa được role hệ thống (admin, staff) hoặc role đang được gán cho nhân sự.`,
      input: { id: z.string().describe('ID role') },
      annotations: DESTRUCTIVE,
      errorPrefix: 'Lỗi khi xóa role'
    },
    async ({ id }) => {
      await client.deleteRole(id);
      return { text: `Đã xóa role \`${id}\`.` };
    }
  );
}
