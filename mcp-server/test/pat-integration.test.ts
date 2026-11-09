import { BasApiClient } from '../src/client/api-client.js';
import { authContextStorage } from '../src/client/context.js';

async function testPatEndToEnd() {
  console.log('--- Kiểm tra luồng PAT của Staff từ MCP Server tới Backend ---');

  const hungPat = 'cfs_pat_ecf24656048449cb8263437c4336cf9e5ovc10wp';
  console.log(`1. PAT của Hưng: ${hungPat}`);

  const client = new BasApiClient({ apiBaseUrl: 'http://localhost:3344' });

  // 2. Chạy request trong context của Hưng (mô phỏng request từ Claude Desktop / ChatGPT của Hưng)
  await authContextStorage.run({ authorization: `Bearer ${hungPat}` }, async () => {
    const me = await client.getStaffMe();
    console.log(`2. ✅ Backend xác thực thành công qua PAT: ${me.user.name} (${me.user.email})`);
    console.log(`   - SuperAdmin: ${me.user.isSuperAdmin}`);
    console.log(`   - Permissions: ${me.user.permissions.join(', ')}`);

    const summary = await client.getModerationSummary();
    console.log(`3. ✅ Lấy Summary bằng quyền của Hưng: Total ${summary.total}, Pending ${summary.pending}`);
  });

  console.log('\n--- Kiểm tra PAT end-to-end thành công 100%! ---');
}

testPatEndToEnd().catch((err) => {
  console.error('❌ Lỗi:', err);
  process.exit(1);
});
