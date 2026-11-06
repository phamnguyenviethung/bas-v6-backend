CREATE TABLE "site_faqs" (
	"id" text PRIMARY KEY DEFAULT 'confessions' NOT NULL,
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text,
	CONSTRAINT "site_faqs_singleton" CHECK ("site_faqs"."id" = 'confessions'),
	CONSTRAINT "site_faqs_revision" CHECK ("site_faqs"."revision" >= 0),
	CONSTRAINT "site_faqs_items_array" CHECK (jsonb_typeof("site_faqs"."items") = 'array')
);
--> statement-breakpoint
ALTER TABLE "site_faqs" ADD CONSTRAINT "site_faqs_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
INSERT INTO "site_faqs" ("id", "items") VALUES ('confessions', '[{"id": "40df90c3-fe13-4c07-afbf-a815b4634bfc", "question": "Có cần đăng nhập không?", "answer": {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Không. Bạn có thể gửi confession và xem lại trên cùng trình duyệt mà không cần tài khoản."}]}]}, "visible": true}, {"id": "b01df516-e84f-4b5a-acce-2621b9ec59a4", "question": "Ai biết mình là người gửi?", "answer": {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Bài gửi được hiển thị ẩn danh với cộng đồng. Bạn chỉ cần viết nội dung và thêm ảnh hoặc video nếu muốn. Hãy tránh chia sẻ thông tin riêng tư của bạn hoặc người khác."}]}]}, "visible": true}, {"id": "ad55d21f-7acf-4ca9-9ac1-5782c463f912", "question": "Có thể đính kèm những loại tệp nào?", "answer": {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Tối đa 10 ảnh hoặc video mỗi bài. Ảnh tối đa 10 MB; video tối đa 100 MB và dài không quá 60 giây."}]}]}, "visible": true}, {"id": "f35b66c5-4fca-4da1-ad36-17ac4a047037", "question": "Xem lại confession đã gửi ở đâu?", "answer": {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Chọn “Của tôi” để xem lại nội dung, ảnh và video bạn đã gửi. Hãy dùng cùng trình duyệt đã gửi bài; bài cũ có thể không xuất hiện khi bạn đổi trình duyệt hoặc thiết bị."}]}]}, "visible": true}, {"id": "e3c4ab38-0aff-4158-8921-733ed2a36b72", "question": "Có giới hạn khi gửi không?", "answer": {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Nội dung cần ít nhất 100 ký tự, không có giới hạn số ký tự tối đa. Mỗi người được gửi tối đa 5 bài trong 10 phút. Hãy viết với sự tôn trọng và tránh tiết lộ thông tin cá nhân."}]}]}, "visible": true}]'::jsonb);
