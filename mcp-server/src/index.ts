#!/usr/bin/env bun
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { BasApiClient } from './client/api-client.js';
import { authContextStorage } from './client/context.js';
import { registerAllTools } from './tools/index.js';
import { registerAllResources } from './resources/index.js';
import { registerAllPrompts } from './prompts/index.js';

function createServer() {
  const server = new McpServer({
    name: 'bas-dashboard-mcp',
    version: '1.0.0'
  });

  const client = new BasApiClient();

  registerAllTools(server, client);
  registerAllResources(server, client);
  registerAllPrompts(server, client);

  return { server, client };
}

async function main() {
  const isHttpMode = process.env.MCP_TRANSPORT === 'http' || Boolean(process.env.MCP_PORT);
  const listenPort = process.env.MCP_PORT
    ? parseInt(process.env.MCP_PORT, 10)
    : process.env.PORT
      ? parseInt(process.env.PORT, 10)
      : 3000;

  if (isHttpMode) {
    const apiKey = process.env.MCP_API_KEY;

    // In HTTP mode with Web Standards transport
    const { server } = createServer();
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: () => crypto.randomUUID()
    });
    await server.connect(transport);

    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, mcp-session-id, mcp-protocol-version'
    };

    Bun.serve({
      port: listenPort,
      async fetch(req) {
        if (req.method === 'OPTIONS') {
          return new Response(null, { status: 204, headers: corsHeaders });
        }

        const url = new URL(req.url);

        // Health check endpoint for Coolify / Docker
        if (url.pathname === '/health') {
          return Response.json({ status: 'ok', uptime: process.uptime() }, { headers: corsHeaders });
        }

        // Authentication guard for remote access if MCP_API_KEY is configured
        if (apiKey) {
          const authHeader = req.headers.get('authorization');
          const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
          if (token !== apiKey) {
            return Response.json(
              { error: 'Unauthorized: Invalid or missing MCP_API_KEY' },
              { status: 401, headers: corsHeaders }
            );
          }
        }

        // Build request-scoped auth context from incoming web internal headers
        const userContext = {
          authorization: req.headers.get('authorization'),
          cookie: req.headers.get('cookie'),
          apiKey: req.headers.get('x-mcp-api-key')
        };

        // Forward to Web Standard Streamable HTTP transport with user identity preserved
        const response = await authContextStorage.run(userContext, () => transport.handleRequest(req));

        // Append CORS headers to response
        const headers = new Headers(response.headers);
        Object.entries(corsHeaders).forEach(([k, v]) => headers.set(k, v));

        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers
        });
      }
    });

    console.error(`[BAS Dashboard MCP] Remote Streamable HTTP server listening on port ${listenPort}`);
    if (apiKey) {
      console.error('[BAS Dashboard MCP] API Key authentication is ENABLED');
    }
  } else {
    // Stdio mode for local CLI / Antigravity / Claude Desktop local
    const { server } = createServer();
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error('[BAS Dashboard MCP] Server running on stdio');
  }
}

main().catch((err) => {
  console.error('[BAS Dashboard MCP] Fatal error:', err);
  process.exit(1);
});
