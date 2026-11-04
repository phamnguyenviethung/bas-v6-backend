import { drizzle } from 'drizzle-orm/node-postgres';
import { confessions, confessionStatusHistory } from '../src/lib/db/schema/main-schema';

const stories = [
  'Mấy hôm nay mình thường đến trường sớm hơn một chút. Ngồi ở hành lang lúc sân trường còn vắng, nghe tiếng chổi quét lá, tự nhiên thấy một ngày dài cũng có thể bắt đầu rất nhẹ nhàng.',
  'Tuần trước mình quên mang ô. Một bạn cùng lớp đã đi vòng ra cổng sau chỉ để che ô cho mình một đoạn. Tụi mình trước đó ít nói chuyện, nên mình vẫn nhớ mãi hành động nhỏ ấy.',
  'Có ai từng định bỏ một câu lạc bộ rồi cuối cùng lại thấy nó là phần vui nhất trong tuần không? Mình đã ở lại thêm một buổi, rồi gặp những người chịu ngồi nghe ý tưởng còn dang dở của mình.',
  'Mình hay ngại hỏi khi không hiểu bài. Hôm qua mình thử giơ tay một lần và phát hiện ra vài bạn cũng đang mắc ở đúng chỗ đó. Cả lớp có thêm mười phút để làm lại ví dụ cùng nhau.',
  'Cảm ơn bạn đã để lại một tờ ghi chú trong cuốn sách ở thư viện. Chỉ có một câu ngắn và một hình vẽ nhỏ, nhưng mình đã mỉm cười suốt đoạn đường từ thư viện về lớp.',
  'Mình tập chơi guitar được một thời gian mà vẫn chuyển hợp âm rất chậm. Dạo này mình thu lại mỗi tuần một đoạn nhỏ để nghe, và nhận ra tay mình đã đỡ khựng hơn hồi mới bắt đầu.',
  'Buổi tập văn nghệ hôm nay cả nhóm quên động tác ngay đoạn quan trọng. Tụi mình nhìn nhau cười, rồi quyết định bắt đầu lại từ đầu. Cuối buổi ai cũng mệt nhưng chẳng ai muốn về trước.',
  'Có một hàng cây trên đường đi học mà trước giờ mình luôn đi qua thật nhanh. Hôm nay xe hỏng nên mình đi bộ, mới để ý những chiếc lá non và tiệm bánh thơm ở ngay góc đường.',
  'Bữa trưa mình mang theo hơi nhiều đồ ăn, thế là rủ mấy bạn chia cùng. Cuối cùng tụi mình đổi hộp cơm cho nhau và nói chuyện lâu hơn bình thường. Mình muốn có thêm những buổi trưa như vậy.',
  'Lần đầu tham gia chạy tiếp sức, mình hồi hộp đến mức buộc lại dây giày ba lần. Bạn ở lượt trước nhắc mình cứ chạy theo nhịp đã tập. Khi về đích mình chỉ nghe cả đội reo lên ở phía sau.',
  'Mình vừa tìm thấy cuốn sổ dùng từ đầu năm học. Có những chuyện ngày đó mình tưởng sẽ nhớ rất lâu mà giờ đã quên mất. Đọc lại mới thấy từng ngày bình thường cũng có khá nhiều điều để giữ.',
  'Mình và một người bạn đã không nói chuyện mấy tuần vì hiểu nhầm nhau. Hôm nay hai đứa dành thời gian nói rõ từng chuyện một. Cuộc nói chuyện hơi vụng về, nhưng khi ra về mình thấy lòng nhẹ hẳn.',
  'Hôm nay mình thử tự làm một chiếc thiệp thay vì mua sẵn. Đường cắt hơi lệch và chữ viết cũng không đều, nhưng mình thích cảm giác đã bỏ một buổi chiều để chuẩn bị cho người nhận.',
  'Mình đã trì hoãn bài thuyết trình vì cứ muốn làm mọi thứ thật chỉn chu. Cuối cùng mình bắt đầu bằng ba ý đơn giản rồi nhờ bạn nghe thử. Bản đầu tiên còn nhiều chỗ sửa, nhưng mình đã có chỗ để bắt đầu.',
  'Tan học mình ghé qua sân bóng và thấy một nhóm đang thiếu người. Mình đứng xem một lúc rồi được rủ vào chơi. Lúc đầu cả đội phải nhắc luật cho mình, còn cuối trận tụi mình đã hẹn gặp lại.',
  'Có lần mình đến thư viện chỉ để tránh nắng, rồi tình cờ mở một quyển sách ở bàn gần cửa. Mình đọc liền mấy chương và quay lại hôm sau để tìm tiếp. Dạo này đi học về mình thường chừa một chút thời gian để đọc.',
  'Nhóm mình vừa hoàn thành một dự án nhỏ sau nhiều lần sửa đi sửa lại. Phần mình thích nhất là buổi cuối, khi từng người nói về điều mình học được từ người khác. Mình đã ghi vài câu vào sổ để nhớ lâu hơn.',
  'Hôm nay mình mang máy ảnh đi học và chỉ chụp những góc quen thuộc. Cầu thang, cửa sổ và dãy ghế cuối sân nhìn khác hẳn khi mình chịu đứng lại đủ lâu. Mình định thử chụp cùng những góc đó vào một ngày mưa.',
  'Cuối tuần rồi mình thử dậy sớm đi bộ quanh khu nhà. Mấy cô chú bán hàng đang dọn quầy, còn mình có thời gian mua bánh và ngồi ăn chậm rãi. Mình muốn dành thêm một vài buổi sáng cho thói quen này.',
  'Mình và các bạn trong lớp đang gom sách để làm một góc đọc nhỏ. Có người mang truyện tranh, có người mang sách đã ghi chú chi chít. Mình tò mò không biết cuốn nào sẽ được mượn nhiều nhất.'
];

