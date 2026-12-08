import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { McpApi } from './mcp.api';
import { publicErrorMessage } from './mcp.tool-helpers';

export function registerAllResources(server: McpServer, client: McpApi, isSuperAdmin = false): void {
  // Resource: bas://summary
  server.registerResource(
    'moderation-summary',
    'bas://summary',
    {
      mimeType: 'application/json',
      description: 'Tổng hợp số lượng confession theo từng trạng thái (pending, published, hidden, rejected)'
    },
    async (uri: URL) => {
      try {
        const summary = await client.getModerationSummary();
        return {
          contents: [
            {
              uri: uri.href,
              text: JSON.stringify(summary, null, 2),
              mimeType: 'application/json'
            }
          ]
        };
      } catch (err) {
        return {
          contents: [
            {
              uri: uri.href,
              text: JSON.stringify({ error: publicErrorMessage(err, `resource ${uri.href}`) }),
              mimeType: 'application/json'
            }
          ]
        };
      }
    }
  );

  // Resource: bas://pending
  server.registerResource(
    'pending-confessions',
    'bas://pending',
    {
      mimeType: 'application/json',
      description: 'Danh sách các confession đang chờ duyệt mới nhất'
    },
    async (uri: URL) => {
      try {
        const page = await client.listConfessions({ status: 'pending', limit: 20 });
        return {
          contents: [
            {
              uri: uri.href,
              text: JSON.stringify(page.items, null, 2),
              mimeType: 'application/json'
            }
          ]
        };
      } catch (err) {
        return {
          contents: [
            {
              uri: uri.href,
              text: JSON.stringify({ error: publicErrorMessage(err, `resource ${uri.href}`) }),
              mimeType: 'application/json'
            }
          ]
        };
      }
    }
  );

  if (!isSuperAdmin) return;

  server.registerResource(
    'admin-overview',
    'bas://admin/overview',
    {
      mimeType: 'application/json',
      description: 'Tổng quan quản trị (Super Admin): số nhân sự, các role, giao diện hiện tại và tổng hợp góp ý'
    },
    async (uri: URL) => {
      try {
        const [staff, { roles }, confessions, dashboard, feedback] = await Promise.all([
          client.listStaff({ limit: 1 }),
          client.listRoles(),
          client.getAppearance('confessions'),
          client.getAppearance('dashboard'),
          client.getFeedbackSummary()
        ]);
        const overview = {
          staffTotal: staff.total,
          roles: roles.map(({ id, code, name, permissions }) => ({ id, code, name, permissions })),
          appearance: { confessions: confessions.active, dashboard: dashboard.active },
          feedback
        };
        return { contents: [{ uri: uri.href, text: JSON.stringify(overview, null, 2), mimeType: 'application/json' }] };
      } catch (err) {
        return {
          contents: [
            {
              uri: uri.href,
              text: JSON.stringify({ error: publicErrorMessage(err, `resource ${uri.href}`) }),
              mimeType: 'application/json'
            }
          ]
        };
      }
    }
  );
}
