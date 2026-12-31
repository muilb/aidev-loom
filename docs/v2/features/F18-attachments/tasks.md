# F18 — Ảnh và file ở ô nhập: tasks Phase 3 (draft, chờ Owner duyệt)

[Spec](spec.md), [ADR-032](../../../adr/ADR-032-attachments-package.md), phân tích ở [#913](https://github.com/muilb/aidev-loom/pull/913). Mỗi task một PR dưới 400 dòng gồm cả test, tiêu đề `T-18-xx: …`.

**Làm ở chặng 2.** Không task nào chen vào chặng 1. Riêng T-18-01 chỉ chạy khi Duet báo.

- **Môi trường:** `cloud` là làm được trên máy cloud, phần Windows do CI chạy; `local` là cần máy Windows đã đăng nhập Claude và Codex.
- **Mức** là mức rủi ro theo 03 §11.2. **Dòng** là ước lượng.

## 1. Thứ tự

```
02 ─► 03 ─► 04 ─► 05 ─┬─► 06 ─► 07 ─┬─► 10 ─┐
                      └─► 12 ───────┤       ├─► 13
01 ─► 08 ───────────────────────────┤       │
02 ─► 09 ───────────────────────────┴─► 11 ─┘
```

Làm song song được sau T-18-02: 03 → 05 · 08 (khi 01 xong) · 09.

## 2. Bảng task

| Task | Mô tả | AC / R | Phụ thuộc | File chính | Dòng | Môi trường | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|---|
| T-18-01 | **Đo bằng tài khoản thật**, theo [t-18-01-do-anh.md](../../../plans/phase3/t-18-01-do-anh.md): phần trước (15 lượt Claude, 18 lượt Codex); ghi số vào tài liệu, sửa R10, R16, R19 nếu số đo khác | R10, R16, R19 | Duet báo chạy | `docs/plans/phase3/` | 80 | local | 0 | todo |
| T-18-02 | **Khai báo**: kiểu đính kèm và giới hạn (một chỗ, cửa sổ và engine dùng chung), `attachment.add / remove / get`, trường mới của `session.create`, `input.submit`, `SessionDetail`, transcript, `AgentRunInput.attachments`, `ModelInfo.capabilities.image`, event. PR vào `main` | §6 | Owner duyệt | `contracts/src/attachment.ts` | 300 | cloud | 2 | done (#1018) |
| T-18-03 | **Gói `service-attachments`, phần nhận**: bản nháp ở thư mục tạm, loại theo nội dung, số điểm ảnh từ phần đầu file, giới hạn, tên nhạy cảm, dọn bản nháp khi mở app | R6, R7, R18; AC-18-04, AC-18-06 | 02 | `services/attachments/src/{intake,image-head,limits}.ts` | 390 | cloud | 2 | done (#1029) |
| T-18-04 | **Đọc file chữ và che khoá**: UTF-8, UTF-16, Shift-JIS, chọn lại bảng mã; che ngay lúc nhận, đếm số chỗ | R6, R8; AC-18-05, AC-18-07 | 03 | `services/attachments/src/text.ts` | 260 | cloud | 2 | done (#1030) |
| T-18-05 | **Bảng `session_inputs`**: migration, gắn bản nháp vào yêu cầu (A) hoặc tin (B), chép sang session khác, `attachment.get` | R17, R21; AC-18-14, AC-18-16 (phần engine) | 04 | `adapters/store/src/migrations/`, `services/attachments/src/store.ts` | 340 | cloud | 2 | done (#1033) |
| T-18-06 | **Lõi, trường hợp A**: `session.create` nhận đính kèm; mọi bước nhận yêu cầu, cả reviewer, có đủ đính kèm; không tới Jev, không tới session con; gửi lại khi phiên mới | R12, R15, R16; AC-18-09, AC-18-10, AC-18-12 | 05 | `kernel/src/runner/attachments.ts`, `engine-host/src/attachments.ts`, `steps/` | 390 | cloud | 2 | done (#1052) |
| T-18-07 | **Lõi, trường hợp B**: `input.submit` nhận đính kèm; chỉ lượt của tin đó có; trích đoạn ghi tên file; báo ảnh hãng mới chưa thấy; transcript và event chung cho hai trường hợp | R13, R16, R22, R23; AC-18-11, AC-18-13, AC-18-17 | 06 | `kernel/src/runner/attachments.ts`, `excerpt.ts` | 350 | cloud | 2 | done (#1061) |
| T-18-08 | **Hai adapter gửi ảnh**, năng lực `image`, model dự phòng không nhận ảnh thì bỏ qua; adapter giả ghi lại ảnh đã nhận; bộ kiểm chung | R11, R15; AC-18-08 | 01, 02 | `providers/*`, `kernel/src/runner/agent-fallback.ts` | 320 | cloud | 2 | done (#1025) |
| T-18-09 | **Giao diện dùng chung**: dán, thả, chọn, vẽ lại ảnh, ô đính kèm, màn xem, dòng nhắc, lỗi ở đúng ô; bàn phím; chữ vi và ja | R1–R3, R9, R10; AC-18-01, AC-18-02 | 02 | `apps/ui/src/components/attachments/` | 390 | cloud | 1 | done (#1048, #1049) |
| T-18-10 | **Hộp Session mới (A)**: gửi kèm yêu cầu, giữ khi lỗi, token ở Xem trước, chạy lại, "Chạy workflow từ chat" | R4, R5, R20; AC-18-03, AC-18-16 (phần giao diện) | 07, 09 | `apps/ui/src/screens/sessions/new-session/` | 330 | cloud | 1 | done (#1057) |
| T-18-11 | **Chat (B) và hội thoại**: gửi kèm tin, giữ khi lỗi, hàng ảnh nhỏ ở mục "Bạn", báo ảnh cũ và nút đính kèm lại, ô "file đã dọn" | R4, R16, R22; AC-18-03, AC-18-13 (phần giao diện) | 07, 08, 09 | `apps/ui/src/screens/sessions/` | 360 | cloud | 1 | done (#1058) |
| T-18-12 | **Dọn dữ liệu**: loại mới, số ngày ở Settings, xem trước, dọn cùng file phiên của SDK, báo chưa xong | R19; AC-18-15 | 05 | `services/attachments/src/cleanup.ts`, `services/audit/`, `apps/ui/src/screens/settings/` | 330 | cloud | 2 | done (#1055) |
| T-18-13 | **E2E bản đóng gói** cho cả hai trường hợp; trên Windows thật: dán, kéo thả, và phần đo còn lại (10 lượt Claude) | R1, R15; AC-18-18 | 08, 10, 11, 12 | `apps/desktop/e2e/`, `docs/plans/phase3/` | 260 | cloud, local | 0 | doing (#1073, #1176: E2E và test còn thiếu; còn phần đo với Claude thật) |

## 3. AC nào ở task nào

| AC | Task | AC | Task |
|---|---|---|---|
| AC-18-01 | 09, 13 | AC-18-10 | 06 |
| AC-18-02 | 09 | AC-18-11 | 07 |
| AC-18-03 | 10, 11 | AC-18-12 | 06 |
| AC-18-04 | 03 | AC-18-13 | 07, 11 |
| AC-18-05 | 04 | AC-18-14 | 05 |
| AC-18-06 | 03 | AC-18-15 | 12 |
| AC-18-07 | 04 | AC-18-16 | 05, 10 |
| AC-18-08 | 08 | AC-18-17 | 07 |
| AC-18-09 | 06 | AC-18-18 | 13 |

## 4. Việc phải nhớ khi làm
- `contracts/src/agent.ts` và `kernel/src/runner/agent-gateway.ts` gần trần 400 dòng: kiểu mới và phần nối vào lượt đặt ở **file riêng**, chỗ cũ chỉ gọi sang.
- `service-views` và `service-workflow-catalog` sát trần: không thêm gì vào hai gói này.
- #849 dùng lại gói này: bước `facts` ở đó không trả chữ của file ngoài repo; bước `draft` nhận file qua R12. Sửa danh sách task của #849 khi việc đó được giao.
- Bản sau, chưa có mã task: kiểu trường `file` ở bước `input`, Word và Excel, PDF, cho agent tự mở file dài.
