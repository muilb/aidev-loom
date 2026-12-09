# Brief — Phase 0 (Chuẩn bị) của aidev v2, repo `aidev-loom`

## Bối cảnh
aidev v2 là bản làm lại PoC aidev:
- ứng dụng desktop Electron, chỉ chạy trên Windows;
- chạy workflow AI trên repo git, gồm Claude + Codex làm provider cắm được tới mức model, Jev ra quyết định, check, người duyệt.

Quy trình SDD, spec nằm ở `D:\Work\Projects\000.BRC-AI\aidev\docs\v2\` (chưa commit trong repo PoC).

Trạng thái duyệt:
- **Đã duyệt ngày 2026-12-09:** README, 01-architecture, 02-framework-spec, 03-sdd-process; feature F01, F02, F16.
- **Đang duyệt** ở một session khác: F03–F15. Session đó là nơi **duy nhất** sửa `docs/v2`.

Tên và quy tắc:
- Repo tên `aidev-loom`; sản phẩm và package vẫn tên aidev, scope `@aidev/*`.
- README §5: chưa đạt tiêu chí thoát Phase 0 thì không viết code feature Phase 1.
- Báo cáo cho Owner bằng tiếng Việt.

## Đọc trước (chỉ đọc, không sửa)
Trong `D:\Work\Projects\000.BRC-AI\aidev\docs\v2\`:
- `README.md` §5: dòng Phase 0 và tiêu chí thoát.
- `01-architecture.md`:
  - §3: bố cục package;
  - §3.1: quy tắc phụ thuộc;
  - §3.2: ngân sách kích thước;
  - §8: công nghệ;
  - §9: spike S1–S10.
- `03-sdd-process.md`:
  - §3, §9;
  - §4.2: template ADR;
  - §5: cổng CI;
  - §11.2: `risk-level`;
  - §11.4: Approver shadow.
- `02-framework-spec.md` khi cần contract: §5 provider, §5b Decider, §7.3, §14.

PoC `D:\Work\Projects\000.BRC-AI\aidev` chỉ để tham khảo ("ghi chú SDK từ PoC"); đọc, không sửa.

## Việc cần làm, theo thứ tự
1. **Dựng monorepo** đúng 01 §3:
   - pnpm workspace; các package `contracts`, `kernel`, `steps`, `providers/*`, `adapters/*`, `engine-host`, `apps/desktop|ui|cli`, và thư mục `workflows/`. Package rỗng hoặc gần rỗng cũng được.
   - TypeScript strict.
   - ESLint + `max-lines` theo 01 §3.2, dependency-cruiser theo 01 §3.1.
   - Vitest.
   - Kiểm thiếu khoá i18n (`vi.json` / `ja.json`).
   - `scripts/risk-level` (03 §11.2) và khung `scripts/trace-check`.
   - Workflow GitHub Actions `windows-latest` chạy mọi cổng. Viết sẵn file; chưa có remote.
   - Mọi cổng xanh khi chạy local.
2. **Spike S1–S10** (01 §9). Mỗi spike có:
   - ghi chú kết luận ngắn;
   - ADR trong `docs/adr/` theo template 03 §4.2, trạng thái `proposed` (chỉ Owner mới `accepted`);
   - code hoặc test khi spike cần, ví dụ `adapters/process`, `adapters/git` cho S6, `provider-testkit` cho S9.

   Thứ tự làm:
   - Làm trước các spike không cần secret: S5, S6, S7, S2, S9 (dùng fake).
   - Sau đó S1, S3, S4, dùng CLI Claude / Codex nếu máy đã đăng nhập.
   - S8: chạy Playwright `_electron` local và soạn sẵn job CI.
   - S10 cần khoá Jev lấy từ biến môi trường.

   **Mục bổ sung cho S1 (Claude) và S9 (Codex)** — đến từ F06 §4.3 (R12–R17), duyệt 2026-12-09:
   - **Cache:**
     - Đo tỉ lệ cache trong một bước nhiều vòng.
     - Đo cache ở lần gọi đầu của bước thứ hai khi chạy ở **worktree khác**, so 2 cấu hình:
       - (a) `systemPrompt` preset + `append` cố định + `excludeDynamicSections: true`, memory/feedback ở message đầu;
       - (b) memory nằm trong `append`, không có `excludeDynamicSections`.
     - Ghi `cache_read_input_tokens`, `cache_creation_input_tokens`, `modelUsage`, `total_cost_usd`.
   - **Điều khiển lượt:** `maxTurns` → kết quả `error_max_turns`; `taskBudget` (alpha) có dùng được không; `interrupt()` / `abortController` dừng trong ≤ 5 s.
   - **Nén:**
     - Khi nào SDK phát `compact_boundary` và các trường của nó.
     - Hook `PreCompact` có nhận / truyền được chỉ dẫn giữ nội dung khi nén không.
     - `getContextUsage()` trả những gì.
   - **File phiên:**
     - SDK ghi file phiên ở đâu với `persistSession` true/false.
     - `sessionStore` có cho lưu trong `<AIDEV_HOME>` không.
     - Cách xoá an toàn chỉ các `sdkSessionId` do aidev tạo.
   - **Codex (S9):**
     - Trường usage, gồm `cached_input_tokens`.
     - Cơ chế tự nén.
     - Nơi lưu rollout / session.
     - Có tương đương `systemAppend` không.
   - Kết quả ghi vào ADR của S1/S9; chỗ nào khác F06 §4.3 thì ghi vào `docs/spec-change-proposals.md`.
3. **Approver shadow (03 §11.4):** chỉ chuẩn bị config / script, vì cần PR trên GitHub.

## Quy tắc
- **Không sửa `docs/v2`.** Spike cho thấy spec phải đổi thì ghi vào `docs/spec-change-proposals.md` của repo này (spec, mục, đề xuất, bằng chứng) rồi làm tiếp. Các chỗ có khả năng phải đổi: S2 → 02 §7.3, S3 → F07, S4 → F06, S10 → F14.
- **Không code feature Phase 1:** không làm màn hình, không làm hành vi của F01/F02/F16.
- **Git:**
  - commit local, từng commit nhỏ (hoặc branch local rồi merge vào `main`);
  - không push, không tạo repo hoặc remote GitHub;
  - không commit secret.
- **Dừng và hỏi Owner, không tìm cách lách**, khi:
  - cần secret: đăng nhập Claude/Codex, khoá Jev. Nhờ Owner tự đăng nhập hoặc tự đặt biến môi trường, không bao giờ dán khoá vào chat;
  - cần repo GitHub;
  - một lựa chọn mâu thuẫn với 01/02/03.

## Xong khi
- Repo build được; lint, phụ thuộc, kích thước, test, i18n đều xanh khi chạy local.
- Mỗi spike có ghi chú + ADR `proposed`, hoặc ghi rõ đang chờ gì.
- Báo cáo cuối (tiếng Việt) liệt kê:
  - các commit;
  - ADR chờ Owner duyệt;
  - các mục trong `docs/spec-change-proposals.md`;
  - phần còn lại để thoát Phase 0 ("CI xanh trên Windows" cần repo GitHub).
