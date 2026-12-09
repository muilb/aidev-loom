# F11 — Điều phối: step `fanout` và session con
Trạng thái: approved (Owner duyệt 2026-12-09)   Phase: 4   Liên quan: 02 §2.4, §3.5, §14.1, §14.2, INV-05, INV-09, F01, F02, F10, F12

## 1. Mục tiêu
Một session chạy cùng một workflow cho nhiều đối tượng, mỗi đối tượng một session con; cha theo dõi và tổng hợp, hiển thị dạng cây như ảnh tham khảo. Ví dụ: chọn workflow `implement-each`, yêu cầu "Viết unit test", tham số *Đối tượng* = `auth, billing, report`.

## 2. Phạm vi
- Trong: step `fanout`, giới hạn song song, chính sách lỗi, budget cây, base chung, tổng hợp, huỷ dây chuyền, resume, hiển thị cây.
- Ngoài: phụ thuộc giữa các con (DAG), con thuộc project khác cha, agent điều phối tự đề xuất công việc (coordinator của PoC), gộp các con về một branch / PR.

## 3. User story
- Là người dùng, tôi tạo một session cho 10 màn hình (dán danh sách vào tham số *Đối tượng*), app chạy 2 cái một lúc, tôi duyệt từng cái khi xong, cuối cùng có bản tổng hợp.

## 4. Hành vi
```yaml
id: implement-each                     # workflow built-in — workflow mẫu của phase 4
title: Một yêu cầu, nhiều đối tượng
input:
  request: required                    # chỉ dẫn chung, ví dụ "Viết unit test"
params:
  items: { type: list, required: true, label: Đối tượng }
steps:
  - id: run-all
    uses: fanout
    with:
      over: "{{params.items}}"
      workflow: implement              # workflow cho mỗi con
      request: "{{session.request}} — đối tượng: {{item}}"   # yêu cầu của mỗi session con
      params: {}                       # tham số cho workflow con (nếu có)
      title: "{{item}}"
      max_parallel: 2                  # ≤ maxParallel của app
      fail_policy: continue            # continue | stop_all
    on_fail: continue
  - id: summary
    uses: agent
    with:
      role: assistant
      profile: read-only
      prompt_file: prompts/tong-hop.md # dùng {{steps.run-all.output.children}}
```

### 4.1 Tạo con
- R1. `fanout` validate trước: workflow con tồn tại, params con hợp lệ cho **mọi** phần tử; một phần tử sai → không tạo con nào, step `failed: config_error` kèm phần tử sai.
- R1b. Độ sâu tối đa 1: workflow con không được chứa bước `fanout` (lỗi validate khi lưu workflow cha và khi tạo session); kernel cũng từ chối `spawnChildren` từ session đã có cha (02 §14.1).
- R1c. **Phần tử**:
  - dòng rỗng (sau khi bỏ khoảng trắng hai đầu) bị bỏ;
  - phần tử trùng nhau (so sau khi bỏ khoảng trắng, không phân biệt hoa thường) → lỗi validate, vì tiêu đề và branch sẽ dễ nhầm;
  - mỗi phần tử ≤ 200 ký tự, tối đa 50 phần tử.
  - Kiểm ngay khi tạo session (F02, `validateSessionInput`) nếu `over` lấy thẳng từ `params`; còn lại kiểm lúc chạy bước (R1).
- R2. Tạo N session con (`parentId` = cha, cùng project) ở `queued` trong một transaction; tối đa 50 con mỗi fanout.
- R2b. **Base chung**: khi bước `fanout` bắt đầu, engine fetch branch base **một lần** (F10 R1c) và ghi `baseSha` vào mọi con; con dùng đúng `baseSha` này khi tạo worktree (F10 R1), không tự fetch lại. Commit cấu hình (02 §3.9) của mọi con cũng là `baseSha` đó. Base trôi trong lúc các con chạy → do kiểm xung đột base trước khi tạo PR xử lý (F10 R5b). Fetch lỗi → như F10 R1c (dùng `origin/<baseBranch>` đã có, cảnh báo "base có thể cũ").

