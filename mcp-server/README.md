# BAS Dashboard MCP Server 🛡️

Model Context Protocol (MCP) server dành riêng cho **BAS Dashboard**, tập trung vào quy trình **xem và duyệt Confessions** (kiểm duyệt nội dung cộng đồng).

Hỗ trợ kết nối với **Antigravity**, **Claude Desktop**, **Cursor** hoặc bất kỳ MCP client nào qua giao thức chuẩn **Stdio**.

---

## 🌟 Tính năng chính

### 1. Xem Confessions (Review Queue)

- **`get_moderation_summary`**: Lấy tổng số confession theo trạng thái (chờ duyệt `pending`, đã duyệt `published`, từ chối `rejected`, ẩn `hidden`).
- **`list_confessions`**: Lấy danh sách confession kèm bộ lọc trạng thái (mặc định là `pending`), tìm kiếm nội dung/ID, giới hạn số lượng và phân trang keyset bằng `cursor`.
- **`get_confession_detail`**: Xem chi tiết bài viết (nội dung gốc, danh sách ảnh/video đính kèm, danh mục, phân tích nhạy cảm của AI, lịch sử duyệt).
- **`get_pending_insights`**: Thống kê hàng đợi đang chờ duyệt (theo độ tuổi tồn đọng và phân bố chủ đề).
- **`get_confession_history`**: Xem toàn bộ audit log lịch sử kiểm duyệt của bài viết (ai đổi trạng thái, lý do gì, khi nào).
- **`list_categories`**: Danh sách các chủ đề/danh mục confession trong hệ thống.

### 2. Duyệt & Kiểm duyệt (Moderation Actions)

- **`approve_confessions`**: Duyệt và xuất bản (published) 1 hoặc hàng loạt confession (`ids: string[]`, tối đa 50 bài/lần).
- **`reject_confession`**: Từ chối confession kèm lý do (ví dụ: _Vi phạm tiêu chuẩn cộng đồng: ngôn từ công kích_).
- **`update_confession_status`**: Đổi trạng thái linh hoạt (`pending`, `published`, `hidden`, `rejected`) kèm lý do.
- **`update_confession_categories`**: Gán hoặc cập nhật chủ đề cho confession nếu AI phân loại chưa chuẩn.
- **`request_ai_highlight`**: Gọi AI tóm tắt nội dung và bóc tách các đoạn nhạy cảm (sensitive) hoặc điểm mấu chốt (key phrases) để hỗ trợ moderator quyết định nhanh.

### 3. Thông tin phiên & Tài khoản

- **`check_auth_status`**: Xem thông tin moderator đang đăng nhập, vai trò và quyền hạn (`confessions:read`, `confessions:manage`, `content:manage`).

### 4. MCP Resources & Prompts

- **Resources**:
  - `bas://summary`: Tóm tắt số liệu kiểm duyệt realtime.
  - `bas://pending`: Danh sách các confession đang chờ duyệt mới nhất.
- **Prompts**:
  - `review_confessions_batch`: Prompt hướng dẫn agent đọc danh sách pending, phân tích vi phạm tiêu chuẩn cộng đồng, tóm tắt và đưa ra đề xuất duyệt/từ chối kèm lý do trước khi xin phép người dùng thực thi.
  - `audit_confession`: Prompt hỗ trợ kiểm toán sâu 1 confession cụ thể theo ID.

---

## ⚙️ Cấu hình môi trường (.env)

Tạo file `.env` tại thư mục `bas-mcp-server/`:

```env
# URL của Backend API (mặc định: http://localhost:3344)
BAS_API_BASE_URL=http://localhost:3344

# Tài khoản kiểm duyệt viên (Tự động đăng nhập và duy trì cookie)
BAS_ADMIN_EMAIL=mcp-moderator@bas.local
BAS_ADMIN_PASSWORD=McpModeratorSecret123!

# (Tùy chọn) Truyền trực tiếp Cookie hoặc Bearer Token nếu không dùng Email/Password
# BAS_SESSION_COOKIE="better-auth.session_token=...; better-auth.session_data=..."
# BAS_AUTH_TOKEN="eyJhbGciOi..."
```

> 💡 **Cơ chế xác thực thông minh:**
> Client tự động đăng nhập qua Better Auth (`/api/auth/sign-in/email`), lưu cookie phiên và đính kèm vào tất cả các request. Nếu phiên hết hạn (mã 401), client tự động refresh/đăng nhập lại 1 lần mà không làm gián đoạn prompt của AI!

---

## 🚀 Cách tích hợp vào AI Tools

### 1. Tích hợp vào Google Antigravity

Thêm vào file cấu hình `~/.gemini/config/mcp_config.json`:

```json
{
  "mcpServers": {
    "bas-dashboard": {
      "command": "bun",
      "args": ["run", "/Users/phamnguyenviethung/Coding/bas/bas-mcp-server/src/index.ts"],
      "env": {
        "BAS_API_BASE_URL": "http://localhost:3344",
        "BAS_ADMIN_EMAIL": "mcp-moderator@bas.local",
        "BAS_ADMIN_PASSWORD": "McpModeratorSecret123!"
      }
    }
  }
}
```

### 2. Tích hợp vào Claude Desktop

Thêm vào file cấu hình Claude Desktop:
`~/Library/Application Support/Claude/claude_desktop_config.json` (macOS):

```json
{
  "mcpServers": {
    "bas-dashboard": {
      "command": "bun",
      "args": ["run", "/Users/phamnguyenviethung/Coding/bas/bas-mcp-server/src/index.ts"],
      "env": {
        "BAS_API_BASE_URL": "http://localhost:3344",
        "BAS_ADMIN_EMAIL": "mcp-moderator@bas.local",
        "BAS_ADMIN_PASSWORD": "McpModeratorSecret123!"
      }
    }
  }
}
```

### 3. Tích hợp vào Cursor

Thêm vào file `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "bas-dashboard": {
      "command": "bun",
      "args": ["run", "/Users/phamnguyenviethung/Coding/bas/bas-mcp-server/src/index.ts"],
      "env": {
        "BAS_API_BASE_URL": "http://localhost:3344",
        "BAS_ADMIN_EMAIL": "mcp-moderator@bas.local",
        "BAS_ADMIN_PASSWORD": "McpModeratorSecret123!"
      }
    }
  }
}
```

---

## 🧪 Kiểm tra & Chạy thử nghiệm

```bash
cd bas-mcp-server

# Kiểm tra kiểu dữ liệu TypeScript
bun run typecheck

# Build ra file JavaScript độc lập (dist/index.js)
bun run build

# Chạy test kết nối trực tiếp với backend
bun run test/integration.test.ts

# Chạy test toàn bộ giao thức MCP stdio (JSON-RPC)
bun run test/mcp-protocol.test.ts
```

---

## 💡 Ví dụ lệnh giao tiếp với AI khi dùng MCP

- _"Cho tôi xem tổng quan số lượng confession đang chờ duyệt hiện tại."_
- _"Lấy danh sách 5 confession pending mới nhất và tóm tắt nội dung từng bài."_
- _"Confession ID `eedba3f6-e238-4ae5-95a9-f7b68cabd52d` có vi phạm tiêu chuẩn gì không? Cho xem chi tiết cả media và AI highlight."_
- _"Duyệt cho tôi bài viết có ID `eedba3f6-e238-4ae5-95a9-f7b68cabd52d`."_
- _"Từ chối confession `112496cb-...` với lý do 'Spam nội dung vô nghĩa'."_
- _"Chạy prompt `review_confessions_batch` để kiểm tra hàng đợi và đề xuất bài nào nên duyệt, bài nào nên từ chối."_
