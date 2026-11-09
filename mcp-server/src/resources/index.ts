import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BasApiClient } from '../client/api-client.js';

export function registerAllResources(server: McpServer, client: BasApiClient): void {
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
              text: JSON.stringify({ error: String(err) }, null, 2),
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
              text: JSON.stringify({ error: String(err) }, null, 2),
              mimeType: 'application/json'
            }
          ]
        };
      }
    }
  );
}
