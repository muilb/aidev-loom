# F11 — Điều phối: step `fanout` và session con
Trạng thái: draft   Phase: 4   Liên quan: 02 §2.4, 02 §14.1, INV-05, INV-09, F01, F10

## 1. Mục tiêu
Một session chạy cùng một workflow cho nhiều đối tượng, mỗi đối tượng một session con; cha theo dõi và tổng hợp, hiển thị dạng cây như ảnh tham khảo. Ví dụ: chọn workflow `implement-each`, yêu cầu "Viết unit test", tham số *Đối tượng* = `auth, billing, report`.

## 2. Phạm vi
- Trong: step `fanout`, giới hạn song song, chính sách lỗi, tổng hợp, huỷ dây chuyền, hiển thị cây.
- Ngoài: phụ thuộc giữa các con (DAG), con thuộc project khác cha, agent điều phối tự đề xuất công việc (coordinator của PoC).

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
- R1. `fanout` validate trước: workflow con tồn tại, params con hợp lệ cho **mọi** phần tử; một phần tử sai → không tạo con nào, step `failed: config_error` kèm phần tử sai.
- R1b. Độ sâu tối đa 1: workflow con không được chứa bước `fanout` (lỗi validate khi lưu workflow cha và khi tạo session); kernel cũng từ chối `spawnChildren` từ session đã có cha (02 §14.1).
- R2. Tạo N session con (`parentId` = cha, cùng project) ở `queued` trong một transaction; tối đa 50 con mỗi fanout.
- R3. Cha chuyển `waiting(children)`, **không giữ slot** (INV-05). Con đi qua scheduler như session thường; `max_parallel` (≤ `maxParallel` của app) giới hạn số con `running` cùng lúc của fanout này.
  - Scheduler chia lượt theo cây session (02 §14.1): cả cây của fanout chỉ được một lượt trong mỗi vòng xoay, nên session gốc khác tạo sau vẫn được chạy xen, không phải chờ hết các con.
  - Mỗi con có worktree, branch và PR riêng (F10); các con sửa trùng file sẽ được cảnh báo xung đột base khi con trước đã merge (F10 R5b).
- R4. Con kết thúc → cập nhật tiến độ cha. Tất cả con ở trạng thái cuối → cha về `queued` để chạy bước tiếp.
- R5. `fail_policy: stop_all` → một con failed thì huỷ các con chưa kết thúc. `continue` → chạy hết.
- R6. Kết quả `output.children = [{item, sessionId, state, reason, prUrl?}]`; step `passed` nếu mọi con `succeeded`, ngược lại `failed` (với `on_fail: continue` thì bước sau vẫn chạy).
- R7. Ngân sách: tổng usage của con cộng vào cha; cha chạm trần → huỷ con đang chạy, cha `failed: budget_exceeded` (INV-09).
- R8. Huỷ cha → hỏi xác nhận, huỷ mọi con chưa kết thúc. Huỷ một con không ảnh hưởng con khác.
- R9. Con có approval → hiện ở "Cần bạn" như session thường; cha hiện chấm phụ (F01 R6).
- R10. Resume cha khi failed: chỉ tạo lại con cho phần tử chưa `succeeded` (con cũ giữ nguyên để tham khảo).

## 5. Giao diện
- Sidebar: cây cha–con (F01).
- F03 của cha: thẻ "Đang chờ 3 session con": bảng item · trạng thái · bước hiện tại · token · link; thanh tiến độ `2/3 xong`.

## 6. Dữ liệu và API
- `sessions.parent_id`, index `sessions(parent_id)`; `SessionGateway.spawnChildren / waitChildren` trong `StepContext`.

## 7. Tiêu chí chấp nhận
- AC-11-01: Session `implement-each`, yêu cầu "Viết unit test", đối tượng `auth, billing, report` → 3 con với tiêu đề `auth`, `billing`, `report`, hiện dưới cha trong sidebar.
- AC-11-02: `max_parallel: 2`, maxParallel app 4 → không lúc nào quá 2 con của fanout này `running`.
- AC-11-03: Cha `waiting(children)` không tính vào slot (cùng lúc 2 con chạy với maxParallel 2).
- AC-11-04: Một phần tử không khớp pattern của workflow con → không con nào được tạo.
- AC-11-05: `stop_all`, con thứ 2 failed → con chưa xong bị huỷ, cha `failed`.
- AC-11-06: Huỷ cha → mọi con chưa kết thúc `cancelled` trong ≤ 10 s.
- AC-11-07: Tổng usage con vượt budget cha → huỷ con đang chạy, cha `failed: budget_exceeded`.
- AC-11-08: Resume cha sau khi 1/3 con failed → chỉ tạo lại 1 con.
- AC-11-09: Bước `summary` nhận danh sách kết quả con qua template.
- AC-11-10: maxParallel 2, fanout 10 con `max_parallel: 2` đang chạy; tạo một session `implement` khác → session đó được chạy ngay khi có slot trống đầu tiên, không chờ hết 10 con.
- AC-11-11: Workflow con có bước `fanout` → lưu workflow cha bị lỗi validate; gọi `spawnChildren` trực tiếp từ một session con (test kernel) → bị từ chối.
- AC-11-12: 3 con của `implement-each` → 3 branch `aidev/<user>/<seq>-auth`, `-billing`, `-report` và 3 PR riêng.

## 8. Câu hỏi mở
- Con có được ở project khác (ví dụ điều phối nhiều repo)? Đề xuất: không ở v1.
- Một PR cho mỗi con (hiện tại) hay gộp các con vào một branch của cha rồi tạo một PR? Đề xuất: v1 giữ mỗi con một PR — các con độc lập, duyệt và merge riêng được, không cần bước gộp có thể xung đột. Gộp về branch cha (bước `git.merge` + check lại trên cây đã gộp) để sau v1, cần ADR.
