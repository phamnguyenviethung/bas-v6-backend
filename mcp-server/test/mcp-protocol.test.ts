import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

async function testMcpProtocol() {
  console.log('--- Kiểm tra giao thức MCP qua stdio ---');

  const transport = new StdioClientTransport({
    command: 'bun',
    args: ['run', '/Users/phamnguyenviethung/Coding/bas/bas-mcp-server/src/index.ts'],
    env: {
      ...process.env,
      BAS_API_BASE_URL: 'http://localhost:3344',
      BAS_ADMIN_EMAIL: 'mcp-moderator@bas.local',
      BAS_ADMIN_PASSWORD: 'McpModeratorSecret123!'
    }
  });

  const client = new Client({ name: 'mcp-test-client', version: '1.0.0' }, { capabilities: {} });

  await client.connect(transport);
  console.log('✅ Đã kết nối MCP Server qua StdioTransport!');

  // 1. List tools
  const tools = await client.listTools();
  console.log(`✅ Server có ${tools.tools.length} tools:`);
  tools.tools.forEach((t) => console.log(`   - ${t.name}: ${t.description?.slice(0, 60)}...`));

  // 2. Call tool: get_moderation_summary
  console.log('\n--- Gọi tool get_moderation_summary ---');
  const summaryRes = await client.callTool({
    name: 'get_moderation_summary',
    arguments: {}
  });
  console.log('Output:\n', (summaryRes.content as any)[0].text);

  // 3. Call tool: list_confessions
  console.log('\n--- Gọi tool list_confessions (limit: 2) ---');
  const listRes = await client.callTool({
    name: 'list_confessions',
    arguments: { status: 'pending', limit: 2 }
  });
  console.log('Output:\n', (listRes.content as any)[0].text);

  // 4. List resources
  const resources = await client.listResources();
  console.log(`\n✅ Server có ${resources.resources.length} resources:`);
  resources.resources.forEach((r) => console.log(`   - ${r.uri}: ${r.name}`));

  // 5. List prompts
  const prompts = await client.listPrompts();
  console.log(`\n✅ Server có ${prompts.prompts.length} prompts:`);
  prompts.prompts.forEach((p) => console.log(`   - ${p.name}: ${p.description?.slice(0, 60)}...`));

  await client.close();
  console.log('\n--- Kiểm tra giao thức MCP hoàn tất thành công! ---');
}

testMcpProtocol().catch((err) => {
  console.error('❌ Lỗi giao thức MCP:', err);
  process.exit(1);
});
