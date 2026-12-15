# F13 — Audit và lịch sử: tasks Phase 2 (draft, chờ Owner duyệt)

Mỗi task ≤ ~400 dòng thay đổi, một PR, tiêu đề `T-13-xx: …`, branch `p2/G/<T-id>-<slug>`. Luồng `G` (Audit, sóng 2b),
môi trường và cách nhận task: xem [kế hoạch Phase 2](../../../plans/phase2/README.md) §6, §10. Vị trí code theo đề xuất B
của [plan](plan.md#2-vị-trí-code-lõi-hay-package-dịch-vụ-mới) (package `@aidev/service-audit`); chỗ đổi khi Owner chọn
cách A ghi ở §2.

## 1. Bảng task

| Task | Mô tả | AC / INV | Phụ thuộc | Luồng | Môi trường | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|
| T-13-21 | `contracts` F13: `contracts/api/audit.ts` schema `.strict()` cho `audit.list`, `usage.report`, `audit.verify`, `audit.export`, `audit.cancel`, `data.cleanupPreview`, `data.cleanup`; `BreakReason`, `VerifyResult`, `CleanupKind`, `UsageReport`; topic `audit` (`AuditJobEventSchema`); `DOMAIN_EVENT_TYPES` thêm `memory_consolidate_skipped`; `DomainEventPayloads` (`data_cleanup`, `audit_exported`, `budget_changed`…); khoá settings `retention.purgeTranscripts`; thêm ba index của plan §5 vào migration 003 (cùng file của T-06-08, trước khi phát hành). Cổng file phiên SDK dùng của T-06-15 | AC-13-04 (một phần: index), AC-12-34 (một phần: contract) | G2, T-06-08, T-06-15 | N-b | duet | 2 | todo |
| T-13-01 | Tạo `@aidev/service-audit` (`packages/services/audit`: `package.json`, `tsconfig.json`, trần trong `size-check`, `services-dag` trong `.dependency-cruiser.cjs`, `CODEOWNERS`); `registerAuditHandlers` nối ở `engine-host`; bộ chạy job nền dùng chung: một job mỗi loại, tiến độ gộp ≤ 10 lần/s qua topic `audit`, `audit.cancel`, job dở khi tắt engine thì bỏ | F13 R4, R6, R9 (nền job) | M0, ADR trần `service-audit` (plan Q1) | G | duet | 2 | todo |
| T-13-02 | Lõi (~35 dòng): `EventLog.verifier(anchors)` dựng `Verifier` bằng keyring trong lõi, khoá không ra ngoài lõi; `EventInput` gõ payload theo `DomainEventPayloads`; `listTurnFiles` / `readTurn` đọc cả `.jsonl.gz`; gói chẩn đoán (`service-diagnostics`) đọc được transcript đã nén | F13 R1, R4, R9 (phần lõi), INV-12 | M0 | G | duet | 2 | todo |
| T-13-03 | `audit.verify`: đọc theo lô 500 dòng tới `maxId` chốt lúc bắt đầu, nhường event loop giữa các lô, tiến độ `{done, total}`, huỷ; đọc neo `logs/audit-anchors.log` một lần lúc bắt đầu qua port của `engine-host` (bỏ dòng hỏng, file thiếu = không neo); kết quả `ok` + `macUnverified` / `broken` + lý do / `truncated` | AC-13-01, AC-13-02, AC-13-12 (engine) | T-13-01, T-13-02 | G | duet | 2 | todo |
| T-13-04 | Test hiệu năng verify: helper dựng nhanh chuỗi 1 000 000 event đã niêm phong (lô 10 000 dòng mỗi transaction, khoá test, DB file trong thư mục tạm); đo đỉnh bộ nhớ (lấy mẫu `process.memoryUsage()` sau GC, plan §8) < 100 MB; tiến độ tăng dần, huỷ giữa chừng, engine vẫn trả lời query trong lúc chạy | AC-13-12 | T-13-03 | G | duet | 2 | todo |
| T-13-05 | `service-views`: `audit.list` lọc theo project, session, loại event, actor (`agent` = mọi vai trò), khoảng thời gian; cursor theo `id` giảm dần, `limit ≤ 200` (INV-11); kèm `seq`, tiêu đề session; export hàm dựng truy vấn lọc `auditEventQuery` cho `service-audit` | AC-13-04 (engine), INV-11 | M0 | G | duet | 1 | todo |
| T-13-06 | `audit.export`: dùng `auditEventQuery`, ghi luồng ra `<path>.part` có backpressure rồi đổi tên; huỷ hoặc lỗi → xoá file tạm; `path` đã tồn tại → `conflict`; kèm transcript: đọc từng tệp lượt (cả `.gz`), che secret lại như gói chẩn đoán; xong → event `audit_exported` `{filter, count, includeTranscripts}` `actor=user` (khoá audit không ghi được: theo plan Q6) | AC-13-03 (engine), AC-13-13 (phần xuất), INV-03, INV-12 | T-13-01, T-13-02, T-13-05 | G | duet | 2 | todo |
| T-13-07 | Test hiệu năng xuất: 100 000 event + transcript giả, đo bộ nhớ như T-13-04 (< 50 MB); file xuất đủ dòng, đúng thứ tự `id`, transcript đã che secret (khoá giả), huỷ giữa chừng không để lại file | AC-13-03 | T-13-06, T-13-04 | G | duet | 2 | todo |
| T-13-08 | `service-views`: `usage.report` phần `agent_turns`, nhóm theo project / workflow / provider / ngày trong khoảng thời gian, một truy vấn tổng hợp SQL (không quét event), ≤ 500 nhóm; token tính budget (02 §14.2), token thô 4 loại, `costUsd` chỉ cộng lượt có số và đếm `turnsWithoutCost` | AC-13-05, AC-13-14 (engine) | M0 | G | duet | 1 | todo |
| T-13-09 | `service-views`: `usage.report` phần Jev từ bảng `decisions` (số lần gọi, token vào, tỉ lệ `jev` / `human` / `default` / `memo` theo điểm, độ trễ p50 / p95) và cột Memory (F15 R47–R48: token chèn và token đọc có nhãn ước lượng, token consolidator và Jev `memory.*` chính xác, % trên token tính budget); test trên dữ liệu giả | AC-13-08 (báo cáo Jev), AC-15-30 (engine: cột Memory) | T-13-08, T-15-12 | G | duet | 1 | todo |
| T-13-10 | Dọn dữ liệu, xem trước `data.cleanupPreview`: quét theo trang session đã kết thúc và không ghim; transcript > 7 ngày chưa nén, thân transcript > N ngày khi bật `retention.purgeTranscripts`, file phiên SDK của session không còn chạy tiếp được (chỉ `sdkSessionId` có trong `agent_turns`, hỏi cổng của provider); trả số mục + dung lượng theo loại, `planId` giữ trong bộ nhớ có hạn | AC-12-34 (engine, xem trước) | T-13-01, T-06-43 | G | duet | 2 | todo |
| T-13-11 | Dọn dữ liệu, thực hiện `data.cleanup({planId})`: làm đúng các mục của bản xem trước (nén gzip nguyên tử, xoá thân transcript, xoá phiên SDK qua cổng của provider), mục đã đổi thì bỏ qua (`skipped`); mỗi loại một event `data_cleanup` `{kind, items, bytes}`; không bao giờ xoá event; chạy nền khi app rảnh theo plan Q5; ghi API cho F12 R14b trong mô tả PR | AC-12-34 (engine), INV-03 | T-13-10, T-13-02 | G | duet | 2 | todo |
| T-13-12 | Test hồi quy R1 trong `engine-host`: chạy `implement` với fake agent + fake decision tới PR; mọi event thuộc danh sách đóng, payload khớp `DomainEventPayloads`, ≤ 8 KB, `agent_turn` không có text, transcript không nằm trong `events` | F13 R1, R2 | M1, T-13-02, T-14-06, T-14-08, T-09-02, T-09-03, T-08-05, T-08-08 | G | duet | 0 | todo |
| T-13-13 | Test INV-16: chạy Decider với `decision-fake` qua mọi nguồn (`jev`, `human`, `default`, `memo`, lỗi); mỗi dòng `decisions` có đúng một `decision_made` hoặc `decision_escalated` (`payload.decisionId`); phần Jev của `usage.report` khớp tổng bảng `decisions` | AC-13-08, INV-16 | T-13-09, T-14-06, T-14-11 | G | duet | 0 | todo |
| T-13-14 | Test AC-13-13 trong `engine-host`: tăng budget khi chat chạm trần (F04 R9) và khi resume với budget mới → mỗi lần một `budget_changed` `actor=user`, đúng `from` / `to` / `reason`; xuất kèm transcript → `audit_exported` `includeTranscripts: true` | AC-13-13 | T-13-06, T-06-13, T-06-14 | G | duet | 0 | todo |
| T-13-15 | UI màn Audit thay trang giữ chỗ: thanh lọc (project, session, loại event, actor, khoảng ngày), danh sách theo trang + "Tải thêm", dòng event (giờ, actor, loại, session `#seq` + tiêu đề, lý do của `policy_override`), trạng thái rỗng / lỗi; namespace `locales/*/f13.json`, thuật ngữ mới vào `docs/glossary.md`; engine giả cho `audit.list`; phần đổi theo lần chạy đánh `data-volatile`. PR này đổi ảnh chuẩn `vi-audit.png`, `ja-audit.png` (`apps/desktop/e2e/__screenshots__/phase1-exit.e2e.ts/`): ảnh chuẩn đổi thì thread Duet của chính task chạy `e2e.yml` với `update_screenshots` trên nhánh PR của task, tải artifact `e2e-screenshot-baselines`, xem từng ảnh VI/JA (không chữ tràn / cắt, JA không ra ô vuông) rồi commit vào cùng PR (cách làm ảnh chuẩn chung, câu hỏi mở 10 của PR #147) | AC-13-04 (UI) | T-16-05, T-13-05 (hoặc engine giả) | G | duet | 1 | todo |
| T-13-16 | UI xác minh + xuất: nút "Xác minh chuỗi" (tiến độ, Huỷ, kết quả ok + số event `macUnverified` / gãy tại `#id` + lý do / bị cắt sau `#id`); nút "Xuất JSONL" (chọn thư mục theo plan Q7, tuỳ chọn kèm transcript có xác nhận, tiến độ, Huỷ, đường dẫn + số event, ghi chú khi `auditRecorded: false`) | AC-13-01, AC-13-02, AC-13-12 (UI) | T-13-15, T-13-03, T-13-06 (hoặc engine giả) | G | duet | 1 | todo |
| T-13-17 | UI Báo cáo usage: chọn nhóm theo + khoảng thời gian; bảng token tính budget + 4 loại token thô; chi phí "—" khi không có số, tổng ghi "chưa gồm N lượt không có chi phí"; phần Jev; cột Memory có nhãn "ước lượng" | AC-13-05, AC-13-14 (UI), AC-15-30 (UI: nhãn "ước lượng") | T-13-15, T-13-08, T-13-09 (hoặc engine giả) | G | duet | 1 | todo |
| T-13-18 | UI điều hướng: bấm event → mở session tại vị trí event (tab Sự kiện); lọc `decision_*` → mở thẻ quyết định kèm "Xem state đã gửi" | F13 R5, R8 | T-13-15, T-03-17, T-03-20, T-14-11 | G | duet | 1 | todo |
| T-13-19 | E2E bản đóng gói (`apps/desktop/e2e`, runner `windows-latest`): mở Audit, lọc theo loại, xác minh chuỗi `ok`, xuất JSONL ra thư mục tạm rồi đọc lại số dòng, mở báo cáo usage | AC-13-04 (E2E) | T-13-16, T-13-17, M2 | G | duet | 0 | todo |

Mã T-13-20 bỏ trống: ảnh chuẩn màn Audit sinh lại trong PR của T-13-15 (cách chung, câu hỏi mở 10 của PR #147).

## 2. Chỗ đổi nếu Owner chọn cách A (đặt R4, R6, R9 trong lõi)

- T-13-01: không tạo package; bộ chạy job ở `packages/kernel/src/audit/`; phụ thuộc "ADR nâng trần lõi" thay cho
  "ADR trần `service-audit`".
- T-13-03, T-13-06, T-13-10, T-13-11: code ở `packages/kernel/src/audit/**`, test ở `packages/kernel/test/` (T-13-04,
  T-13-07 cũng vậy). Mức không đổi (2).
- T-13-05: hàm dựng truy vấn lọc `auditEventQuery` đặt trong lõi; `service-views` import từ `@aidev/kernel`; task lên
  mức 2 vì chạm lõi.
- Số dòng thêm vào lõi: khoảng 775 thay vì khoảng 35.

## 3. AC Phase 2 → task

| AC | Task |
|---|---|
| AC-13-01 | T-13-03 (engine), T-13-16 (UI) |
| AC-13-02 | T-13-03 (engine), T-13-16 (UI) |
| AC-13-03 | T-13-06 (engine), T-13-07 (đo bộ nhớ) |
| AC-13-04 | T-13-05 (engine), T-13-15 (UI), T-13-19 (E2E) |
| AC-13-05 | T-13-08 (engine), T-13-17 (UI) |
| AC-13-08 | T-13-09 (báo cáo Jev), T-13-13 (INV-16) |
| AC-13-12 | T-13-03 (engine), T-13-04 (đo bộ nhớ), T-13-16 (UI) |
| AC-13-13 | T-13-06 (`audit_exported`), T-13-14 (`budget_changed`) |
| AC-13-14 | T-13-08 (engine), T-13-17 (UI) |
