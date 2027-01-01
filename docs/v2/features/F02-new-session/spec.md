# F02 — Tạo session: nhập yêu cầu, chọn workflow có sẵn
Trạng thái: approved (Owner duyệt 2026-12-09; §7 chia AC theo phase theo kế hoạch Phase 1, Owner duyệt cùng ngày; R9 định nghĩa tham số chính, §6 `budget?` khi duyệt F14, Owner duyệt cùng ngày; R6 thêm nhãn cảnh báo provider không bị giới hạn đọc (AC-06-18, T-06-50), Owner chốt 2026-12-23, duyệt khi merge PR; R6, R6b, R7, §5 hộp hai cột, Xem trước luôn mở, Owner chốt 2026-12-28 (issue #447, #690), chờ Owner duyệt câu chữ khi merge PR; R7 liên kết mở tab Checks khi repo chưa có `checks.yaml` (F08 R12, Phase 3), Owner chốt hướng 2026-12-29 (chat Claude Duet), chờ Owner duyệt câu chữ khi merge PR; R7b, AC-02-15 (bắt đầu từ một PR, F10 R17), chờ Owner duyệt khi gộp PR)   Phase: 1 (tối thiểu: chat), 2 (đầy đủ)   Liên quan: F04, F05, F14, 02 §3.2, §3.4, §3.9, §3.10

## 1. Mục tiêu
Tạo session nhanh:
1. Nhập **yêu cầu** (việc cần làm).
2. **Chọn một workflow có sẵn**.
3. Bấm Bắt đầu.

Sau đó workflow **chạy tự động**, chỉ dừng ở các điểm cần người. Không phải gõ lệnh, không phải nhớ cú pháp. Không cần màn hình "New task" nhiều trường như PoC.

## 2. Phạm vi
- Trong: hộp thoại "Session mới", ô yêu cầu, chọn workflow, form tham số tự sinh, chọn project, xem trước, gợi ý workflow (Jev, phase 3), tạo.
- Ngoài: lịch hẹn giờ chạy, template lưu sẵn (dùng "Chạy lại" của F01), gõ lệnh dạng `/ten-lenh` để chạy workflow.

## 3. User story
- Là dev, tôi ghi "Thêm validate email cho form đăng ký", chọn workflow *Thực hiện một thay đổi*, bấm Bắt đầu, rồi đi làm việc khác tới khi app báo cần tôi duyệt.
- Là dev, tôi chỉ muốn hỏi về code: chọn *Chat* (hoặc để mặc định), ghi câu hỏi, Enter.
- Là người dùng mới, tôi xem mô tả và các bước của từng workflow trước khi chọn.

## 4. Hành vi
- R1. Mở hộp thoại **Session mới** bằng `Ctrl+N` hoặc nút `+` ở sidebar. Project mặc định = project đang chọn ở sidebar.
- R2. **Ô yêu cầu**: văn bản nhiều dòng, là đầu vào chính của session (`session.request`). Workflow dùng nó qua `{{session.request}}`. Đính kèm ảnh và file chữ: F18 (Phase 3).
  - Workflow khai báo `input.request: required | optional | none` (02 §3.2). Nếu `none`, ô yêu cầu bị ẩn.
  - Đính kèm đường dẫn file trong project bằng `@` (chỉ chèn đường dẫn).
- R3. **Chọn workflow**: danh sách nhóm theo nguồn (built-in / của tôi / project). Mỗi dòng gồm tiêu đề, mô tả ngắn, số bước, nhãn nguồn. Có ô lọc theo tên/mô tả.
  - Mặc định là workflow dùng lần gần nhất trong project này. Lần đầu: `chat`.
  - Workflow của project ghi đè workflow cùng id → hiện nhãn "ghi đè".
- R4. **Form tham số**: nếu workflow khai báo `params`, form tự sinh dưới ô yêu cầu:
  - string → ô text (kèm pattern);
  - integer → số;
  - boolean → công tắc;
  - enum → chọn;
  - list → ô nhiều giá trị (dán `A, B, C` hoặc mỗi dòng một giá trị được tách tự động).

  Form hiện `label`, `help`, `default`. Lỗi hiện tại từng trường.
- R5. Project: đổi được trong hộp thoại. Workflow có `workspace: worktree` mà không chọn project → nút Bắt đầu bị vô hiệu, có lý do.
- R6. **Xem trước**. Hộp Session mới có hai cột: trái là project, yêu cầu, workflow, tham số, tiêu đề; phải là base, budget và phần Xem trước, luôn mở. Hộp hẹp thì một cột. Hàng nút Huỷ, Bắt đầu cố định ở chân hộp. Phần Xem trước gồm:
  - danh sách bước sẽ chạy (bước có `when` sai bị gạch);
  - provider + model theo vai trò (kết quả `resolveAgent`, 02 §7.2), kèm lý do bỏ qua các mục đứng trước trong chuỗi ưu tiên; bước `review` có mỗi reviewer một dòng, ghi rõ bước và reviewer thứ mấy (F07 R5); mục được chọn chỉ nhờ `allowUnscopedProviders` (`unscoped`, F12 R16) → nhãn cảnh báo "provider này không bị giới hạn đọc" (AC-06-18); vai trò không resolve được → nút Bắt đầu vô hiệu, có lý do;
  - danh sách model còn đang đọc thì các phần khác **hiện ngay**; phần agent báo "Đang đọc danh sách model…" rồi tự điền, nút Bắt đầu khoá tới lúc đó;
  - budget;
  - mức cô lập thực tế (v1: "Mức A — agent có quyền như tài khoản của bạn");
  - Jev bật/tắt cho project;
  - **base**: `origin/main @ 3f2a1c9 (fetch 2 phút trước)`, ràng buộc nhóm đang áp.
- R6b. **Budget của session**: đặt được ngay trong hộp, ở cột phải (R6) (token, thời gian). Mặc định = giá trị của workflow; chỉ được **thấp hơn hoặc bằng** trần app đang đặt trong Settings (F12 R9, 02 §14.2). Budget workflow khai chỉ là mặc định, không phải trần: người dùng đặt cao hơn được, miễn ≤ trần app (Owner chốt 2026-12-21). Nhập cao hơn trần → lỗi tại trường, nút Bắt đầu vô hiệu. Workflow khai cao hơn trần → Xem trước giữ nguyên giá trị workflow khai (không tự cắt xuống trần) và báo vượt trần ngay khi mở; người dùng hạ ô token / phút xuống ≤ trần thì tạo được, còn số lượt không có ô nhập nên phải sửa workflow hoặc trần trong Settings (khớp F12 AC-12-07; Owner chốt 2026-12-21). Giá trị đã chọn ghi vào snapshot.
- R7. **Base và cấu hình** (ở cột phải, R6): mặc định `origin/<branch base>` (F10 R1); tuỳ chọn "base local" (chọn branch local). Cảnh báo không chặn:
  - `.aidev/` ở working tree có thay đổi chưa commit hoặc chưa push — session dùng commit cấu hình, không dùng bản đó (02 §3.9);
  - chọn base local mà `.aidev/` khác bản nhóm → nhãn "cấu hình khác bản nhóm" (ràng buộc nhóm vẫn áp);
  - fetch lỗi → "base có thể cũ".
  - lưu ý kèm chi tiết của validate (`WorkflowPreview.notices`, 02 §3.8): bước có `max_turns` mà provider không áp được (F06 R12), file `.claude/` bị làm sạch khi dựng plugin snapshot (F06 R2b, tối đa 20 tên file + tổng số), `when` so với nhãn `decide` không khai (F14 R17). Tên file và nhãn hiện như dữ liệu.

  Chặn (nút Bắt đầu vô hiệu, có lý do): project cần tin cậy lại (F12 R2b), `requires` không thoả, thiếu danh tính git cho workflow có bước ghi file.

  Workflow có bước `check` mà repo chưa có `.aidev/checks.yaml` (F08 R6) → lỗi kèm liên kết "Mở tab Checks" của đúng project, nơi có nút "Đề xuất từ repo" (F08 R12; Phase 3). Repo dùng `checks.yml` thì coi là đã có (02 §3.9).
- R7b. **Bắt đầu từ** (Phase 3, F10 R17–R20): ở cột phải, trên dòng base, chọn "Branch base" (mặc định) hoặc "Một PR đang mở". Chọn PR từ danh sách PR đang mở của project (lọc theo số, tiêu đề, người viết) hoặc dán link, số PR. Đã chọn PR thì:
  - dòng base ghi PR, người viết, commit cuối, số commit và số file; ô chọn base ẩn đi, vì commit và điểm so do PR quyết định (F10 R18);
  - dưới ô yêu cầu có phần "Nội dung từ PR" hiện đúng chữ sẽ gửi, bỏ chọn được từng mục (F10 R19);
  - ghi rõ ngay dưới ô chọn PR rằng hiện chỉ dùng Claude; Xem trước ghi mục Codex "bỏ qua" kèm lý do (F10 R20);
  - workflow không hợp thì khoá kèm lý do (F10 R20). Chọn sẵn workflow dùng gần nhất cho PR, lần đầu là `review-pr`.
- R8. **Bắt đầu**: nút hoặc `Ctrl+Enter` (với workflow `chat`: `Enter` gửi, `Shift+Enter` xuống dòng). Bấm là hộp thoại đóng và sang màn Sessions ngay, hiện tiêu đề, yêu cầu và "Đang tạo session"; tạo xong → màn đó thành session (F03), chọn trong sidebar. Người dùng rời đi trong lúc chờ thì không bị kéo lại, session vẫn được tạo. Không tạo được → về vị trí trước đó, hộp thoại mở lại với nội dung đã nhập, file đính kèm (F18 R4) và lỗi. Mọi lần kiểm khi tạo (R7, 02 §3.9) vẫn xong trước khi session được ghi. Cửa sổ phụ của một session (F16 R12): hộp thoại đóng khi tạo xong. Workflow chạy tự động theo snapshot.
- R9. **Tiêu đề session** mặc định:
  - dòng đầu của yêu cầu, cắt 60 ký tự;
  - không có yêu cầu → `<tiêu đề workflow> — <tham số chính>`, cắt 60 ký tự. **Tham số chính** = tham số `required` đầu tiên theo thứ tự khai báo; không có → tham số đầu tiên đang có giá trị; giá trị `list` nối bằng ", "; không có tham số nào có giá trị → chỉ tiêu đề workflow.

  Đổi được ngay trong hộp thoại hoặc sau này (F01).
- R10. **Gợi ý workflow bằng Jev** (phase 3, khi project bật Jev và bật "Gợi ý workflow", F12):
  - Ngừng gõ yêu cầu 800 ms → hỏi điểm `workflow.route` (F14 §4.4). Câu hỏi là `choice` trên các workflow của project + `other`.
  - `probabilities[workflow] ≥ 0.8` → hiện chip "Gợi ý: *Thực hiện một thay đổi* (0.91)" cạnh danh sách. Bấm chip mới đổi lựa chọn; **không** tự đổi workflow đang chọn, **không** tự bắt đầu.
  - Jev không chắc, lỗi hoặc tắt → không hiện chip.
- R11. Lịch sử: ô yêu cầu có `↑` gọi lại yêu cầu gần đây (lưu cục bộ 50 mục).

## 5. Giao diện
```
┌ Session mới ─────────────────────────────────────┬──────────────────────────────────────┐
│ Project   [web-shop ▾]                           │ Base    [origin/main ▾]              │
│ Yêu cầu                                          │   @ 3f2a1c9 · fetch 2 phút trước     │
│ ┌────────────────────────────────────────────┐   │ Budget  [2M] token  [60] phút        │
│ │ Thêm validate email cho form đăng ký▌      │   │                                      │
│ └────────────────────────────────────────────┘   │ Xem trước                            │
│ Workflow  [lọc…]                                 │ 1 plan                               │
│ Gợi ý: Thực hiện một thay đổi (0.91)             │ 2 code                               │
│  ○ Chat                      built-in            │ 3 commit                             │
│  ● Thực hiện một thay đổi    built-in            │ 4 test (≤3)                          │
│  ○ Một yêu cầu, nhiều đối tượng  built-in        │ 5 duyệt                              │
│  ○ Sửa lỗi theo ticket       project             │ 6 policy                             │
│ Tham số: Duyệt plan trước khi code [ ]           │ 7 PR                                 │
│ Tiêu đề   [Thêm validate email…]                 │ implementer: claude / opus · Mức A   │
├──────────────────────────────────────────────────┴──────────────────────────────────────┤
│                                                            [Huỷ]  [Bắt đầu  Ctrl+Enter] │
└─────────────────────────────────────────────────────────────────────────────────────────┘
```

## 6. Dữ liệu và API
- Query:
  - `workflow.list({projectId})` → `[{id, title, description, source, stepCount, input, params, overridden}]`
  - `workflow.get({id, projectId})`
  - `workflow.preview({id, projectId, params})` → bước, agent đã resolve, budget, mức cô lập, base, `warnings` (mã), `notices?` (lưu ý kèm chi tiết, R7; vắng = engine chưa điền), ràng buộc nhóm.
- Command `session.create({workflowId, projectId?, request?, params, title?, base?: {kind: 'remote' | 'local', branch}, budget?: {tokens?, turns?, minutes?}, expectedWorkflow?: {source, hash}})` (`expectedWorkflow` = bản đã xem trước, bản sẽ chạy khác → `conflict` / `workflow_changed`, 02 §3.9; `budget` có trong contract từ Phase 1, engine validate ≤ trần app; ô nhập ở R6b từ Phase 2) → `{session}` hoặc lỗi `validation_failed` có `fieldErrors`.
- Validate tham số là hàm thuần trong `contracts` (`validateSessionInput(workflow, {request, params})`), dùng chung UI + engine + CLI.
- CLI: `aidev-cli run <workflowId> --project <path> --request "…" --param key=value` (cho test, CI).

## 7. Tiêu chí chấp nhận
**Theo phase** (trace-check strict theo phase, 03 §2): Phase 1: AC 04, 06, 07, 08, 09, 11. Phase 2: AC 01, 02, 05, 12, 13, 14. Phase 3: AC 10, 15. Phase 4: AC 03.

- AC-02-01: Nhập yêu cầu "Thêm validate email", chọn `implement`, bấm Bắt đầu → session có `request` đúng, `workflowId = implement`, tiêu đề "Thêm validate email", workflow chạy tới bước đầu tiên mà không cần thao tác thêm.
- AC-02-02: Workflow test `fix-ticket` có tham số `ticket` (`pattern: ^[A-Z]+-[0-9]+$`), nhập `abc` → lỗi ở trường `ticket`, nút Bắt đầu vô hiệu, không tạo session.
- AC-02-03: Workflow `implement-each`, tham số `items` dán `auth, billing` + xuống dòng + `report` → `params.items = ["auth","billing","report"]`.
- AC-02-04: Workflow `input.request: required`, ô yêu cầu trống → không tạo được; workflow `input.request: none` → ô yêu cầu ẩn.
- AC-02-05: Workflow `workspace: worktree`, không có project → nút Bắt đầu bị vô hiệu, có lý do.
- AC-02-06: Xem trước hiển thị agent/model **giống hệt** giá trị ghi trong snapshot của session vừa tạo.
- AC-02-07: `session.create` với key tham số không khai báo → lỗi `invalid_input`, không bỏ qua im lặng.
- AC-02-08: `validateSessionInput` cho cùng kết quả ở UI và `aidev-cli` (test dùng chung).
- AC-02-09: Mở lại hộp thoại trong cùng project → workflow mặc định là workflow dùng lần trước.
- AC-02-10: Bật gợi ý Jev, decision-fake trả `implement` 0.95 → hiện chip gợi ý, workflow đang chọn **không** đổi, không session nào được tạo. Trả 0.6 → không hiện chip.
- AC-02-11: Toàn bộ hộp thoại thao tác được chỉ bằng bàn phím (NFR-09).
- AC-02-12: `main` local cũ hơn `origin/main` → Xem trước hiện base `origin/main @ <sha mới>`; chọn "base local" → hiện `main @ <sha cũ>` và nhãn "cấu hình khác bản nhóm" nếu `.aidev/` khác.
- AC-02-13: Project "cần tin cậy lại" → nút Bắt đầu vô hiệu, lý do có link mở màn tin cậy lại.
- AC-02-14: Trần token 2M, đặt budget 1M trong hộp Session mới → snapshot session có budget 1M; đặt 3M → lỗi tại trường budget, nút Bắt đầu vô hiệu, không tạo session.
- AC-02-15: Đổi "Bắt đầu từ" sang một PR → danh sách PR, nội dung sẽ gửi và lý do khoá workflow hiện đúng F10 R17–R20, thao tác được chỉ bằng bàn phím; đổi về "Branch base" → yêu cầu, tham số đã nhập còn nguyên, không còn chữ nào của PR.

## 8. Câu hỏi mở
- (Đã chốt khi duyệt) Đặt budget trong hộp thoại: có, ở cột phải (R6), chỉ được thấp hơn hoặc bằng trần (R6b).
- (Để sau) "Workflow yêu thích" ghim đầu danh sách: xem lại khi số workflow > 10; ghi trong `ideas.md`.