### 4.2 Chạy
- R3. Cha chuyển `waiting(children)`, **không giữ slot** (INV-05). Con đi qua scheduler như session thường; `max_parallel` (≤ `maxParallel` của app) giới hạn số con `running` cùng lúc của fanout này.
  - Scheduler chia lượt theo cây session (02 §14.1): cả cây của fanout chỉ được một lượt trong mỗi vòng xoay, nên session gốc khác tạo sau vẫn được chạy xen, không phải chờ hết các con.
  - Mỗi con có worktree, branch và PR riêng (F10); các con sửa trùng file sẽ được cảnh báo xung đột base khi con trước đã merge (F10 R5b).
- R4. Con kết thúc → cập nhật tiến độ cha. Tất cả con ở trạng thái cuối (`succeeded`, `failed`, `cancelled`) → cha về `queued` để chạy bước tiếp.
- R5. `fail_policy: stop_all` → một con failed thì huỷ các con chưa kết thúc. `continue` → chạy hết.
- R6. Kết quả `output.children = [{item, title, sessionId, state, reason?, branch?, prUrl?, usage, summary}]`:
  - `usage` = token (theo 02 §14.2) và số lượt agent của con;
  - `summary` = câu trả lời cuối (`finalText`) của bước agent cuối cùng đã chạy trong con, cắt ≤ 2 000 ký tự; không có → chuỗi rỗng.
  - Step `passed` nếu mọi con `succeeded`, ngược lại `failed` (với `on_fail: continue` thì bước sau vẫn chạy).
  - Bước sau dùng qua template; giá trị không phải chuỗi render thành JSON (02 §3.5). Nội dung `summary` do agent viết → nằm trong khung dữ liệu khi đưa vào prompt (như F07 R1b).
- R7. **Budget cây** (02 §14.2):
  - Trần budget của app áp cho **từng session**, kể cả từng con (con `implement` 2 000 000 token là hợp lệ).
  - Budget của cha `fanout` là **budget cây**: token và lượt agent tính bằng tổng của cha + mọi con. Mặc định = budget của cha + số con × budget của workflow con; không vượt **trần cây** của app (mặc định 20 000 000 token, F12 R9). Vượt trần cây → lỗi validate khi tạo session (số phần tử biết trước) hoặc `config_error` ở bước `fanout`.
  - Phút **không** cộng dồn: mỗi con có giới hạn phút riêng; phút của cha chỉ tính các bước của chính cha.
  - Xem trước ở F02 hiện budget cây (ví dụ "3 con × 2 000 000 = 6 000 000 token").
  - Chạm budget cây → huỷ con đang chạy, cha `failed: budget_exceeded` (INV-09). Vượt tối đa một lần gọi model của mỗi con đang chạy (kernel ép sau từng event `usage`).
- R8. Huỷ cha → hỏi xác nhận, huỷ mọi con chưa kết thúc. Huỷ một con không ảnh hưởng con khác.
- R9. Con có approval → hiện ở "Cần bạn" như session thường; cha hiện chấm phụ (F01 R6).

### 4.3 Resume
- R10. **Resume cha** khi bước `fanout` failed:
  - mặc định **resume các con `failed` / `cancelled`** từ bước lỗi (F03 resume), giữ worktree, branch và commit đã có; con `succeeded` giữ nguyên;
  - lựa chọn "Chạy lại từ đầu" cho từng con → tạo con mới cho phần tử đó (con cũ giữ nguyên để tham khảo, không còn tính vào fanout); con mới dùng lại `baseSha` của fanout, trừ khi người chọn "base mới nhất".
  - Cha về `waiting(children)` cho tới khi các con được resume / tạo lại về trạng thái cuối.
- R10b. **Resume riêng một con**: được khi cha còn `waiting(children)` (cha chờ tiếp, con đó không còn ở trạng thái cuối). Cha đã qua bước `fanout` → resume từng con bị chặn (`conflict`, gợi ý resume cha).

## 5. Giao diện
- Sidebar: cây cha–con (F01).
- F03 của cha: thẻ "Đang chờ 3 session con": bảng item · trạng thái · bước hiện tại · token · link; thanh tiến độ `2/3 xong`; dòng "Budget cây: 2 100 000 / 6 000 000 token".
- Hộp thoại resume cha: danh sách con failed / cancelled, mỗi con chọn "Tiếp tục từ bước lỗi" (mặc định) hoặc "Chạy lại từ đầu".

