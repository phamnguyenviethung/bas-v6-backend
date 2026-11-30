import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { ResolvedSession } from '@/lib/session-resolver';
import { createMcpApi } from './mcp.api';
import { registerAllPrompts } from './mcp.prompts';
import { registerAllResources } from './mcp.resources';
import { registerAllTools } from './mcp.tools';

export function createMcpServer(session: ResolvedSession) {
  const server = new McpServer({ name: 'bas-dashboard-mcp', version: '1.0.0' });
  const api = createMcpApi(session);
  registerAllTools(server, api);
  registerAllResources(server, api);
  registerAllPrompts(server, api);
  return server;
}

/** Stateless: one server and transport per request, scoped to the caller's session. */
export async function handleMcpRequest(request: Request, session: ResolvedSession) {
  const server = createMcpServer(session);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}
