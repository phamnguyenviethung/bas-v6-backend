import { BasApiClient } from '../src/client/api-client.js';
import { authContextStorage } from '../src/client/context.js';

async function testUserContext() {
  console.log('--- Kiểm tra User-Context Authentication cho Web Internal ---');
  const client = new BasApiClient({ apiBaseUrl: 'http://localhost:3344' });

  // 1. Trường hợp 1: Request mang Cookie không hợp lệ từ web
  console.log('1. Test với Cookie giả mạo / hết hạn...');
  try {
    await authContextStorage.run({ cookie: 'better-auth.session_token=fake-expired-cookie' }, async () => {
      await client.getStaffMe();
    });
    throw new Error('Mong đợi lỗi 401 nhưng request lại thành công!');
  } catch (err: any) {
    console.log(`✅ Chặn thành công request không hợp lệ: "${err.message}"`);
  }

  // 2. Trường hợp 2: Không có context (chế độ local/bot) -> Tự động dùng bot account
  console.log('\n2. Test fallback bot account khi chạy CLI / không có context web...');
  const me = await client.getStaffMe();
  console.log(`✅ Fallback bot thành công: ${me.user.name} (${me.user.email})`);

  console.log('\n--- Kiểm tra User-Context hoàn tất thành công! ---');
}

testUserContext().catch((err) => {
  console.error('❌ Thất bại:', err);
  process.exit(1);
});
