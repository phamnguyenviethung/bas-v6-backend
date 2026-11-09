import { BasApiClient } from '../src/client/api-client.js';

async function testMcpClient() {
  console.log('--- Bắt đầu kiểm tra BasApiClient với Backend ---');
  const client = new BasApiClient({
    apiBaseUrl: 'http://localhost:3344',
    adminEmail: 'mcp-moderator@bas.local',
    adminPassword: 'McpModeratorSecret123!'
  });

  // 1. Check Auth Status
  console.log('1. Kiểm tra đăng nhập (getStaffMe)...');
  const me = await client.getStaffMe();
  console.log(`✅ Đã đăng nhập: ${me.user.name} (${me.user.email}) | SuperAdmin: ${me.user.isSuperAdmin}`);

  // 2. Summary
  console.log('2. Lấy moderation summary...');
  const summary = await client.getModerationSummary();
  console.log(`✅ Summary: Total: ${summary.total}, Pending: ${summary.pending}, Published: ${summary.published}`);

  // 3. List confessions
  console.log('3. Lấy danh sách pending confessions...');
  const page = await client.listConfessions({ status: 'pending', limit: 3 });
  console.log(`✅ Đã lấy ${page.items.length} confession pending.`);
  if (page.items.length > 0) {
    const first = page.items[0]!;
    console.log(`   - Bài đầu: ID [${first.id}], nội dung: "${first.content.slice(0, 60)}..."`);

    // 4. Detail
    console.log(`4. Lấy chi tiết confession ${first.id}...`);
    const detail = await client.getConfession(first.id);
    console.log(`✅ Lấy chi tiết thành công, media count: ${detail.media.length}`);

    // 5. History
    console.log(`5. Lấy lịch sử confession ${first.id}...`);
    const history = await client.getConfessionHistory(first.id);
    console.log(`✅ Lịch sử: ${history.length} sự kiện.`);
  }

  // 6. List categories
  console.log('6. Lấy danh sách categories...');
  const { categories } = await client.listCategories();
  console.log(`✅ Categories: ${categories.length} danh mục.`);

  console.log('--- Tất cả kiểm tra MCP Client đều thành công! ---');
}

testMcpClient().catch((err) => {
  console.error('❌ Lỗi kiểm tra:', err);
  process.exit(1);
});
