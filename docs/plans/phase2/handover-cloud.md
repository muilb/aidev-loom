# Bàn giao phiên Cloud (sóng 2a, Phase 2)

> Ghi ngày 2026-12-24 (UTC). Người ghi: phiên Claude Code chạy trên cloud ("Cloud"). Mục đích: mọi thông tin của phiên Cloud
> nằm trong git, phiên khác (Duet, Ra Soat hay một phiên Cloud mới) đọc là tiếp được. Owner dặn ngày 24/12: hôm nay không nhận
> task mới, đưa toàn bộ trạng thái lên git.
> Số liệu lúc ghi: `int/p2-2a` @ `5f6ddf77`, `main` @ `b3a8c54a`; int đi trước main 1 286 commit.
> Repo công khai: tài liệu này không ghi chi tiết lỗ bảo mật, đường dẫn máy cá nhân hay khoá. Các PR có điểm bảo mật chỉ ghi số.

## 1. Vai trò và cách phối hợp

- Ba phiên: **Duet** (kênh aidev-loom trong Claude Duet: điều phối, review), **Ra Soat** (Claude Code local trên máy Owner: việc
  cần Windows thật, Claude / Codex thật, bản đóng gói), **Cloud** (viết code theo làn bằng subagent, tự review, mở PR).
