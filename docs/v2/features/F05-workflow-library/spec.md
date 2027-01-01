# F05 — Thư viện và editor workflow
Trạng thái: approved (Owner duyệt 2026-12-09; phần xem chỉ đọc dời trọn sang Phase 2 — Phase 1 màn Workflows chỉ là placeholder — theo quyết định của Owner khi duyệt kế hoạch Phase 2, 2026-12-15; §7 thêm dòng Theo phase theo kế hoạch Phase 2 (G3), chờ Owner duyệt trong PR #147; §6, §7 thêm AC-05-16 đến AC-05-19 (session chạy workflow của project, plan §11), Owner chốt hướng 2026-12-22, duyệt khi merge PR của T-05-09; AC-05-20 (file lệnh của repo mà prompt gọi, plan §11.9), Owner chốt 2026-12-23; R5, §5, AC-05-09 khung xem trước là bảng bước, Owner chốt 2026-12-28 (issue #447, #690), chờ Owner duyệt câu chữ khi merge PR; R2, R2b, R4, R7, R8, §6, AC-05-06, AC-05-07, AC-05-15 theo plan Phase 3 §12, Owner duyệt plan 2026-12-30 (báo qua #748), câu chữ duyệt khi merge PR T-05-17; §6 thêm `source`, `params`, `labels` (T-05-37) và `workflow.promptFile`, `opened` (T-05-38), chờ Owner duyệt khi merge PR; R12, R13, R14, AC-05-21 đến AC-05-34 soạn workflow bằng AI và nhập kit: Owner chọn 2026-12-31 ba câu ở [bản phân tích §8](../../../plans/phase3/ai-tao-workflow.md#8-owner-đã-chọn) và việc thêm phần kit; năm đề xuất chi tiết của phần kit và câu chữ còn lại **chờ Owner duyệt khi gộp PR [#849](https://github.com/muilb/aidev-loom/pull/849)**; R12 tham số khi chạy thử, AC-05-35, theo [số đo T-05-42](../../../plans/phase3/t-05-42-do-soan-workflow.md), chờ Owner duyệt khi merge PR; R3 nhận đuôi `.yml`, AC-05-36 (T-05-66), chờ Owner duyệt khi merge PR)   Phase: 2 (xem, chỉ đọc), 3 (sửa) — xem đầu §4   Liên quan: 02 §3, §4, F02, F03, F16

## 1. Mục tiêu
Thêm hoặc tuỳ biến workflow **không cần sửa code**: xem, nhân bản, sửa YAML có gợi ý + kiểm tra lỗi tức thì, chạy thử với agent giả.

## 2. Phạm vi
- Trong: danh sách workflow theo nguồn, editor YAML (CodeMirror + JSON Schema), xem trước dạng danh sách bước, nhân bản, lưu (user), xuất file để commit vào project, chạy thử khô (dry-run) với agent giả, quản lý file prompt.
- Ngoài: editor kéo-thả đồ hoạ, ghi trực tiếp vào repo của project, chia sẻ qua mạng.

## 3. User story
- Là trưởng nhóm, tôi nhân bản `implement`, thêm bước `lint`, lưu thành `implement-strict` cho nhóm.
- Là người dùng, tôi muốn biết workflow sai chỗ nào trước khi chạy.

## 4. Hành vi
**Theo phase:**
- Phase 1: màn Workflows (icon của F16) chỉ là placeholder ("có ở phase sau"); chỉ hộp thoại Session mới (F02) dùng `workflow.list`.
- Phase 2: màn Workflows **chỉ đọc** — R1 (danh sách built-in và project, nhãn "ghi đè") và R5 (xem trước), dùng chung query `workflow.list`, `workflow.preview` với F02.
- Phase 3: R2–R4, R6–R14 (nhân bản, editor, file prompt, dry-run, lưu, xoá, theo dõi thư mục, validate theo project, soạn bằng AI, nhập kit).

- R1. Danh sách: nhóm theo nguồn (built-in / user / project:<tên>), mỗi dòng: tiêu đề, id, mô tả, số bước, nhãn "ghi đè" nếu bị nguồn sau che.
- R2. Built-in và project: **chỉ đọc** trong app. Nút "Nhân bản" → tạo bản user để sửa.
- R2b. **Xác nhận bản sửa ngoài app** (nguồn user). Bản lưu từ editor của app thì chạy được ngay; riêng bản do AI viết (R12) và bản đang mở mà chưa được xác nhận (R14) thì lần Lưu đầu hỏi xác nhận. Bản khác với lần app lưu gần nhất, tính cả file workflow lẫn mọi file prompt của nó, thì phải xem và xác nhận một lần ở màn tin cậy workflow (F12 R2d) trước khi tạo session, kể cả khi máy tự lấy thẻ của Bảng việc. Sửa tiếp ngoài app thì hỏi lại. File workflow so theo nội dung đã đọc, nên chỉ đổi chú thích hay khoảng trắng thì không phải xác nhận lại; file prompt so từng byte.
  - App nhớ mã băm của lần lưu hoặc xác nhận gần nhất. Chỉ `workflow.save` và `workflow.trust` ghi được giá trị này; `settings.update` từ chối.
  - Prompt gọi `/lệnh` của repo thì file lệnh vẫn phải được tin cậy (AC-05-20).
- R3. Workflow project nằm trong repo (`.aidev/workflows/`), đọc từ commit cấu hình (02 §3.9). App không ghi vào repo; nút "Xuất YAML" tạo file workflow và các file prompt của nó trong thư mục người dùng chọn, để người dùng tự commit. File đã có thì báo, không ghi đè.
  - Nhận cả file đuôi `.yaml` lẫn `.yml` (chữ thường) nằm trực tiếp trong thư mục đó, cùng một luật đọc, tin cậy (INV-21) và trần 500 workflow. File `.yml` mới được nhận vẫn phải qua màn tin cậy trước khi chạy.
  - **Hai file cùng tên khác đuôi** (`ra-mat.yaml` và `ra-mat.yml`): dùng file `.yaml`, bỏ file `.yml`. Màn Workflows ghi tên cả hai file và nói rõ đang dùng file nào. Luật này theo tên file, kể cả khi `id` bên trong khác nhau. File `.yaml` hỏng thì báo lỗi của nó, không chuyển sang chạy file `.yml`.
  - **Thứ tự đọc:** xếp mọi file `.yaml` trước, rồi tới `.yml`; trong mỗi nhóm xếp theo tên. Trùng `id` thì dùng file đứng trước và báo file bị bỏ; vượt 500 thì bỏ từ cuối. Nhờ vậy file `.yml` mới được nhận không thay hay đẩy mất file `.yaml` đang dùng.
  - Nút "Xuất YAML" cũng báo khi thư mục đã có file cùng tên khác đuôi (`<id>.yml`), và không ghi gì.
- R4. Editor: CodeMirror 6 (ADR-028) + JSON Schema của `aidev/workflow@1` (gợi ý trường, `uses`, `with` theo `configSchema` của step type, `role` gợi ý từ vai trò gốc + vai trò tuỳ chỉnh đã khai báo, kèm `base`). Lỗi validate 02 §3.8 hiện tại dòng, cập nhật khi gõ (debounce 300 ms); engine kiểm (`workflow.validate`), giao diện chỉ hiện kết quả. Không đổi được `id` của workflow đã lưu: muốn tên khác thì Nhân bản.
- R5. Khung xem trước là bảng bước: số thứ tự, tên, loại, ghi chú. Nhánh on_fail ghi bằng chữ ("trượt thì quay lại code · tối đa 5 lần"), không vẽ mũi tên. Bước `when` hiện điều kiện, bước `policy` tự chèn hiện mờ.
- R6. File prompt: workflow tham chiếu `prompt_file: prompts/x.md` (tương đối với thư mục workflow); editor mở được file prompt ở tab bên cạnh.
- R7. Dry-run: chạy workflow bằng runner thật, mọi loại bước thay bằng bước giả theo kịch bản (tất cả pass / bước X fail N lần). Không gọi provider, không worktree, không token, không ghi DB của app. Hiện trình tự bước sẽ đi qua và lý do dừng, kể cả luật dừng khi kẹt (F07 R6).
  - Bước có `when` đọc kết quả của bước khác bước `decide` → ghi rõ "phụ thuộc kết quả thật".
  - Người dùng chọn nhãn cho từng bước `decide`, hoặc "không chắc" để xem nhánh `on_uncertain`.
  - Preview đánh dấu các bước có `when` phụ thuộc nhãn đó.
- R8. Lưu: validate lại phía engine; lỗi → không lưu. Bản trên đĩa khác bản đã mở → không ghi đè, hỏi như R10. Lưu thành công → có hiệu lực cho session **mới**; session đang chạy không đổi (INV-04).
- R9. Xoá workflow user: hỏi xác nhận; session cũ vẫn xem được (snapshot).
- R10. Thư mục user `<AIDEV_HOME>/workflows/` (02 §3) mở được bằng trình quản lý file; sửa file ngoài app → app nhận thay đổi (watch) và validate lại. File đó đang mở trong editor với thay đổi chưa lưu → hỏi "Tải bản trên đĩa / Giữ bản đang sửa / So sánh"; không tự ghi đè bên nào.
- R11. **Validate theo project**: tham chiếu phụ thuộc project (vai trò tuỳ chỉnh, tên check trong `.aidev/checks.yaml`, `restrict.providers`, `requires`) chỉ kiểm được khi biết project. Editor có ô "Kiểm tra theo project: …"; chưa chọn project → các tham chiếu này hiện **cảnh báo** (không phải lỗi, không chặn lưu). Khi tạo session, F02 validate lại theo project thật.
- R12. **Soạn workflow bằng AI, ngay trong chat** (nút ở F04 R12). AI chỉ đọc và chỉ trả ra chữ: một khối gồm YAML, các file prompt và lý do từng bước. Không có đường nào để bản nháp tự được lưu hay tự chạy.
  - App kiểm khối: đúng khuôn, `workflow.validate` theo project của chat, luật riêng bên dưới, rồi chạy thử khô (R7). Có lỗi → hiện lỗi và nút "Nhờ AI sửa lỗi".
  - Chạy thử cần giá trị cho tham số bắt buộc. App tự điền: giá trị mặc định nếu có; không có thì lấy lựa chọn đầu của `enum`, còn các loại khác lấy một giá trị mẫu. Tham số chữ có `pattern` mà không có mặc định thì app không đoán: màn xem nháp hiện ô để người dùng nhập. Chưa nhập → ghi "Chưa chạy thử, cần giá trị cho …"; đó **không phải lỗi của bản nháp**, vẫn mở được trong editor và không gợi ý "Nhờ AI sửa lỗi".
  - `pattern` không phải biểu thức hợp lệ thì **là lỗi**, vì khi đó mọi giá trị đều bị từ chối. `workflow.validate` báo đúng dòng, nên workflow viết tay cũng được báo; với bản nháp thì có "Nhờ AI sửa lỗi".
  - Kết quả chạy thử hiện các giá trị app đã tự điền, để người dùng biết mới thử nhánh nào của các bước có `when`.
  - Luật riêng cho khối do AI trả về: chỉ vai trò đã khai báo; không ghi model cụ thể; không khai `policy`; ngân sách không vượt mặc định của app; **có bước tạo PR thì trước đó phải có bước kiểm tra và bước người duyệt, và cả hai phải chắc chắn đã chạy và đạt khi PR được tạo**. "Chắc chắn" dùng lại đúng cách xét của lưu ý `pr_without_approval`: bước có `when` khác với bước tạo PR, hoặc có `on_fail: continue`, thì không tính, trừ khi chính bước tạo PR đòi bước đó `passed`. Tính là "bước kiểm tra": `check` hoặc `review`, có ít nhất một bước chắc chắn là đủ (project chưa khai check nào vẫn soạn được workflow có PR). Người dùng không cần bước duyệt thì tự xoá lúc sửa trong editor; app vẫn nhắc như với mọi workflow (`pr_without_approval`).
  - **Bản sửa của workflow đang lưu** (cùng `id` với một workflow của tôi): luật riêng chỉ chặn điều AI **thêm mới hoặc làm rộng hơn** bản đang lưu: chọn thêm hay đổi model, đổi policy, nâng ngân sách trên trần, thêm bước tạo PR, bớt bước chắn, bớt điều kiện trước bước tạo PR, hay làm một bước kiểm tra, bước duyệt đang luôn chạy trước đó thành có lúc không chạy (dù `on_fail` là gì), khi không còn bước nào khác chắc chắn chắn thay. Chỗ bản đang lưu đã có sẵn thì chỉ nhắc. Bước kiểm tra, bước duyệt vốn luôn chạy mà bản sửa bỏ đi hoặc làm có lúc không chạy, và bước kiểm tra, bước duyệt bất kỳ bị dời ra sau bước tạo PR hay bị thêm `on_fail: continue`, thì màn so sánh luôn nhắc, nêu tên bước, kể cả khi không bị chặn. So theo `id` của bước và từng trường, một cách chung cho mọi workflow.
  - Màn xem nháp hiện khung "Workflow này được phép": sửa file, tạo PR, dừng chờ duyệt, bước kiểm tra, lệnh "/…" ở đầu prompt, skill, số file prompt. App tính khung này từ YAML và các file prompt, không lấy từ lời AI. Bước duyệt, bước kiểm tra có `when` thì ghi riêng là có thể bị bỏ qua.
  - "Mở trong editor" → bản mới **chưa lưu**, trùng `id` thì đổi tên như Nhân bản. Lưu đi qua R8. Lần lưu đầu của bản do AI viết hỏi xác nhận, kèm khung trên và toàn văn prompt.
  - **Sửa workflow đã lưu bằng lời**: làm ngay sau bản đầu. Kết quả mở ở màn so sánh cũ và mới; người dùng nhận rồi mới vào editor. Chưa nhận thì bản đang lưu không đổi.
    - "Nhờ AI sửa" ở workflow của tôi mở chat mới của project, đính kèm sẵn YAML và mọi file prompt của bản đang lưu. Đang sửa dở thì phải lưu hoặc bỏ trước.
    - Khối AI trả về mang `id` của một workflow đang lưu thì app coi là bản sửa, và có hai lựa chọn: "So với bản đang lưu", rồi nhận (màn so sánh ghi tên workflow, và nói rõ khi file đã đổi từ lúc nhờ AI); hoặc "Mở thành workflow mới". Không có đường nào nhận mà không qua màn so sánh.
    - Bản đang lưu đổi sau khi mở màn so sánh, hoặc editor đang có phần sửa dở của workflow đó → không nhận, app nói rõ vì sao.
- R13. **Đầu vào là quy trình có sẵn**: lệnh, skill, tài liệu trong repo, đọc ở commit cấu hình; hoặc file chữ đính kèm (F18). Khối AI trả về có thêm bảng "bước cũ → bước mới" và kết luận hợp / hợp một phần / không hợp. App kiểm bảng: mỗi bước trong YAML phải có trong bảng hoặc ghi "thêm mới"; còn bước app chưa làm được thì không cho kết luận "hợp"; phần không dòng nào nhắc tới hiện ở mục "Chưa dùng tới". Kết luận "không hợp" → không có bản nháp.
  - **Chọn file** (Owner chốt cách B, 2027-01-01): gõ `@` trong ô chat, lệnh và skill đứng trước file thường, chọn thì chèn đường dẫn; dán đường dẫn cũng nhận, kể cả có `\`, `./` ở đầu, hay đầy đủ từ ổ đĩa. Dưới ô nhập hiện những file mà "Soạn workflow" sẽ dựa vào, và những file chọn bằng `@` mà chưa dùng được vì chưa commit. File đã dùng được mà nay không còn ở commit cấu hình → không gửi, nêu tên file; gửi lại khi câu vẫn nhắc tới file đó thì vẫn không gửi.
- R14. **Nhập kit nhiều workflow.** Kit là một thư mục có nhiều workflow, hoặc nhiều lệnh, skill, tài liệu. Không thêm loại bước engine nào.
  - **Kit đã là YAML đúng định dạng: không cần AI.** Nút "Nhập kit" ở màn Workflows, chọn thư mục. App kiểm **cả bộ trước khi chép**, hiện một bảng, mỗi workflow một dòng: hợp lệ, lỗi kèm số dòng, trùng `id`, và những thứ kit cần mà project đang chọn chưa có (vai trò, check, provider, `/lệnh`, skill). **Thiếu file prompt là lỗi, dòng đó không chép được** (Owner đồng ý 2026-12-31); những thứ project chưa có thì chỉ cảnh báo, vẫn chép được. Chưa chọn project → những thứ phụ thuộc project là cảnh báo (R11).
  - Người dùng chọn dòng nào thì chép dòng đó vào thư mục của người dùng, kèm file prompt. File hỏng không chép được, các file khác vẫn chép được. Bảng cũng báo khi nhập xong thì thư mục vượt 500 workflow (phần dư sẽ không hiện, R1).
  - **Đường dẫn:** đọc kit và chép kit đều theo đúng luật đường dẫn đang áp cho Lưu và Xuất YAML, dùng lại code đó, không viết luật riêng.
  - **Nhiều workflow dùng chung một file prompt:** file ở đích đã có và nội dung giống hệt từng byte → dùng chung, không báo trùng. Khác nội dung → coi như trùng tên: mặc định bỏ qua workflow đó, người dùng tự chọn đổi tên. File prompt dùng chung bị sửa sau này thì mọi workflow dùng nó phải xác nhận lại (R2b).
  - **Nhập không phải là tin cậy.** Mỗi workflow vẫn phải được xem và xác nhận riêng trước khi chạy (R2b, INV-21); không có nút tin cậy cả kit. Mở một bản chưa xác nhận trong editor rồi Lưu cũng không bỏ qua được bước này: lần Lưu đó hiện xác nhận kèm toàn văn prompt, như bản do AI viết ở R12; huỷ thì không ghi gì.
  - **Trùng `id`** trong kit, hoặc trùng với workflow đang có → mặc định **bỏ qua**; người dùng tự chọn đổi tên, app sửa luôn đường dẫn prompt. Trùng workflow có sẵn của app thì cảnh báo riêng: chép nguyên `id` sẽ thay bản có sẵn, nên không cho chép khi chưa đổi tên. Không bao giờ ghi đè file đang có.
  - Kit của cả nhóm thì đặt trong `.aidev/workflows/` của repo: commit, đưa vào branch base, rồi tin cậy từng workflow như R3. App không ghi vào repo.
  - **Kit là lệnh, skill, tài liệu:** AI đọc cả kit, trả **danh sách workflow nên có**: tên, việc nó làm, file nguồn, thứ tự chạy, kết luận hợp hay không. Danh sách chưa phải bản nháp. Người dùng chọn từng mục; app soạn lần lượt, **mỗi lượt một bản nháp**, mỗi bản qua đủ phần kiểm của R12, R13, được xem và Lưu riêng.
  - **Giới hạn, chỉ áp cho kit phải qua AI:** kit trong repo tối đa **60 file**, quá thì app báo số file và cho chọn nhóm file theo thư mục. Kit ngoài repo đi bằng đính kèm nên theo giới hạn của F18 (**5 file và 60 000 ký tự mỗi tin**), quá thì app báo rõ và gợi ý đưa kit vào repo. Cả hai trường hợp không tự cắt.
  - **Workflow nối nhau:** app không tự chạy workflow kế. Mô tả của mỗi workflow ghi chạy sau cái nào và cần kết quả gì; người dùng tự mở session kế.
  - **Dừng giữa chừng:** app nhớ danh sách và trạng thái từng mục (chưa soạn, có nháp, đã lưu, bỏ qua) kèm mã băm nội dung kit. Mở lại chat thì làm tiếp mục chưa xong. Kit đã đổi → báo file nào đổi, hỏi đọc lại hay làm tiếp; mục đã lưu không bị đụng tới.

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
- Query `workflow.list({projectId?, includeShadowed?, base?})`, `workflow.get`.
- Phase 3, query (không ghi gì): `workflow.schema()` → `{schema, steps}` (JSON Schema của workflow và của `with` từng step type); `workflow.source({id, source, projectId?})` → `{yaml, hash, prompts}` (chữ gốc); `workflow.promptFile({path})` → `{text, hash, usedBy}` (chỉ từ UI; file prompt đang có trong thư mục của người dùng mà bản đã lưu chưa dùng, `usedBy` = các workflow đang trỏ tới); `workflow.validate({yaml, prompts?, source?, projectId?})` → `{issues: [{severity, code, path, line, column, end?, message, suggestion?}], steps, params?, labels?}`; `workflow.dryRun({yaml, prompts?, source?, scenario})` → `{runs, end}`. `source` chọn luật kiểm của nguồn đó, vắng = `user` (ví dụ `id: chat` chỉ bản có sẵn được dùng). `params` và `labels` là tham số và nhãn của từng bước `decide` trong bản đang soạn, để chọn khi chạy thử.
- Phase 3, command, chỉ từ UI (INV-10), CLI không có: `workflow.save({yaml, prompts, expectedHash, opened?})` → `{id, hash}`, `workflow.delete({id, expectedHash})`, `workflow.export({id, source, projectId?, targetDir})` → `{files}`. `hash` ở đây băm chữ gốc và các prompt (`save` phải gửi đủ và đúng các file prompt mà workflow dùng, thiếu hay thừa thì báo tên file và không ghi gì), khác `hash` của `workflow.get` (băm workflow đã parse). `opened` = `[{path, hash}]` các file người dùng đã mở bằng `workflow.promptFile`: chỉ những file này được ghi đè, khi trên đĩa còn đúng `hash` đó và không workflow nào khác dùng. File đã có mà không mở thì chỉ nhận nội dung giống hệt. Lưu không xoá file prompt nào.
- Topic `workflows`: thư mục của người dùng vừa đổi, `{ids}` (R10).
- Event `workflow_saved`, `workflow_deleted` (F13 R1). Không có bảng hay migration mới.
- R12–R14 (khuôn bản nháp chờ khai báo ở T-05-43): khuôn khối "workflow nháp" và "danh sách workflow của kit" trong `contracts`, là chữ trong câu trả lời, không phải tool. Query chỉ từ UI: `workflow.kitCheck({dir, projectId?})` → bảng của R14, không ghi gì. Command chỉ từ UI (INV-10): `workflow.kitImport({dir, hash, items: [{path, id}]})` → `{imported, skipped}`; `hash` khác lúc kiểm → `conflict`, không chép gì; không đụng mã băm "đã lưu hoặc xác nhận" của R2b.
- R13, query chỉ từ UI, không ghi gì, đọc ở commit cấu hình: `workflow.repoSources({projectId})` → danh sách lệnh, skill, file `.md` kèm cỡ; `workflow.repoOutline({projectId, paths})` (tối đa 60 file một lần) → tiêu đề của từng file và những thứ file dựa vào: script, file mẫu, agent con, hook, câu hỏi giữa lượt, model chỉ định, MCP, web, lệnh nhúng. Tìm theo mẫu chữ nên có thể sót. File có tên nhạy cảm không có trong danh sách.
- R13, khối AI trả về khi có quy trình cũ: mỗi dòng của bảng có thêm chỗ trong repo (file, tiêu đề) và dấu "người dùng tự làm"; khối có thêm danh sách bước "thêm mới" và kết luận `full` / `partial`. Kết luận không hợp là khối riêng, chỉ có lý do. App kiểm bảng bằng hàm thuần, dựa trên YAML và mục lục, không dựa vào lời AI. Dòng chỉ ghi file mà không ghi tiêu đề thì không tính là đã dùng các tiêu đề của file đó.
- Trạng thái kit qua AI: một bảng trong DB, một dòng mỗi kit, gắn với chat (`sessions.id`). Giữ cùng transcript của chat đó và dọn cùng lúc (F13 R9): chat ghim, đang chạy hoặc còn chạy tiếp được thì không dọn. Workflow đã lưu không mất theo. Kit YAML không cần lưu trạng thái: nhập xong là file trong thư mục của người dùng. Số migration do Duet cấp lúc làm.
- Chạy workflow của project trong session: `session.create` nhận `expectedWorkflow?: {source, hash}`, `workflow.preview` trả `workflow: {source, hash, configSha}` và `trust` (F02 §6; 02 §3.9). Tin cậy: `workflow.trustInfo`, `workflow.trust` (F12 R2d).

## 7. Tiêu chí chấp nhận
**Theo phase** (trace-check strict theo phase, 03 §2): Phase 2: AC 09, 15, 16–19 (sóng 2b; không kịp thì dời Phase 3, plan §11.8). Phase 3: AC 01–08, 10–14, 21–34.

- AC-05-01: Nhân bản built-in `implement`, thêm bước check `lint`, lưu → workflow mới xuất hiện trong danh sách chọn workflow của hộp thoại Session mới (nhóm "của tôi"), chạy được.
- AC-05-02: `uses: chek` → lỗi tại đúng dòng kèm gợi ý `check`; không lưu được.
- AC-05-03: `goto` trỏ tới bước đứng sau → lỗi validate.
- AC-05-04: Sửa workflow khi có session đang chạy theo nó → session đó tiếp tục theo snapshot cũ.
- AC-05-05: Dry-run kịch bản "test fail 2 lần" → hiển thị code→commit→test✕→code→…→test✓→approve→policy→pr, không tốn token.
- AC-05-06: Validate khi gõ, khi lưu và khi nạp cho cùng kết quả: cùng một hàm trong `contracts`, giao diện gọi hàm đó qua engine (`workflow.validate`), không chạy bản riêng.
- AC-05-07: Workflow project không bị app ghi; "Xuất YAML" tạo file trong thư mục người dùng chọn, không ghi đè file đã có.
- AC-05-08: Workflow user trùng `id` với built-in → cả hai dòng có nhãn "ghi đè", kèm cảnh báo (R1).
- AC-05-09: Xem trước của `implement` ghi chữ "trượt thì quay lại code" ở dòng `test`; bước `policy` tự chèn hiện mờ (R5).
- AC-05-10: `prompt_file` trỏ tới file không tồn tại → lỗi đúng dòng; file có thật → mở được ở tab bên cạnh (R6).
- AC-05-11: Dry-run có bước `decide`, chọn "không chắc" → trình tự đi theo nhánh `on_uncertain` (R7).
- AC-05-12: Xoá workflow user → hỏi xác nhận; session đã chạy theo nó vẫn mở được (R9).
- AC-05-13: Sửa file workflow bằng editor ngoài → app validate lại trong ≤ 2 s; nếu editor đang có thay đổi chưa lưu → hiện hộp hỏi, không ghi đè (R10).
- AC-05-14: Cùng một workflow có bước check `lint`: chọn project A (có `lint` trong `checks.yaml`) → hợp lệ; project B (không có) → lỗi; không chọn project → chỉ cảnh báo, vẫn lưu được (R11).
- AC-05-15 (chỉ áp cho bản Phase 2; hết hiệu lực khi màn soạn của Phase 3 vào): màn Workflows hiện danh sách và xem trước của workflow built-in và workflow project; không có nút Lưu, Nhân bản, Dry-run.
- AC-05-16: `origin/main` có `.aidev/workflows/x.yaml` và prompt đã tin cậy, working tree có bản khác → session chạy đúng bản ở base đã chốt, snapshot ghi `source: project`. Sửa file rồi khởi động lại app → session vẫn theo snapshot (INV-04).
- AC-05-17 (INV-21): Workflow project hoặc một `prompt_file` của nó chưa tin cậy đúng nội dung (project chưa tin cậy, đồng đội vừa đổi, base local, fork) → `trust_required`, không có session, worktree hay lượt agent. Tin cậy xong → tạo được. Session dùng workflow khác không bị chặn.
- AC-05-18: Bản ở base vừa fetch khác bản đã xem trước → `conflict` / `workflow_changed`, không tạo session; hộp thoại hiện bản mới, giữ nội dung đã nhập.
- AC-05-19: File project có `id: chat`, `goto` tiến, `when` của `approval` không theo `params`, hoặc `with` sai → bị bỏ qua kèm lý do; chat vẫn là built-in.
- AC-05-20 (INV-21): Prompt của một bước (viết thẳng hoặc trong `prompt_file`) gọi `/lệnh` của repo mà file lệnh chưa tin cậy đúng nội dung → `trust_required` kèm file lệnh, không tạo gì; màn tin cậy hiện toàn văn bản sẽ chạy. Tên lệnh có template, không có trong repo, hoặc ra nhiều file → không tin cậy được, kèm lý do. Workflow không gọi lệnh → như cũ.
- AC-05-21 (R12): Khối AI trả về có `git.pr` mà trước đó không có `approval`, hoặc không có bước kiểm tra → bản nháp báo lỗi, "Mở trong editor" tắt. Thêm đủ hai bước → mở được. Bước duyệt có `when` riêng, hoặc có `on_fail: continue` → vẫn báo lỗi; bước kiểm tra cũng vậy. Bước tạo PR tự đòi bước đó `passed` → mở được. Chỉ có `review`, không có `check` → được tính là bước kiểm tra. Xoá bước duyệt trong editor → vẫn lưu được, có lưu ý `pr_without_approval`.
- AC-05-22 (R12): Khối ghi model, khai `policy`, dùng vai trò chưa khai báo hoặc ngân sách vượt mặc định → lỗi nêu đúng chỗ. Khung "được phép" tính từ YAML, kể cả khi lời AI nói khác. Bản sửa của workflow đang lưu: những chỗ đó đã có sẵn thì chỉ là lưu ý, mở và nhận được; AI đổi model, nâng ngân sách, bớt bước duyệt trước PR, hay làm trước PR không còn bước kiểm tra hoặc bước duyệt nào chắc chắn chạy và đạt thì vẫn là lỗi. Bỏ một bước kiểm tra hay bước duyệt vốn luôn chạy, hoặc thêm `when` cho nó → màn so sánh nêu tên bước đó, kể cả khi vẫn nhận được.
- AC-05-23 (R12): Mở bản nháp trong editor → chưa có file nào trong thư mục workflow. Lần lưu đầu hiện xác nhận kèm toàn văn prompt; huỷ → không ghi gì.
- AC-05-35 (R12): Bản nháp có tham số chữ bắt buộc kèm `pattern`, không có mặc định → màn xem nháp hiện ô nhập, chưa báo lỗi, "Mở trong editor" vẫn bật. Nhập giá trị đúng → chạy thử tới cuối. Tham số bắt buộc loại `enum`, số, bật/tắt hoặc danh sách → chạy thử ngay, không hỏi, kết quả hiện giá trị đã tự điền. `pattern` sai cú pháp → lỗi ở đúng dòng, có "Nhờ AI sửa lỗi", không hiện ô nhập.
- AC-05-24 (R13): Bảng đối chiếu thiếu một bước của YAML, hoặc ghi "hợp" khi còn bước app chưa làm được → app báo sai. Tiêu đề trong mục lục không dòng nào nhắc tới → hiện ở "Chưa dùng tới".
- AC-05-25 (R14): Kit ba workflow YAML, một cái dùng vai trò chưa khai báo và một cái sai `goto` → bảng nêu đúng hai lỗi trước khi chép. Nhập cái hợp lệ → chỉ có file của nó và prompt của nó; không lượt agent nào chạy.
- AC-05-26 (R14, INV-21): Vừa nhập xong → mỗi workflow đều `trust_required`. Xác nhận một cái → chỉ cái đó tạo được session. Mở cái chưa xác nhận trong editor rồi Lưu → hiện xác nhận kèm toàn văn prompt; huỷ → không ghi gì, vẫn `trust_required`.
- AC-05-27 (R14): Kit có hai file cùng `id`, và một file `id: implement` → cả hai trường hợp mặc định bỏ qua. Đổi tên → chép được, đường dẫn prompt đúng; `implement` có sẵn không đổi. Không file nào đang có bị ghi đè. Hai workflow dùng chung một prompt giống hệt → nhập được cả hai, chỉ có một file prompt. File prompt ở đích đã có mà khác nội dung → mặc định bỏ qua workflow đó; đổi tên → chép được, file cũ không đổi.
- AC-05-28 (R14): Thư mục kit đổi giữa lúc kiểm và lúc chép → `conflict`, không chép gì.
- AC-05-29 (R14, INV-21): Kit đặt trong `.aidev/workflows/` của project: chưa commit → không thấy; ở branch base và đã Fetch → thấy đủ; tin cậy từng cái rồi mới tạo được session.
- AC-05-30 (R14): Kit lệnh và skill → AI trả danh sách ba mục; chọn mục 2 → đúng một bản nháp, chưa có gì được lưu. Danh sách có `id` trùng hoặc file nguồn không có thật → app báo sai.
- AC-05-31 (R14): Kit trong repo 61 file → chưa gửi gì cho AI, hiện số file và ô chọn nhóm; chọn còn 60 trở xuống → gửi được.
- AC-05-32 (R14): Kit năm mục, đã lưu hai, tắt app rồi mở lại → hai mục "đã lưu", còn lại làm tiếp được. Sửa một file của kit → báo file đó đã đổi; hai workflow đã lưu giữ nguyên.
- AC-05-33 (R14, F18): Kit ngoài repo có 6 file, hoặc hơn 60 000 ký tự → chưa gửi gì cho AI, app nói rõ vượt giới hạn nào và gợi ý đưa kit vào repo; vừa giới hạn → gửi được.
- AC-05-34 (R12): Sửa workflow đã lưu bằng lời → hiện màn so sánh; đóng màn đó hay tắt app khi chưa nhận → file workflow và file prompt đang lưu không đổi. Nhận → mở trong editor, vẫn chưa ghi gì cho tới khi Lưu.
- AC-05-36 (R3): Repo có `a.yml` hợp lệ → có trong danh sách như file `.yaml`, chưa tin cậy thì chưa chạy được. Có cả `b.yaml` và `b.yml` → chỉ nạp `b.yaml`, màn Workflows nêu tên hai file và ghi đang dùng `b.yaml`; sửa `b.yaml` thành YAML hỏng → báo lỗi của `b.yaml`, workflow trong `b.yml` không được nạp thay. Có `c.yml` và `d.yaml` cùng `id` → dùng `d.yaml`, báo `c.yml`. Xuất workflow `a` ra thư mục đã có `a.yml` → báo, không ghi file nào.

## 8. Câu hỏi mở
- (Đã chốt khi duyệt) Form editor (không YAML): để sau, khi YAML ổn định — ghi ở `ideas.md`.
