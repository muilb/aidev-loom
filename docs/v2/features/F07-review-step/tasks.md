# F07 — Bước `review` (review chéo): tasks Phase 3 (approved, Owner duyệt khi gộp plan, 2026-12-30)

Plan: [plan.md](plan.md). Mỗi task một PR dưới 400 dòng, tiêu đề `T-07-xx: …`. Owner đã duyệt plan khi gộp, 2026-12-30.

- **Môi trường:** `cloud` là làm được trên máy cloud, phần Windows do CI chạy; `local` là cần máy Windows đã đăng nhập Claude và Codex.
- **Dòng:** ước cả code và test. Task nào vượt 400 thì tách trước khi mở PR.
- **Đích:** `int/p3-board` hoặc nhánh Duet chỉ định lúc giao việc. Riêng phần sửa đặc tả (T-07-15, T-07-17, T-07-18) là PR riêng vào `main`. Không task nào sửa cột Trạng thái trong PR code.

## 1. Thứ tự

```
01 ─► 02 ─┬─► 05 ─┐
          └─► 08 ─┤
01 ─► 06 ─────────┼─► 09 ─┬─► 10 = M1 ─► 17 ─► 18 · 19 · 21
03 ─► 04 ─┬─► 07 ─┘       └─► 15, 20
          └─► 11 ─────────────► 10
07 ─► 12 ─► 13 ─┐
05, 11 ─► 14 ───┼─► 16 = M2 ─► 22 (cần cả 20)
15 ─────────────┘
```

Sau T-07-01, ba nhánh làm song song được: 02 → 05, 08 · 03 → 04 → 07, 11 · 06.

## 2. Bảng task

### M1 — bước `review` chạy từ đầu tới cuối

