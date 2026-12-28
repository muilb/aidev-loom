# F05 — Thư viện và editor workflow
Trạng thái: approved (Owner duyệt 2026-12-09; phần xem chỉ đọc dời trọn sang Phase 2 — Phase 1 màn Workflows chỉ là placeholder — theo quyết định của Owner khi duyệt kế hoạch Phase 2, 2026-12-15; §7 thêm dòng Theo phase theo kế hoạch Phase 2 (G3), chờ Owner duyệt trong PR #147; §6, §7 thêm AC-05-16 đến AC-05-19 (session chạy workflow của project, plan §11), Owner chốt hướng 2026-12-22, duyệt khi merge PR của T-05-09; AC-05-20 (file lệnh của repo mà prompt gọi, plan §11.9), Owner chốt 2026-12-23; R5, §5, AC-05-09 khung xem trước là bảng bước, Owner chốt 2026-12-28 (issue #447, #690), chờ Owner duyệt câu chữ khi merge PR)   Phase: 2 (xem, chỉ đọc), 3 (sửa) — xem đầu §4   Liên quan: 02 §3, §4, F02, F03, F16

## 1. Mục tiêu
Thêm hoặc tuỳ biến workflow **không cần sửa code**: xem, nhân bản, sửa YAML có gợi ý + kiểm tra lỗi tức thì, chạy thử với agent giả.

## 2. Phạm vi
- Trong: danh sách workflow theo nguồn, editor YAML (Monaco + schema), xem trước dạng danh sách bước, nhân bản, lưu (user), xuất file để commit vào project, chạy thử khô (dry-run) với agent giả, quản lý file prompt.
- Ngoài: editor kéo-thả đồ hoạ, ghi trực tiếp vào repo của project, chia sẻ qua mạng.

## 3. User story
- Là trưởng nhóm, tôi nhân bản `implement`, thêm bước `lint`, lưu thành `implement-strict` cho nhóm.
- Là người dùng, tôi muốn biết workflow sai chỗ nào trước khi chạy.

## 4. Hành vi
**Theo phase:**
- Phase 1: màn Workflows (icon của F16) chỉ là placeholder ("có ở phase sau"); chỉ hộp thoại Session mới (F02) dùng `workflow.list`.
- Phase 2: màn Workflows **chỉ đọc** — R1 (danh sách built-in và project, nhãn "ghi đè") và R5 (xem trước), dùng chung query `workflow.list`, `workflow.preview` với F02.
- Phase 3: R2–R4, R6–R11 (nhân bản, editor, file prompt, dry-run, lưu, xoá, theo dõi thư mục, validate theo project).

- R1. Danh sách: nhóm theo nguồn (built-in / user / project:<tên>), mỗi dòng: tiêu đề, id, mô tả, số bước, nhãn "ghi đè" nếu bị nguồn sau che.
- R2. Built-in và project: **chỉ đọc** trong app. Nút "Nhân bản" → tạo bản user để sửa.
- R3. Workflow project nằm trong repo (`.aidev/workflows/`), đọc từ commit cấu hình (02 §3.9). App không ghi vào repo; nút "Xuất YAML" lưu file để người dùng tự commit.
- R4. Editor: Monaco + JSON Schema của `aidev/workflow@1` (gợi ý trường, `uses`, `with` theo `configSchema` của step type, `role` gợi ý từ vai trò gốc + vai trò tuỳ chỉnh đã khai báo, kèm `base`). Lỗi validate 02 §3.8 hiện tại dòng, cập nhật khi gõ (debounce 300 ms).
- R5. Khung xem trước là bảng bước: số thứ tự, tên, loại, ghi chú. Nhánh on_fail ghi bằng chữ ("trượt thì quay lại code · tối đa 5 lần"), không vẽ mũi tên. Bước `when` hiện điều kiện, bước `policy` tự chèn hiện mờ.
- R6. File prompt: workflow tham chiếu `prompt_file: prompts/x.md` (tương đối với thư mục workflow); editor mở được file prompt ở tab bên cạnh.
- R7. Dry-run: chạy workflow với `provider-fake` (kịch bản: tất cả pass / bước X fail N lần), check giả, không worktree, không token. Hiện trình tự bước sẽ đi qua.
  - Bước `decide` dùng `decision-fake`. Người dùng chọn nhãn cho từng bước `decide`, hoặc "không chắc" để xem nhánh `on_uncertain`.
  - Preview đánh dấu các bước có `when` phụ thuộc nhãn đó.
- R8. Lưu: validate lại phía engine; lỗi → không lưu. Lưu thành công → có hiệu lực cho session **mới**; session đang chạy không đổi (INV-04).
- R9. Xoá workflow user: hỏi xác nhận; session cũ vẫn xem được (snapshot).
- R10. Thư mục user `<AIDEV_HOME>/workflows/` (02 §3) mở được bằng trình quản lý file; sửa file ngoài app → app nhận thay đổi (watch) và validate lại. File đó đang mở trong editor với thay đổi chưa lưu → hỏi "Tải bản trên đĩa / Giữ bản đang sửa / So sánh"; không tự ghi đè bên nào.
- R11. **Validate theo project**: tham chiếu phụ thuộc project (vai trò tuỳ chỉnh, tên check trong `.aidev/checks.yaml`, `restrict.providers`, `requires`) chỉ kiểm được khi biết project. Editor có ô "Kiểm tra theo project: …"; chưa chọn project → các tham chiếu này hiện **cảnh báo** (không phải lỗi, không chặn lưu). Khi tạo session, F02 validate lại theo project thật.

## 5. Giao diện
```
┌ Workflows ──────────┬ implement-strict (user) ────────────────────────────────────────────────────────────────┐
│ built-in            │ 1 schema: aidev/workflow@1   │ Xem trước                                                │
│  chat               │ 2 id: implement-strict       │ #  Tên      Loại      Ghi chú                            │
│  implement          │ 3 steps:                     │ 1  plan     agent                                        │
│  implement-each     │ 4   - id: lint               │ 2  code     agent                                        │
│ user                │ 5     uses: chek             │ 3  commit   commit                                       │
│  implement-strict   │   ⚠ step type không tồn tại. │ 4  lint     check     trượt thì quay lại code            │
│ project:web-shop    │     Gợi ý: check             │                       · tối đa 5 lần                     │
│  fix-ticket         │                              │ 5  test     check     trượt thì quay lại code            │
│                     │                              │                       · tối đa 5 lần                     │
│                     │ [Lưu] [Dry-run]              │ 6  approve  approval                                     │
│                     │ [Xuất YAML]                  │ 7  policy   policy    tự chèn                            │
│                     │                              │ 8  pr       pr                                           │
└─────────────────────┴──────────────────────────────┴──────────────────────────────────────────────────────────┘
```

## 6. Dữ liệu và API
- Query `workflow.list({projectId?, includeShadowed?, base?})`, `workflow.get`, `workflow.schema()` (JSON Schema + configSchema của mọi step type).
- Command `workflow.validate({yaml})` → `{issues: [{path, line, message}]}`, `workflow.save`, `workflow.delete`, `workflow.dryRun({yaml, scenario})`.
- Chạy workflow của project trong session: `session.create` nhận `expectedWorkflow?: {source, hash}`, `workflow.preview` trả `workflow: {source, hash, configSha}` và `trust` (F02 §6; 02 §3.9). Tin cậy: `workflow.trustInfo`, `workflow.trust` (F12 R2d).

## 7. Tiêu chí chấp nhận
**Theo phase** (trace-check strict theo phase, 03 §2): Phase 2: AC 09, 15, 16–19 (sóng 2b; không kịp thì dời Phase 3, plan §11.8). Phase 3: AC 01–08, 10–14.

- AC-05-01: Nhân bản built-in `implement`, thêm bước check `lint`, lưu → workflow mới xuất hiện trong danh sách chọn workflow của hộp thoại Session mới (nhóm "của tôi"), chạy được.
- AC-05-02: `uses: chek` → lỗi tại đúng dòng kèm gợi ý `check`; không lưu được.
- AC-05-03: `goto` trỏ tới bước đứng sau → lỗi validate.
- AC-05-04: Sửa workflow khi có session đang chạy theo nó → session đó tiếp tục theo snapshot cũ.
- AC-05-05: Dry-run kịch bản "test fail 2 lần" → hiển thị code→commit→test✕→code→…→test✓→approve→policy→pr, không tốn token.
- AC-05-06: Validate ở UI và ở engine cho cùng kết quả (dùng chung hàm trong `contracts`).
- AC-05-07: Workflow project không bị app ghi; "Xuất YAML" tạo file người dùng chọn.
- AC-05-08: Workflow user trùng `id` với built-in → cả hai dòng có nhãn "ghi đè", kèm cảnh báo (R1).
- AC-05-09: Xem trước của `implement` ghi chữ "trượt thì quay lại code" ở dòng `test`; bước `policy` tự chèn hiện mờ (R5).
- AC-05-10: `prompt_file` trỏ tới file không tồn tại → lỗi đúng dòng; file có thật → mở được ở tab bên cạnh (R6).
- AC-05-11: Dry-run có bước `decide`, chọn "không chắc" → trình tự đi theo nhánh `on_uncertain` (R7).
- AC-05-12: Xoá workflow user → hỏi xác nhận; session đã chạy theo nó vẫn mở được (R9).
- AC-05-13: Sửa file workflow bằng editor ngoài → app validate lại trong ≤ 2 s; nếu editor đang có thay đổi chưa lưu → hiện hộp hỏi, không ghi đè (R10).
- AC-05-14: Cùng một workflow có bước check `lint`: chọn project A (có `lint` trong `checks.yaml`) → hợp lệ; project B (không có) → lỗi; không chọn project → chỉ cảnh báo, vẫn lưu được (R11).
- AC-05-15: Phase 2: màn Workflows hiện danh sách và xem trước của workflow built-in và workflow project; không có nút Lưu, Nhân bản, Dry-run.
- AC-05-16: `origin/main` có `.aidev/workflows/x.yaml` và prompt đã tin cậy, working tree có bản khác → session chạy đúng bản ở base đã chốt, snapshot ghi `source: project`. Sửa file rồi khởi động lại app → session vẫn theo snapshot (INV-04).
- AC-05-17 (INV-21): Workflow project hoặc một `prompt_file` của nó chưa tin cậy đúng nội dung (project chưa tin cậy, đồng đội vừa đổi, base local, fork) → `trust_required`, không có session, worktree hay lượt agent. Tin cậy xong → tạo được. Session dùng workflow khác không bị chặn.
- AC-05-18: Bản ở base vừa fetch khác bản đã xem trước → `conflict` / `workflow_changed`, không tạo session; hộp thoại hiện bản mới, giữ nội dung đã nhập.
- AC-05-19: File project có `id: chat`, `goto` tiến, `when` của `approval` không theo `params`, hoặc `with` sai → bị bỏ qua kèm lý do; chat vẫn là built-in.
- AC-05-20 (INV-21): Prompt của một bước (viết thẳng hoặc trong `prompt_file`) gọi `/lệnh` của repo mà file lệnh chưa tin cậy đúng nội dung → `trust_required` kèm file lệnh, không tạo gì; màn tin cậy hiện toàn văn bản sẽ chạy. Tên lệnh có template, không có trong repo, hoặc ra nhiều file → không tin cậy được, kèm lý do. Workflow không gọi lệnh → như cũ.

## 8. Câu hỏi mở
- (Đã chốt khi duyệt) Form editor (không YAML): để sau, khi YAML ổn định — ghi ở `ideas.md`.