const endings = [
  '',
  'Mình ghi lại chuyện này để sau này còn nhớ cảm giác lúc đó.',
  'Không biết có bạn nào từng gặp một chuyện tương tự không?',
  'Một chuyện nhỏ thôi mà tới tối mình vẫn nghĩ về nó.',
  'Tự nhiên mình muốn dành thời gian để để ý những điều nhỏ như vậy hơn.',
  'Nếu có dịp, mình muốn kể lại chuyện này cho những người bạn đã có mặt hôm đó.',
  'Mình cũng muốn nghe thêm những câu chuyện bình thường như thế của mọi người.',
  'Trước đây mình thường bỏ qua những khoảnh khắc như vậy vì cứ nghĩ ngày nào cũng giống nhau.',
  'Mình đang tập ghi lại những điều làm mình vui trong tuần. Chuyện này chắc chắn có một chỗ trong danh sách.',
  'Đến giờ mình vẫn nhớ rất rõ ánh sáng lúc đó. Mình không chụp ảnh, nhưng câu chuyện này đủ để mình nhớ lại.'
];

const longerEnding = [
  'Trên đường về, mình thử nghĩ xem điều gì làm buổi hôm đó khác với những ngày khác.',
  'Mình nhớ cả những đoạn ngập ngừng, lúc ai cũng chưa biết nên nói gì.',
  'Rồi có người bắt đầu kể trước và mọi thứ tự nhiên dễ dàng hơn.',
  'Có lẽ lần tới mình sẽ thử là người lên tiếng trước một chút.'
].join('\n');

const count = Number(process.argv[2] ?? 150);
if (!Number.isInteger(count) || count < 100 || count > 200 || process.argv.length > 3) {
  throw new Error('Pass a whole number between 100 and 200, or omit it to seed 150 posts.');
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL is required in .env.local.');
const { hostname } = new URL(connectionString);
if (process.env.NODE_ENV === 'production' || !['localhost', '127.0.0.1', '[::1]'].includes(hostname)) {
  throw new Error('Confession samples can only be seeded into a local development database.');
}

const now = Date.now();
const today = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
}).format(now);
const startOfToday = Date.parse(`${today}T00:00:00+07:00`);
const dayMs = 24 * 60 * 60 * 1000;

const samples = Array.from({ length: count }, (_, index): typeof confessions.$inferInsert => {
  // Guarantee one post per day first, then distribute the rest across the window.
  const daysAgo = index < 31 ? index : Math.floor(Math.random() * 31);
  const span = daysAgo === 0 ? now - startOfToday : dayMs;
  const createdAt = new Date(startOfToday - daysAgo * dayMs + Math.floor(Math.random() * span));
  const content = [
    stories[index % stories.length],
    endings[Math.floor(index / stories.length)],
    index % 9 === 0 ? longerEnding : ''
  ]
    .filter(Boolean)
    .join('\n\n');

  return {
    id: `seed-${String(index + 1).padStart(3, '0')}`,
    content,
    status: 'pending',
    createdAt,
    updatedAt: createdAt
  };
});

const db = drizzle({ connection: { connectionString } });
try {
  const inserted = await db.transaction(async (tx) => {
    const rows = await tx
      .insert(confessions)
      .values(samples)
      .onConflictDoNothing()
      .returning({ id: confessions.id, createdAt: confessions.createdAt });
    if (rows.length > 0) {
      await tx.insert(confessionStatusHistory).values(
        rows.map<typeof confessionStatusHistory.$inferInsert>(({ id, createdAt }) => ({
          id: `${id}-created`,
          confessionId: id,
          toStatus: 'pending',
          createdAt
        }))
      );
    }
    return rows.length;
  });

  console.log(`Seeded ${inserted} pending confessions. Skipped ${count - inserted} existing samples.`);
} finally {
  await db.$client.end();
}