| Task | Mô tả | AC / R | Phụ thuộc | File chính | Dòng | Môi trường | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|---|
| T-07-01 | **Khai báo bước `review`**: schema `with` (reviewer 1 đến 3 theo Q-F07-5, `diversity`, `context`, `criteria_file`, `memory`, `threshold`; `parallel: true` báo lỗi tới T-07-21), schema reviewer trả về theo tập strict, output của bước, cổng `ReviewGateway` | R1b, R2, §6; ADR-003 | Owner duyệt, Q-F07-5, T-05-18 (dời bảng loại bước sang `contracts`) | `contracts/src/review.ts`, `review-api.ts`, `step.ts` | 300 | cloud | 2 | done (#908) |
| T-07-02 | **Mọi nơi tìm vai trò và prompt file thấy cả bước `review`**: hàm chung trong `contracts` thay các chỗ gọi `agentSteps()` cho việc này; validate vai trò gốc phải là `reviewer`; mục tĩnh nhạy cảm trong `context.files` là lỗi; đổi `criteria_file` của repo thì phải tin cậy lại | 02 §3.8 quy tắc 8, 9; AC-07-16 (phần validate), AC-12-22 | 01 | `contracts/src/workflow*.ts`, `api/workflow-trust.ts`, `kernel/src/runner/snapshot.ts`, `engine-host/src/plugin-snapshot.ts`, `roles.ts`, `service-workflow-catalog/src/trust-content.ts` | 350 | cloud | 2 | done (#914) |
| T-07-03 | **Tách phần finding thành `service-findings`** (ADR-027, trần 800; `service-review` hạ xuống 400). Chỉ di chuyển code và test, cùng API, cùng mã lỗi | ADR-013 §4 | Owner duyệt, Q-F07-1 | `packages/services/findings/`, `review/src/index.ts`, `size-check.ts`, `.dependency-cruiser.cjs`, CODEOWNERS, 01 §3 | 390 | cloud | 2 | done (#856) |
| T-07-04 | **Mỗi reviewer một lần báo**: migration (số kế tiếp lúc gộp, dự kiến 013); giữ mức cao nhất trong một bước; báo lại finding đã gộp thì tính cho finding được giữ | R5, AC-07-04 (phần ghi), AC-07-12 | 03 | `adapters/store/src/migrations/012_review.ts`, `findings/src/lifecycle.ts` | 260 | cloud | 2 | done (#902) |
| T-07-05 | **Chọn agent cho từng reviewer lúc tạo session**: chuỗi `agent` hoặc vai trò; khác model với implementer và với nhau; lưu snapshot theo khoá `<bước>#<thứ tự>`; dự phòng lúc chạy dùng cùng khoá | AC-07-10 (phần chọn), AC-07-11 | 02 | `kernel/src/session/create.ts`, `runner/snapshot.ts`, `runner/agent-fallback.ts` | 330 | cloud | 2 | done (#951, #965) |
| T-07-06 | **Đọc diff và tài liệu ở đúng commit**: diff cả session, diff vòng này, file theo mẫu; bỏ file nhạy cảm và báo lại; đúng phạm vi đọc của project; test với worktree có thay đổi chưa commit | R1, R1b; AC-07-14, AC-07-16 (phần chạy) | 01 | `adapters/git/src/files-at.ts`, `engine-host/src/review-source.ts` | 380 | cloud | 2 | done (#916) |
| T-07-07 | **Gộp kết quả và so ngưỡng**: bỏ `ref` sai, gộp theo `ref` rồi fingerprint, không tính finding đã bỏ qua, thêm finding khi "fail không nêu lý do", liệt kê cặp chưa chắc | R2, R4, R5; AC-07-04, AC-07-13, AC-07-20 | 01, 04 | `findings/src/merge.ts` | 330 | cloud | 2 | done (#957) |
| T-07-08 | **Dựng prompt cho reviewer**: chỉ dẫn có sẵn, tiêu chí, yêu cầu của session, `context` trong khung dữ liệu với trần 60 000, finding đang mở, hai diff; phần cố định đứng trước | R1, R1c; AC-07-14, AC-07-17 | 02 | `steps/src/review/prompt.ts`, `context.ts` | 340 | cloud | 1 | done (#967) |
| T-07-09 | **Chạy bước `review`**: từng reviewer một, lượt chỉ đọc có schema, thử lại một lần, trả finding và output; đăng ký bước; thêm một dòng khai báo ở bảng loại bước | R2, R3, R8; AC-07-01, AC-07-02, AC-07-03, AC-07-18 | 05, 06, 07, 08 | `steps/src/review/index.ts`, `steps/src/index.ts`, `engine-host/src/step-gateways.ts`, bảng loại bước ở `contracts` (chỗ mới của T-05-18) | 380 | cloud | 2 | done (#958, #996, #1178, #1205) |
| T-07-10 | **Kịch bản không giao diện với engine thật**: workflow `code → commit → check → review`, trượt rồi quay về sửa, thiếu yêu cầu không gắn file, hai reviewer; provider giả và git thật | AC-07-03, AC-07-04, AC-07-13, AC-07-15 (phần engine) | 09, 11 | `apps/cli/test/`, `engine-host/test/` | 350 | cloud | 0 | done (#1087) |
| T-07-11 | **Dừng khi kẹt**: hai lần review trượt liên tiếp cùng tập finding còn mở → `failed: stuck`, không quay về nữa; chạy tiếp được sau khi bỏ qua finding hoặc từ `code` kèm ghi chú. F05 dùng luật này cho chạy thử, ca kiểm bên F05 chờ task này | R6; AC-07-05 (phần engine) | 04 | `findings/src/stuck.ts`, `kernel/src/runner/findings.ts`, `flow.ts` | 260 | cloud | 2 | done (#903) |

### M2 — giao diện và workflow có sẵn

| Task | Mô tả | AC / R | Phụ thuộc | File chính | Dòng | Môi trường | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|---|
| T-07-12 | **Query `session.reviews`**: từng lần chạy, từng reviewer, finding của reviewer đó, danh sách ngữ cảnh; phân trang | §5, §6; INV-11 | 07 | `contracts/src/api/`, `findings/src/reviews.ts` | 260 | cloud | 2 | done (#968, #990) |
| T-07-13 | **Thẻ reviewer ở tab Kiểm tra**: hãng và model, verdict, bảng finding lọc theo mức, bấm vị trí mở diff, nhãn "Yêu cầu" cho finding không có file, dòng "Ngữ cảnh"; chữ vi và ja | §5; AC-07-15 (phần giao diện) | 12 | `apps/ui/src/screens/sessions/checks/` | 390 | cloud | 1 | done (#1060) |
| T-07-14 | **Hiện reviewer ở Xem trước, ở màn Workflows, và báo khi kẹt**: mỗi reviewer một dòng kèm lý do bỏ qua; hàng `review` trong bảng bước của màn Workflows; lỗi tạo session chỉ rõ reviewer; thông báo kẹt liệt kê finding lặp | AC-07-05, AC-07-10, AC-07-11 (phần giao diện) | 05, 11 | `apps/ui/src/screens/workflows/`, `new-session/`, `service-workflow-catalog/src/agent-step.ts` (đổi hàm, không thêm dòng) | 330 | cloud | 2 | done (#989, #1059) |
| T-07-15 | **Workflow có sẵn** theo Q-F07-2, kèm tiêu chí review và trang hướng dẫn ngắn. Hai PR: sửa 02 §3.1 vào `main`, code vào `int/p3-board` | — | 09, Q-F07-2 | `workflows/`, `docs/v2/02-framework-spec.md` §3.1 | 180 | cloud | 1 | done (#992, #1071) |
| T-07-16 | **E2E bản đóng gói**: chạy workflow có review, xem thẻ reviewer, bỏ qua finding rồi chạy tiếp | AC-07-05, AC-07-15 | 13, 14, 15 | `apps/desktop/e2e/` | 280 | cloud | 0 | done (#1151) |

### M3 — Jev, memory, song song, chạy thật

| Task | Mô tả | AC / R | Phụ thuộc | File chính | Dòng | Môi trường | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|---|
| T-07-17 | **Hỏi Jev finding đã xử lý chưa** trước vòng sau; tối đa 10 lần mỗi vòng tính chung với T-07-18; hết hạn 50 lần mỗi session thì như Jev tắt, có ghi lý do; `shadow` chỉ ghi lại; `active` thì bỏ khỏi prompt và để reviewer chốt; sửa spec R9 theo Q-F07-3, Q-F07-4 | R9; AC-07-08, AC-07-09 | 10, Q-F07-3, Q-F07-4 | `steps/src/review/resolved.ts`, `findings/src/lifecycle.ts` | 340 | cloud | 2 | done (#1118) |
| T-07-18 | **Hỏi Jev hai finding có trùng không** cho cặp chưa chắc; `active` đủ ngưỡng thì gộp bằng `merged_into`; sửa spec R5 theo Q-F07-3 | R5; AC-07-07, AC-07-09 | 17 | `steps/src/review/same.ts`, `findings/src/merge.ts` | 300 | cloud | 2 | done (#1088, #1118) |
| T-07-19 | **Memory cho reviewer**: `with.memory` dùng cổng memory sẵn có, khối memory nằm trong khung dữ liệu | R1, F15 | 10 | `steps/src/review/prompt.ts`, `steps/src/agent/memory.ts` | 160 | cloud | 1 | done (#1072) |
| T-07-20 | **Codex: phân biệt schema bị từ chối và mất kết nối**: 400 `invalid_json_schema` → `config_error`, không thử lại; mất kết nối giữa lượt có schema → thử lại một lần; test reviewer Codex cố ghi file bị chặn | R3, R7, R8; AC-07-06, AC-07-19 | 09 | `providers/provider-codex/src/`, `steps/src/agent/errors.ts` | 260 | cloud | 1 | done (#946) |
| T-07-21 | **Nhiều reviewer cùng lúc** (`parallel: true`): số thứ tự lượt cấp lúc mở lượt, ngân sách tính cả lượt đang chạy, một reviewer lỗi thì dừng các reviewer còn lại | R5 | 10 | `kernel/src/runner/agent-gateway.ts`, `turn-record.ts`, `steps/src/review/index.ts` | 330 | cloud | 2 | done (#1107, #1118) |
| T-07-22 | **Chạy thật trên Windows**: Claude sửa, Codex review; và Claude sửa, model Claude khác review; ghi chi phí, thời gian, số vòng | AC-07-06, AC-07-10 | 16, 20 | `docs/plans/phase3/` | 100 | local | 0 | todo |
| T-07-23 | **Gom chỗ đọc file cho bước review**: `files-at.ts` và `tree-read.ts` dùng chung một hàm xét "file thường" ở một commit; phần kiểm lúc lưu workflow (`sensitiveName` của kernel) và phần đọc (`isSensitivePath`) dùng chung một danh sách file nhạy cảm, lấy theo bản chặt hơn. Không đổi hành vi nào khác | R1b; AC-07-14, AC-07-16 | 02, 06 | `adapters/git/src/files-at.ts`, `tree-read.ts`, `engine-host/src/scope-diff.ts`, `kernel` | 200 | cloud | 2 | done (#970) |
| T-07-24 | **Báo cho reviewer khi file nằm ở LFS** (Git Large File Storage, kho file lớn của git): diff và `context.files` chỉ thấy file trỏ, nên ghi rõ "file ở LFS, không có nội dung" thay vì đưa chữ của file trỏ | R1, R1b | 06, 08 | `engine-host/src/review-source.ts`, `scope-diff.ts`, `steps/src/review/context.ts` | 160 | cloud | 1 | done (#995) |
| T-07-25 | **Lỗi đăng nhập có nhắc chữ "quota" không bị báo nhầm là hết hạn mức**: chỉ có chữ "quota" thì xét lỗi đăng nhập trước | R7 | 20 | `contracts/src/agent-text.ts` | 40 | local | 1 | done (#979) |
| T-07-26 | **Bỏ qua finding ngay trên thẻ review bị kẹt**: thẻ ở màn session liệt kê đúng các finding lặp lại, bỏ qua hoặc mở lại từng cái, không phải sang tab Kiểm tra; dùng lại `FindingsBox` | R6; AC-07-05 | 14 | `apps/ui/src/screens/sessions/steps/StuckReview.tsx`, `components/approval/FindingsBox.tsx` | 200 | cloud | 1 | done (#1126) |
| T-07-27 | **Thẻ báo kẹt không khuyên cách mà app sẽ từ chối**: nói rõ chưa tự sửa được trong session này; đã bỏ qua hết thì chỉ còn câu chạy tiếp; finding ngoài trang đầu vẫn chỉ sang tab Kiểm tra | R6 | 26 | `apps/ui/src/screens/sessions/steps/StuckReview.tsx` | 80 | cloud | 1 | done (#1094, #1127) |
| T-07-28 | **Reviewer đọc quy tắc của nhóm** (`CLAUDE.md`) khi bước khai `project_instructions: true`; luôn lấy ở branch base của project, chốt lúc tạo session, nên PR đang review không đổi được luật dùng để review chính nó | R1d | 06 | `contracts`, `steps/src/review/`, `engine-host/src/plugin-snapshot.ts` | 300 | cloud | 2 | done (#1137) |
| T-07-29 | **Bước `agent` cũng lấy quy tắc của nhóm ở branch base**, dùng chung một chỗ trong snapshot với bước `review` | F06 §4.1 | 28 | `engine-host/src/plugin-snapshot.ts` | 60 | cloud | 2 | done (#1137) |
| T-07-30 | **Không đọc được quy tắc của nhóm thì báo rõ**: không tạo session, nói lý do ở nút Bắt đầu và ở Xem trước; nhận remote thêm sau khi đăng ký project | R1d, F06 R2b | 28, 29 | `services/project/src/gate.ts`, `manage.ts`, `apps/ui/src/dialogs/new-session/` | 200 | cloud | 3 | doing (xong ở nhánh `p3/ghep/chuyen-d`) |
| T-07-31 | **Skill của repo đọc ở branch base** như `CLAUDE.md`; lệnh trong `.claude/commands` vẫn đọc ở commit cấu hình vì có bước tin cậy riêng | R1d, F06 R2b | 28 | `engine-host/src/plugin-snapshot.ts` | 100 | cloud | 3 | doing (xong ở nhánh `p3/ghep/chuyen-d`) |
| T-07-32 | **`CLAUDE.md` là liên kết trong repo thì đọc file đích**, chỉ đi theo một lần; ra ngoài repo hoặc tới file nhạy cảm thì vẫn chặn. Branch base đã mất thì câu báo khuyên Fetch lại hoặc chọn lại branch base | R1d, F06 R2b | 30 | `adapters/git/src/tree-read.ts`, `apps/ui/src/dialogs/new-session/` | 130 | cloud | 3 | doing (xong ở nhánh `p3/ghep/chuyen-d`) |
| T-07-33 | **Không có thay đổi thì không gọi reviewer**: diff `base..checkedSha` rỗng → bước review xong ngay, không mở lượt AI nào, kết quả ghi rõ là không có gì để xem chứ không ghi "đạt". Đề nghị: bước `failed: no_changes`, lý do bước `agent` đang dùng (F06 R7), đi tiếp theo `on_fail` như mọi bước trượt, để agent chưa làm gì thì không lặng lẽ qua bước sau; workflow muốn bỏ qua thì tự ghi `on_fail: continue`. Luật chung cho mọi workflow có bước `review`, không thêm loại bước, không thêm khoá yml. Luật và AC ở R1e, AC-07-21 đến AC-07-23 (#1180), code sau khi Owner duyệt. Khi code: finding còn mở phải giữ nguyên, không bị ghi `resolved` (lõi hiện coi lần trượt có lý do `no_changes` là đã xem đủ, nên phải báo là chưa xem), có test cho ý này; bước quay lại nhận câu báo và các finding còn mở | R1 | 09 | `steps/src/review/index.ts` | 120 | cloud | 2 | doing (code đã xong ở nhánh, chờ đặc tả #1180 và trần dung lượng #1138) |
| T-07-34 | **Review hỏng giữa chừng thì chạy lại chính bước review**, không quay về bước viết code khi chưa ai chỉ ra lỗi nào. Hỏi Owner ở #1210 | R3b | 33 | `kernel/src/runner/**`, `steps/src/review/**`, `providers/**` | 250 | cloud | 2 | doing (đặc tả #1210, chờ Owner) |
| T-07-35 | **Màn session nói rõ bước chưa chấm được và vì sao**, không ghi "không đạt": dải bước, khung báo khi dừng, tab Kiểm tra; lần chạy lại ghi rõ là chạy lại. Thêm hai trường tuỳ chọn `cutOff`, `rerun` vào `session.steps` và `session.reviews`, suy từ dữ liệu đã có, không migration | R3b, AC-07-31 | 34 | `kernel/src/runner/step-runs.ts`, `apps/ui/src/screens/sessions/` | 60 | cloud | 2 | doing |

T-07-23 và T-07-24 thêm sau review của T-07-06 (#916), T-07-25 thêm sau review của T-07-20 (#946), không nằm trong 22 task của plan Owner đã duyệt. Cả ba là việc nhỏ làm sau, không chặn mốc nào. T-07-26 đến T-07-34 thêm ngày 2026-12-31, cũng ngoài 22 task đó.

## 3. AC nào ở task nào

| AC | Task | AC | Task |
|---|---|---|---|
| AC-07-01 | 09 | AC-07-11 | 05, 14 |
| AC-07-02 | 09 | AC-07-12 | 04 |
| AC-07-03 | 09, 10 | AC-07-13 | 07, 10 |
| AC-07-04 | 04, 07, 10 | AC-07-14 | 06, 08 |
| AC-07-05 | 11, 14, 16 | AC-07-15 | 10, 13, 16 |
| AC-07-06 | 20, 22 | AC-07-16 | 02, 06 |
| AC-07-07 | 18 | AC-07-17 | 08 |
| AC-07-08 | 17 | AC-07-18 | 09 |
| AC-07-09 | 17, 18 | AC-07-19 | 20 |
| AC-07-10 | 05, 14, 22 | AC-07-20 | 07 |