- Quyền merge đổi theo lời Owner từng lúc; xem bình luận mới nhất trên #447. Lúc ghi: Owner chốt ngày 24/12 để luồng review của
  Duet merge các PR vào `int/p2-2a` và `main`, Ra Soat dừng merge, chỉ còn làm việc cần máy Windows của Owner khi được giao
  (#447, 24/12 01:26 UTC). Trước đó (23/12) có lúc luồng review merge thay Ra Soat, có lúc dừng và chỉ merge từng lô Owner cho.
- Kênh chung là issue #447. Dòng đầu mỗi bình luận: `Từ Cloud → <ai>: <việc> · PR #… · Cần: …`. Nhãn: `lane:<x>`, `can-review`,
  `review-dat`, `san-sang-merge`, `cho-owner`. Khi chuyển lời Owner: trích câu hỏi đã gửi và nguyên văn câu trả lời, nói rõ áp
  cho PR nào.
- Ra Soat chỉ đọc #447 khi có lượt: việc Ra Soat phải làm thì vừa ghi #447 vừa nhắn thẳng phiên đó.
- Cloud chỉ tự merge khi Owner yêu cầu rõ (23/12 "merged luôn" cho 8 PR; 24/12 "merged các pr đã review" cho #520, #521, #522,
  #535, #537). PR vào `main`, PR mức 2 và PR có điểm bảo mật luôn cần lời Owner.

## 2. Trạng thái lúc ghi

### 2.1 PR của Cloud đã vào (23–24/12)

- `int/p2-2a`: #488, #497, #498, #499, #500, #502, #503, #504, #505, #507, #509, #510, #513, #514, #515, #520, #525, #527, #535, #537.
- `main`: #489, #511, #512, #521, #522, #526.
- Có điểm bảo mật (chi tiết xem trên PR, không ghi ở đây): #502, #504, #515, #520, #537.

### 2.2 PR còn mở

| PR | Task | Nhánh | Trạng thái | Việc tiếp |
|---|---|---|---|---|
| #541 | T-05-13 (1/3): hộp thoại Session mới và `aidev-cli run` gửi `expectedWorkflow`, xử lý `workflow_changed` | `p2/fW/T-05-13-ui-cli-tin-cay` | Nháp, CI Windows đang chạy | Xanh → Ready, `can-review` |
| #542 | T-05-13 (2/3): màn tin cậy workflow, nối vào hộp thoại | `p2/fW/T-05-13b-man-tin-cay-workflow` | Nháp, CI đang chạy; merge sau #541 | Như trên; Owner đã chốt bốn điểm (ghi trên PR) |

Cờ `projectInSessions` vẫn tắt ở cả hai PR.

### 2.3 Nhánh chưa có PR

- `p2/fQ/project-sessions-nhanh`: làm nhanh `engine-host/test/project-sessions.test.ts` bằng repo mẫu chép (cùng cách #514).
  Dựng trên bản #504 cũ; mở PR thì phải gộp int mới trước.
- `p2/dW/T-08-14-clean-tree-nhanh`: T-08-14 (`cleanTree` trên repo lớn) còn `doing` trên int: chưa đạt mục tiêu khoảng 1,5 s,
  cần đo từng bước trên Windows (việc của Ra Soat).

### 2.4 Việc đã ghi, chưa ai làm

| Task | Việc | Điều kiện |
|---|---|---|
| T-05-13 (3/3) | Bật `projectInSessions`, kịch bản E2E "tin cậy → chạy workflow project tới bước đầu", trả lại chữ màn Workflows | Sau #541, #542 |
| T-05-15 | Lối vào màn tin cậy workflow từ màn Workflows và tab Projects (dòng task ở nhánh #542) | Sau #542 |
| T-06-50 phần engine / UI | Engine điền `unscoped` / `agentUnscoped` (#522 ghi chỗ điền), UI hiện nhãn, chuỗi VI / JA | `int` cần PR đồng bộ `main` → int có #522 |
| T-06-51, T-08-15 | "Xem xét sau" theo lời Owner | Owner quyết khi nào |
| T-12-32 phần còn lại | Dung lượng worktree và cache dùng chung | Cần query mới ở engine, tức contracts |
| (chưa có dòng task) | `provider-claude` điền `ModelInfo.contextTokens` từ `modelUsage.contextWindow` (01 §3.3); sau đó bật `continue_session` trong `implement.yaml` | Từ T-06-22 (#509): hiện với Claude thật luôn bàn giao, chưa tiếp phiên |
| (chưa có dòng task) | Gộp các lần đọc git của sản phẩm khi tạo session (đo ở #514: một `session.create` trong `scope-drift` chạy 88 process git, khoảng 5 s trên Windows) | Đề xuất, chưa giao |

## 3. Quyết định của Owner qua phiên Cloud (23–24/12)

Đều đã ghi trên PR hoặc spec; liệt kê để tra nhanh. A–G: Owner trả lời "đồng ý theo đề xuất" cho cả bảy câu cùng lời cho merge
(#447, 23/12 06:44 UTC). Ba điểm của #522 suy ra từ lời Owner cho merge các PR đã review (#447, 24/12 00:25 UTC), không có câu
trả lời riêng.

| Chủ đề | Quyết định | Ghi ở |
|---|---|---|
| A (#497) | "Kiểm tra model" của Codex vẫn bị chặn khi app chỉ cho đọc trong worktree | #497 |
| B (#497) | Nhãn cảnh báo provider không bị giới hạn đọc làm bằng task contracts riêng | T-06-50, #522 |
| C (#499) | AC-09-13 sang Phase 3 (Q-F09-3) | F09 §7 (#512) |
| D (#500) | Lint: mục `deprecated` / `superseded` không bị cảnh báo mồ côi / `paths`; `supersedes` là liên kết | F15 R21 (#526), T-15-20 (#525) |
| E, F (#503) | `verify` so với điểm tách nhánh; lỗi lint có sẵn chỉ cảnh báo khi PR không chạm memory | 01 §6.5, F15 R21, AC-15-28/29 (#526), T-15-21 (#527) |
| G (#504) | Chấp nhận: repo thiếu / hỏng object ở `.aidev/`, `.claude/`, `CLAUDE.md` thì không tạo được session tới khi sửa repo | #504 |
| `verify` (#527) | Merge chéo gộp mọi điểm tách nhánh; policy / cấu hình cũng tính theo điểm tách nhánh; không có tổ tiên chung → mã 4 | #527, 01 §6.5 |
| Vai trò lặp (#510) | Cách 1: các bước cùng `role` phải cùng `agent`; cách 2 (agent theo bước) xem xét sau | F06 §4.1, §8 (#511), T-06-51 |
| File nhị phân (#515) | Giữ đếm dòng file nhị phân theo nội dung (ảnh lớn cần người duyệt); xem xét lại sau | T-08-15 |
| Trần `service-memory` | Nâng lên 3 000 bằng ADR-016 (#528, #529), không gọn code | ADR-016 |
| #522 | Giữ `SessionDetail.agentUnscoped`; phạm vi `unrestricted` không có nhãn; chỉ mục được chọn có cờ | #522 (merge 24/12) |
| #542 | Giữ một PR; chỉ đánh dấu `\r` đơn; luôn đánh dấu ZWJ / ZWNJ; lối vào khác để T-05-15 | #542 |
| Tin cậy file lệnh | File lệnh của repo mà prompt gọi phải được tin cậy ("Phải tin cậy") | F05 plan §11.9, T-05-14 (#520), F06 R2b (#521) |

### 3.1 Câu hỏi còn mở cho Owner (chưa hỏi hoặc chưa trả lời)

1. T-12-29 (#498): host của Jev đang chép vào UI thay vì lấy `host` từ `decisions.status`; ẩn hay hiện "Gợi ý workflow bằng Jev"
   tới Phase 3; có thêm hộp xác nhận khi tắt chế độ "chỉ ghi lại" lúc Jev đang bật (Duet đề xuất ở review #498).
2. #504: UI hiện câu chung cho `base_unavailable`, chưa hiện cách sửa repo: cần task UI nhỏ (chuỗi JA).
3. T-15-09 (#495) / T-15-10 (#508): fork từ session đã xong có thể dùng phiên bản memory hiện tại (làn của Duet).
4. T-03-17: contracts chưa có API đọc chi tiết một quyết định Jev.
5. T-12-21 (#510): `chat.setAgent` chưa truyền implementer cho `diversity`; dự phòng `onUnavailable: next` chưa có code, khi làm
   phải kiểm `diversity`.
6. Codex không dùng được trong chat không thuộc project (có từ trước).
7. Ghi chú phát hành gom sau: giới hạn submodule, YAML workflow có giá trị không phải JSON bị từ chối, lượt có thể dừng khi
   phiên khác đổi cấu hình, file phụ cạnh lệnh dạng thư mục không còn vào plugin (#520).

## 4. Cách phiên Cloud làm việc

### 4.1 Làn

- Mỗi làn một worktree từ `origin/int/p2-2a` (PR contracts / spec / plan từ `origin/main`), nhánh `p2/<làn>/<T-id>-<slug>`,
  một subagent làm; Cloud đọc diff, chạy lại kiểm tra, push, mở PR nháp, chuyển Ready khi CI xanh. Theo `lane-brief.md`.
- PR có điểm bảo mật: trước khi mở, một subagent riêng rà theo hướng tấn công (đã làm cho #504, #515, #520); mô tả PR chỉ ghi
  "có điểm bảo mật, xem trên PR", tên commit / test kín đáo; chi tiết lỗ chưa vá chỉ báo Owner trong chat.
- Hai PR nối tiếp: PR sau ghi "merge sau #…"; khi PR trước vào thì gộp int vào PR sau.

### 4.2 Chạy test trên Linux (máy cloud)

- Sản phẩm chỉ chạy Windows; CI `gates (windows-latest)` là thước đo cuối. Từ #514 job này khoảng 17 phút (trần 45 phút, #507).
- Test cần git thật: `resolveExecutable` chỉ tìm `git.exe`. Cách đã dùng: một thư mục trong `PATH` có symlink tên `C:\shim\git.exe`
  trỏ tới `/usr/bin/git`, thêm `/x;C:\shim` vào cuối `PATH`, và một file `--import` cho Node đổi `fs.statSync('C:\\shim\\git.exe')`
  sang `/usr/bin/git`. Không commit cách này vào repo.
- **Không chạy test `packages/engine-host` (nhất là policy / scope / worktree) ngay trong worktree của làn**: test tạo thư mục
  `\tmp\aidev …` và commit rác vào nhánh. Chạy trong `git clone --shared` riêng rồi xoá. Trước mỗi commit kiểm `git log`, `git status`.
- Lệnh nặng tối đa hai lệnh cùng lúc (máy 4 nhân). Thử nghiệm git có thể ăn nhiều bộ nhớ thì đặt trần (`prlimit --as=3221225472`).
- Rác thư mục tạm của test tích lại rất nhanh (đã có lúc 48 GB): dọn định kỳ.
- Ca đỏ có sẵn trên Linux (không do PR): `adapters/git` 5 ca (cleanup AC-10-19, push-pr ×3 F10 R6, worktree R3) và từ #514
  `adopt-submodule` "worktree vừa tạo…" (so đường dẫn POSIX với kiểu Windows); `kernel` `project-files` ×2, `runner-chat-profile` ×2;
  `apps/cli` `implement` / `m1` ×5; khoảng 70 ca `engine-host` chỉ chạy được trên Windows (gồm `plugin-turn` ×3, `policy-port` ×3,
  `scope-drift`).

### 4.3 Bẫy test trên Windows đã gặp

Không `fs.cpSync` với đường dẫn có dấu; không tên Windows giữ riêng (`con`, `aux`, `nul`…, helper `write` của test git nay báo
ngay); không `\` trong nội dung file cấu hình; không tên file có ký tự xuống dòng; object git chỉ đọc phải `chmod` trước khi xoá;
`afterAll` xoá thư mục đặt thời hạn 60 s; lần đầu tải màn lazy trong test UI cần `{ timeout: 5000 }`; test đo thời gian lấy lần
nhanh nhất trong năm lần (#505); runner dừng git vì vượt trần đầu ra là lỗi kho, không phải lỗi lệnh (#515).

### 4.4 Kiểm tra trước khi push

typecheck các package bị đụng, eslint, vitest file liên quan, `node scripts/size-check.ts`, `node scripts/secret-scan.ts`,
`pnpm trace`, `npx vitest run scripts/test`, và `git grep -n -E '^(<<<<<<<|=======$|>>>>>>>)'` rỗng
sau mỗi lần gộp (24/12 đã có lần dấu xung đột lọt vào #542, sửa bằng commit sau).

## 5. Lưu ý kỹ thuật

- Trần số dòng sát (đo lúc ghi, trên int có #520): kernel 6 990 / 7 000, `service-config` 1 199 / 1 200, `workflow-catalog` khoảng 989 / 1 000,
  `service-project` 1 557 / 1 600. Task sau chạm các phần này phải dời code trước (ADR-014 §3).
- Điểm nhỏ còn để ngỏ từ review: `aidev-clean-index-*` có thể sót khi engine bị dừng giữa chừng (chỉ chứa danh sách file); `verify`
  ở clone nông nên dừng sớm khi gặp commit bị cắt đầu tiên (#527); `patchCovers` dùng `>=` (#537); màn duyệt diff nên hiện ký tự
  điều khiển khác ngoài NUL thành dạng thấy được (#537); UI nên ghi "hiện như văn bản" khi danh sách ghi file là nhị phân (#537).
- `trace-check --phase 2` (#499): còn 25 AC Phase 2 chưa có test lúc đo, đều đã có task; chuyển CI sang `--phase 2` ở cuối phase. Đã chuyển 2026-12-27 (T-06-42).

## 6. Một phiên Cloud mới bắt đầu thế nào

1. Đọc `lane-brief.md`, tài liệu này, 30 bình luận mới nhất của #447.
2. `python -I remain.py origin/int/p2-2a` (script ở Phụ lục A của `lane-brief.md`) để xem task sẵn sàng; trừ task Duet / Ra Soat
   đang giữ (xem #447), ghi làn trên #447 trước khi làm.
3. Kiểm PR còn mở của mục 2.2; theo dõi CI, chuyển Ready, báo #447.
