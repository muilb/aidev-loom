# Phase 1: checklist demo trên Windows với Claude thật (P1-2)

> Việc P1-2 của [kế hoạch Phase 2](../phase2/README.md) §1. Owner chạy trên máy Windows; phiên điều phối soạn (Q2, Owner
> chốt 2026-12-15). Đợt chạy thử 2026-12-14 ghi ở [trial-findings.md](trial-findings.md). Bản này đi qua đúng 4 tiêu chí
> thoát của README §5 (Phase 1), với Claude thật thay cho `provider-fake` của E2E.

## 0. Chuẩn bị

- [ ] Windows 10/11 x64; Node ≥ 22.18, pnpm theo `packageManager` của `package.json`, git.
- [ ] Claude Code đã đăng nhập trên máy (hoặc biến môi trường `ANTHROPIC_API_KEY`), như gợi ý ở Settings › Agent.
- [ ] Lấy `main` mới nhất, rồi `pnpm install`.
- [ ] Đóng gói bản thường (không phải bản E2E): `pnpm --filter @aidev/desktop pack:dir` → chạy
      `apps/desktop/release/prod/win-unpacked/aidev.exe`.
- [ ] Để dữ liệu demo tách khỏi lần chạy thử trước: đặt `AIDEV_HOME` tới một thư mục trống (01 §5.1) trước khi mở app.
- [ ] Có sẵn một repo git để làm project (ví dụ `project-wiki`).

## 1. Tạo project → mở chat → Claude trả lời, bấm Dừng lượt được

- [ ] Màn Projects: thêm thư mục gốc repo; project hiện trong danh sách (không báo lỗi gốc repo).
- [ ] Tạo chat trong project, gửi một câu hỏi về repo (ví dụ "Repo này làm gì?") → Claude thật trả lời. Các dòng gọi tool hiện
      lần lượt; câu trả lời cuối hiện nguyên khối khi xong (Owner chấp nhận cho Phase 1, trial-findings B5).
- [ ] Gửi câu hỏi dài hơn, bấm **Dừng lượt** khi đang trả lời → lượt dừng, chat về trạng thái chờ nhập, gửi tiếp được.
- [ ] Nhờ "sửa file X" → không có tool ghi nào được thực thi (chat chỉ đọc, F04 AC-04-01).
- [ ] Chat hiện ở mục **Chats** (không nằm trong cây project — đúng spec F01 R2 sau B1).

## 2. Khởi động lại app → thấy lịch sử chat

- [ ] Thoát app hẳn (menu khay › Thoát nếu có khay), mở lại `aidev.exe` với cùng `AIDEV_HOME`.
- [ ] Mục Chats còn đủ chat; mở chat → thấy đủ các lượt trước, gửi tiếp được.

## 3. Đổi VI ↔ JA có hiệu lực ngay

- [ ] Settings › Chung › Ngôn ngữ giao diện: đổi sang 日本語 → toàn bộ giao diện đổi ngay, không cần khởi động lại.
- [ ] Đi qua 6 màn (Sessions, Workflows, Projects, Memory, Audit, Settings): không còn chuỗi tiếng Việt, không chữ bị cắt.
      Thuật ngữ khớp `docs/glossary.md` (đã duyệt 2026-12-15).
- [ ] Đổi lại Tiếng Việt → đổi ngay.

## 4. Playwright E2E chạy trong CI

- [ ] Workflow `e2e` xanh trên commit đem demo (xem tab Actions); artifact `e2e-screens` có ảnh 6 màn VI / JA.

## 5. Ghi kết quả

- [ ] Lỗi gặp phải: ghi vào [trial-findings.md](trial-findings.md) (mục mới B4, B5…), kèm gói chẩn đoán
      (Settings › Bảo mật › Xuất gói chẩn đoán) nếu cần.
- [ ] Đạt cả 4 mục: báo trong chat để phiên điều phối ghi P1-2 xong ở kế hoạch Phase 2 §1.