## 6. Dữ liệu và API
- `sessions.parent_id`, index `sessions(parent_id)`; `SessionGateway.spawnChildren / waitChildren` trong `StepContext`.
- `step_runs.output_json` của `fanout` = `{baseSha, children: [...]}` (R6); `children[].sessionId` trỏ tới con hiện hành của phần tử (con mới khi "chạy lại từ đầu").
- Command `session.resume({id, children?: [{sessionId, mode: 'continue' | 'restart', freshBase?}]})` cho cha.

## 7. Tiêu chí chấp nhận
- AC-11-01: Session `implement-each`, yêu cầu "Viết unit test", đối tượng `auth, billing, report` → 3 con với tiêu đề `auth`, `billing`, `report`, hiện dưới cha trong sidebar.
- AC-11-02: `max_parallel: 2`, maxParallel app 4 → không lúc nào quá 2 con của fanout này `running`.
- AC-11-03: Cha `waiting(children)` không tính vào slot (cùng lúc 2 con chạy với maxParallel 2).
- AC-11-04: Một phần tử không khớp pattern của workflow con → không con nào được tạo.
- AC-11-05: `stop_all`, con thứ 2 failed → con chưa xong bị huỷ, cha `failed`.
- AC-11-06: Huỷ cha → mọi con chưa kết thúc `cancelled` trong ≤ 10 s.
- AC-11-07: Tổng usage của cây vượt budget cây → huỷ con đang chạy, cha `failed: budget_exceeded`; phần vượt ≤ một lần gọi model của mỗi con đang chạy.
- AC-11-08: Resume cha sau khi 1/3 con failed → con đó tiếp tục từ bước lỗi, cùng worktree và branch (commit cũ còn), không có session mới; chọn "Chạy lại từ đầu" → đúng 1 con mới cho phần tử đó, con cũ giữ nguyên.
- AC-11-09: Bước `summary` nhận danh sách kết quả con qua template: prompt chứa JSON có `item`, `state`, `prUrl`, `summary` của cả 3 con.
- AC-11-10: maxParallel 2, fanout 10 con `max_parallel: 2` đang chạy; tạo một session `implement` khác → session đó được chạy ngay khi có slot trống đầu tiên, không chờ hết 10 con.
- AC-11-11: Workflow con có bước `fanout` → lưu workflow cha bị lỗi validate; gọi `spawnChildren` trực tiếp từ một session con (test kernel) → bị từ chối.
- AC-11-12: 3 con của `implement-each` → 3 branch `aidev/<user>/<seq>-auth`, `-billing`, `-report` và 3 PR riêng.
- AC-11-13: Trần app 2 000 000 token, trần cây 20 000 000 → `implement-each` 3 phần tử tạo được, Xem trước hiện budget cây 6 000 000; 11 phần tử → lỗi validate "vượt trần cây". Một con dùng hết 2 000 000 → chỉ con đó `failed: budget_exceeded`, các con khác chạy tiếp.
- AC-11-14: Remote có commit mới giữa lúc con 1 và con 3 bắt đầu → cả 3 con cùng `baseSha` (của lần fetch khi bắt đầu `fanout`), chỉ có một lần fetch.
- AC-11-15: Đối tượng `auth, Auth , billing` → lỗi validate phần tử trùng; `auth,,billing` → 2 con; một phần tử 201 ký tự → lỗi validate.
- AC-11-16: Cha đã qua bước `fanout` (đang chạy `summary`) → `session.resume` một con failed trả `conflict`; khi cha còn `waiting(children)` → resume con được, cha vẫn chờ tới khi con về trạng thái cuối.

## 8. Câu hỏi mở
- (Đã chốt khi duyệt) Con luôn cùng project với cha ở v1.
- (Đã chốt khi duyệt) Mỗi con một PR. Gộp các con về branch của cha (bước `git.merge` + check lại trên cây đã gộp) để sau v1, cần ADR.
