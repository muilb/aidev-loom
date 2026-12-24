# Bàn giao điều phối sóng 2a: phiên local "Ra Soat" → kênh aidev-loom (Claude Duet)

> Ghi ngày 2026-12-22 (giờ VN). Người ghi: agent local điều phối (phiên Claude Code "Ra Soat" trên máy Owner).
> Mục đích: kênh Duet đọc bằng git rồi tạo task tiếp quản. **Chưa dừng làn nào.** Owner chốt 22/12: phần nào xong thì chuyển giao phần đó (§7).
> Số liệu đọc lúc ghi: `int/p2-2a` @ `742f6586` (sau #434), `main` @ `8ad33105` (sau #431); int đi trước main 850 commit.

## 1. Các làn

Mỗi làn là một subagent local, làm trong worktree riêng (`.claude/worktrees/agent-<id>`) và mở PR vào `int/p2-2a`. Subagent
không tự merge. Không có làn C, F, G, H đang chạy; các task `doing` của làn C (T-08-05, T-08-08, T-08-12, T-08-13) và G (T-06-43)
là phần còn dở từ đợt trước, không ai đang làm.

| Làn | Task đang làm | Nhánh | PR | Trạng thái lúc ghi | Phần còn lại |
|---|---|---|---|---|---|
| A | T-13-15 màn Audit (thay trang giữ chỗ, lọc project / session / loại event, project qua `useScreenProject`) | `p2/A/T-13-15-audit-screen` | #435, head `29ebfe59`, Ready | Sub chưa báo xong; GitHub báo xung đột với int sau #434, CI đang chạy; **chưa review** | Sub đưa int mới vào nhánh; review + merge (xem §7) |
| B | Trống (T-16-33 xong: #429 đã merge `8df84837` ngày 22/12) | — | — | Chờ giao việc | Kiểm toast trên bản cài NSIS thật: app chưa gọi `app.setAppUserModelId` (mục 123) |
| D | Trống (T-05-04 xong: #434 đã merge `742f6586` ngày 22/12) | — | — | Chờ giao việc | Ô chọn project JA bị cắt chữ; 3 ảnh chuẩn khác lệch (mục 125) |
| E | Trống (T-03-14 xong: #432 đã merge `5fabd5ea` ngày 22/12) | — | — | Chờ giao việc | Dòng chữ PR khi không có link `https://` chỉ tìm trong 200 event mới nhất (mục 124) |

Không còn PR nào đã review mà chưa merge. Không có PR nào vào `main` đang mở.

## 2. Cách đang làm

### 2.1 Quyền merge

- PR vào `int/p2-2a` của **làn A, B, D, E**: điều phối tự merge khi review đạt và CI xanh (Owner cho A, B, E ngày 21/12; D ngày 22/12).
- PR vào `main` (contracts, spec, ADR, tài liệu): **luôn hỏi Owner, từng PR một**. Điều phối chỉ mở và review.
- PR đồng bộ `main` → int cho nội dung Owner đã duyệt vào `main`: điều phối merge khi CI xanh.
- Owner bảo tạm dừng thì dừng cả giao việc lẫn merge (Owner nhắc ngày 21/12).

### 2.2 Review một PR vào int

1. `git fetch`; `gh pr view N --json state,isDraft,headRefOid,mergeable,statusCheckRollup`: không draft, MERGEABLE, mọi check SUCCESS
   hoặc SKIPPED. (E2E bản đóng gói không chạy tự động cho PR vào `int/**`, chỉ `workflow_dispatch`.)
2. Đọc diff phần `src` và `docs` (`git diff origin/int/p2-2a...<head>`), đối chiếu dòng task, spec, AC. Kiểm: không đổi contracts,
   spec, migration (sub không được); trần dòng (`pnpm size`); allow-list của `scripts/decision-static.ts`; chuỗi VI + JA đủ.
3. `git merge-tree --write-tree origin/int/p2-2a <head>` phải sạch.
4. **Test trên cây gộp**: `T=$(git merge-tree --write-tree I H); C=$(git commit-tree $T -p I -p H -m tam)`; trong một worktree sạch
   `git checkout --detach $C`, chạy vitest các file liên quan (`--pool=threads --maxWorkers=1|2`, máy đang quá tải) và typecheck
   từng package bị đụng, chạy song song. Hai PR cùng lúc thì gộp lần lượt (C1 = I+A, C = C1+B).
5. **Mutation tay**: sub tự làm và báo số bắt được / tổng; điều phối xem các mutation còn sống có lý do chấp nhận được không.
6. Merge: `gh pr merge N --merge --match-head-commit <sha đầy đủ>` (chỉ merge commit, không rebase, không force-push).
7. Ghi một dòng vào nhật ký trong file theo dõi (mục 4), thêm mục mới nếu có việc cần Owner.

Một test UI quá 5 s khi chạy chung lúc máy tải nặng thì chạy riêng lại; đạt riêng và CI xanh thì coi là do máy.

### 2.3 Đồng bộ `main` → int

Sau khi Owner merge một PR vào `main`: tạo nhánh `sync/main-into-int-p2-2a-<ngày>` từ `origin/int/p2-2a`, `git merge origin/main`,
đẩy, mở PR vào `int/p2-2a` (chỉ tài liệu / contracts). Xung đột thường chỉ là hai đoạn thêm cùng chỗ trong spec: giữ cả hai
(ví dụ #433 ở 02 §11). CI xanh thì merge. Nhiều PR main liên tiếp thì gom vào cùng nhánh sync trước khi merge (#423 mang #418 + #424).

### 2.4 Quy tắc cho sub (brief chung)

Brief chung đầy đủ nay ở [lane-brief.md](lane-brief.md) (kèm script liệt kê task sẵn sàng ở phụ lục A). Nội dung chính:
- Nhánh `p2/<làn>/<task>` từ `origin/int/p2-2a` mới nhất; một task một PR; không mix code với sửa spec.
- Không đổi contracts / spec / ADR, không thêm migration; thiếu thì dừng và báo.
- Chạy test chỉ các file liên quan, `--maxWorkers=2` (máy Owner: ổ D: là HDD, ESET quét, VS Code chạy ripgrep).
- Chuỗi VI + JA; dòng task trong `tasks.md` chuyển `done` kèm số PR khi xong.
- Báo cáo cuối gồm: link PR, head, CI, mutation tay, việc chưa kiểm được trên bản đóng gói.
- Commit kết thúc bằng `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; PR kết thúc bằng dòng `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.

## 3. Owner

### 3.1 Quyết định đã chốt từ 18/12

- **18/12**: `queueReason` của session `running` chờ lượt agent → `provider` / `rate_limited` (T-12-24); tách `CLAUDE_CONFIG_DIR` khỏi T-06-43 thành T-06-47.
- **21/12, đợt "Đồng ý tất cả"**: trần lõi 7 000 (ADR-015, #344, #347), trần bundle renderer theo ADR-015; test nặng mức AC sang `nightly.yml` (#346, #345);
  CLI không có lệnh duyệt / tin cậy, việc duyệt chạy trong app desktop (spec #349, CLI #351; T-06-38 chuyển sang app); #337 (bộ che secret) vào `main`.
- **21/12, các mục 25–39** (spec #358, #364, #367; code #360, contracts #368): budget phương án (a); Decider theo ba đề xuất (migration 006 cột lỗi);
  huỷ bước báo `cancelled` ngay; header git chỉ hiện "base đã tiến" sau `git.pr`; budget người đặt ≤ trần app; guard `persistent` đóng khi rời `running`;
  guard chỉ ở bản nhóm thì dừng `config_error`; Codex bỏ qua guard nhưng vẫn cho dùng (hộp xác nhận nói rõ); shadow vẫn gọi Jev;
  bỏ kiểm ngân sách trước khi tra memo; shadow ẩn xác suất trên thẻ; thêm timeout guard vào `AgentRunInput`; duyệt 4 thuật ngữ JA (#362);
  **trần lượt mỗi session giữ 200**; **chạy E2E tay trên int và xem ảnh trước khi gom vào `main`**.
- **21/12**: giữ #397, #399, #400, #401 trên int (merge lúc đang tạm dừng); kích hoạt lại các làn; tự merge làn A, B, E.
- **21/12 (mục 100, 101, 105, 106, 108)**: #410 bỏ lựa chọn Huỷ khỏi dòng task T-10-17, không lưu giá trị trước khi đổi; #413 UI hỏi lại khi
  tên biến khoá trông như khoá (#421); bỏ danh sách model từ `GET /v1/models` ở F12 R18 (#418); huỷ / lưu trữ session đóng approval đang chờ (#420).
- **22/12**:
  - Merge #421, #422 (int), #418, #424, #431 (`main`).
  - Tự merge làn D.
  - Màn Workflows khi chưa có project vẫn hiện workflow built-in (plan F16 câu 8).
  - Dọn approval treo lúc mở engine không ghi event.
  - Huỷ session cha chỉ kéo theo con do `fanout` tạo; session Fork độc lập (02 §2.4, #424).
  - Giao T-03-14 (E), T-13-15 (A), T-05-04 (D); D viết PR spec cho các trường của #411 (#431).
- Quyết định có từ trước, vẫn hiệu lực: **chuỗi JA câu dài phải có người giỏi tiếng Nhật đọc trước khi sóng vào `main`**.

### 3.2 Câu đang chờ Owner trả lời

Gom theo chủ đề. Số mục là số trong file theo dõi (mục 4). Mỗi mục có đề xuất của điều phối.

**Chặn task / cần chốt sớm**
- Mục 6: plan F15 (Memory) chưa duyệt → T-15-03, T-15-04… không giao được.
- Q6-F06-6 (chặn T-06-22 `continue_session`), Q9-F06-9 (chặn T-06-42 `trace-check --phase 2`), Q-F08-2 (mục 4, T-08-08 giữ `doing`), Q2-F03-1 nút Fork (mục 92), Q2-F03-3 thuật ngữ Tiếp tục / Chạy tiếp (mục 58, 93).
- Trần dòng: `services/config` 1 197 / 1 200 (mục 12), `services/review` 597 / 600 (mục 9, 116). Việc sau chạm hai package này phải tách hoặc nâng trần trước.
- Mục 91: body PR có ghi nhãn `approval.scope_drift` (trái AC-14-25). Đề xuất bỏ khỏi body.
- Mục 97: bật shadow giữa chừng có hiệu lực ngay, trái chữ 02 §12. Đề xuất giữ và ghi ngoại lệ vào 02 §12.

**Cần PR contracts / spec vào `main`** (chờ Owner gật):
- Mục 3: `chat_agent_changed.from` cho null.
- Mục 5: `GuardScriptHost`, `PolicyPort`, khối `show` của approval.
- Mục 8: `seq` trong `approvals.pending`.
- Mục 14b: `DecisionError.requestId`.
- Mục 18: `ConfigFileError.reason`.
- Mục 43: giá trị cũ / mới của guard trong event.
- Mục 75: mẫu PEM cho `redactSecrets`, nên làm sớm.
- Mục 79, 85: `problems` / nội dung `policy.yaml` ở tab project.
- Mục 87, 102: lưu `StepResult.message` đã che secret.
- Mục 88: spec F06 R2b.
- Mục 70: 01 §5.1 thư mục plugins và task dọn.
- Mục 72, 73: phạm vi đọc khi đang chạy, `readAllow` khi nhóm siết.
- Mục 96: nối `validateWorkflow` lúc nạp.

**Chấp nhận cách đang chạy** (đề xuất giữ; Owner chỉ cần gật hoặc đảo):
- Mục 2, 15, 16, 19, 20, 21, 23 (nhóm cũ, có thể đã cũ một phần).
- Mục 40, 41, 44, 47, 49, 50, 51, 54, 55, 57, 62, 64, 66, 68, 69, 76, 80, 83, 90, 99, 109, 110, 120, 122.

**Chuỗi JA cần người giỏi tiếng Nhật đọc** (chặn gom vào `main`):
- #312, #362, #374, #375, #379, #381, #382, #385, #390, #391, #393, #395, #399, #400, #401.
- #404 (12 chuỗi), #409 (9), #410, #413, #414 (24), #421, #422, #427 (31), #430 (2), #428 (6).
- Danh sách chi tiết ở mô tả từng PR và các mục 37, 45, 48, 53, 65, 74, 78, 82, 84, 107, 110, 119, 120, 122.

## 4. File theo dõi

- Đường dẫn trên máy Owner: `D:/Work/Projects/000.BRC-AI/aidev-loom/.claude/worktrees/suspicious-visvesvaraya-082f05/owner-review-2026-12-18.md`.
  **File không commit** (theo quy ước từ 18/12), nên kênh Duet không đọc được bằng git. Mục 3 của bản này đã tóm phần còn mở.
  Muốn kênh Duet giữ tiếp thì Owner chọn: chép file vào repo (ví dụ `docs/plans/phase2/owner-review.md`, PR mức 0), hoặc kênh Duet mở file mới và chỉ lấy các mục còn mở.
- Cấu trúc:
  - đầu file có quy ước khi Owner vắng;
  - `## Nhật ký merge`: bảng, dòng mới chèn ngay dưới tiêu đề bảng (dòng 17), mới nhất ở trên;
  - `## Owner đã chốt 2026-12-21`: tóm đợt chốt lớn;
  - `## Cần Owner quyết`: mục đánh số, hiện tới **125**; mục đã chốt hoặc đã sửa không xoá mà thêm đuôi `**→ Owner đồng ý <ngày>**` / `**→ Đã sửa ở #N.**`;
  - dòng trạng thái "Đợt trước đã merge…" ghi làn nào đang làm gì;
  - `## Đã tự chọn thay Owner (có thể đảo lại)`.
- Dòng nhật ký: `| <ngày> (VN) | #N | int/main | <nội dung>, merge \`sha\` | <CI, mutation, cây gộp, mục liên quan> |`.

## 5. Việc tiếp theo

### 5.1 Đề xuất làm tiếp

1. Phiên local review và merge #435 (A) khi sub báo xong. Làn B, D, E đã chuyển sang Duet (§7).
2. Task sẵn sàng còn lại có thể giao:
   - T-01-14: menu Chạy lại / Mở thư mục ở cây session.
   - T-12-32: tab Repo lớn, PR cũ #312 đã chặn vì trần bundle.
   - T-12-40: Settings › Jev › Thử câu hỏi.
   - T-16-34: thanh trạng thái Jev. Phải tạo lại ảnh chuẩn E2E vì #419 đã đổi bộ ảnh.
3. Việc chưa có task, nên mở:
   - Cây session (F01) dùng `pausePending` / `pendingApprovalId`.
   - Hiện `problems` của `project.config` (mục 79, 85).
   - Lưu và hiện lý do bước thất bại (mục 87).
   - Ba số liệu tab Repo lớn (mục 46).
   - Profile / model Jev vào snapshot session (mục 55), cần trước khi chạy Jev thật.
4. Phần còn lại của T-06-27 (danh sách plugin / skill vào transcript) cần kiểu contracts mới.
5. Ghi chú cho spec 02 từ ghi chú Duet ngày 17/12, kiểm lại ngày 24/12 (sửa spec bằng PR vào `main`, Owner duyệt):
   - 02 §3.1 ví dụ YAML ghi `budget: { tokens: 2_000_000, … }`: YAML 1.2 không nhận dấu `_` trong số nên đọc thành chuỗi; nên ghi `2000000`.
   - 02 §10.1 chưa liệt kê trạng thái approval (`APPROVAL_STATES` ở `contracts/src/human.ts`: `pending`, `decided`, `expired`, `cancelled`).
   - Đã có trên git, bỏ khỏi danh sách: `project.config`, `guard.test` trong 02 §11; gộp guard kiểm trùng tên (T-12-17, `service-config`).

### 5.2 Còn chặn gộp int → `main`

- Người giỏi tiếng Nhật đọc toàn bộ chuỗi JA ở mục 3.2.
- Chạy E2E bản đóng gói tay trên int (`workflow_dispatch`), xem ảnh VI / JA; lúc #434 chạy cập nhật ảnh, `ja-sessions`, `ja-settings`, `vi-projects` đã lệch ảnh chuẩn (mục 125). PR nào đổi thanh trạng thái hoặc 6 màn có ảnh chuẩn thì tạo lại ảnh chuẩn.
- Chạy với Claude thật: T-06-29, T-06-38 (trong app desktop), T-06-40, kèm ca `output_schema` (mục 89, 90).
- Các task kiểm bản đóng gói còn mở:
  - T-03-23 (UI F03 với engine thật);
  - T-16-28 (badge / overlay khi có approval);
  - T-16-29 (Thoát ở ranh giới bước);
  - T-04-27, T-01-15, T-02-12;
  - #410, #413, #421 xem bằng mắt với khoá thật.
- Chạy Jev thật (mục 109, T-14-14) trước khi đổi ngưỡng hay chế độ của điểm nào.
- Các mục "Chặn task / cần chốt sớm" ở 3.2 nếu chạm phạm vi sóng 2a.
- Test chập chờn đã thấy:
  - `services/views/test/tree.test.ts` AC-01-09 (ngưỡng 100 ms);
  - `header-full.test.tsx` "cửa sổ phụ — Chạy lại" (5 s);
  - `engine-host/catalog-roles-wiring` (20 s khi chạy chung).

## 6. Việc phải ở lại trên máy Owner

- **Windows thật** (CI `windows-latest` không thay được):
  - T-10-16: AC-10-05, AC-10-17 trên ổ có tên 8.3.
  - Kiểm bằng mắt bản đóng gói: thông báo OS của #429 (cần `app.setAppUserModelId`, mục 123), overlay taskbar T-16-21, hộp Thoát.
  - Font JA hiện chữ Việt bị tách dấu (mục 59a, 110).
- **Tài khoản thật / khoá thật**:
  - Claude thật: T-06-29 ghi fixture (`AIDEV_RECORD=1`), T-06-38, T-06-40 (`AIDEV_REAL=1`).
  - T-06-47: `CLAUDE_CONFIG_DIR`, làn G, môi trường `local`.
  - Jev thật (T-14-14, dataset #415).
  - Khoá Jev qua Settings (#413, #421).
  - `gh` thật để tạo PR từ session.
- **"bench #225"**: điều phối không tìm thấy benchmark nào mang số này. Trong repo, #225 là PR T-08-04 (sửa `cleanTree` với submodule
  junction), đã merge. Owner cho biết benchmark nào để kênh Duet ghi đúng; nếu đó là lượt đo trên máy Owner, nó thuộc nhóm việc ở lại máy này.
- Mọi việc cần quyền Owner: merge vào `main`, duyệt plan F15, duyệt chuỗi JA, cấp secret CI.

## 7. Chuyển giao từng phần

Owner chốt 2026-12-22:
- **Làn nào ở phiên local xong việc thì chuyển làn đó sang Duet.** Phiên local không giao task mới cho làn đã chuyển; Duet mở
  thread cho việc mới ở các chỗ đó.
- **Review và merge PR vào `int/p2-2a`, và đồng bộ `main` → int, ở lại phiên local "Ra Soat"** (Owner: "phần merged thì để lại
  phiên này làm"). Duet không merge vào int, nên không cần quyền tự merge cho Duet. PR của thread Duet cũng do phiên local
  review và merge theo §2.2, khi PR đã Ready và CI xanh. Duet ghi review của mình trên PR; phiên local đọc review đó, kiểm lại theo §2.2 rồi merge.
- PR vào `main` vẫn chờ Owner từng PR một (§2.1).

Giới hạn 4 làn tính chung cho làn local và thread Duet: đếm theo §7.2.

### 7.1 Sổ chuyển giao

| Phần | Trạng thái | Chủ hiện tại | Ghi chú |
|---|---|---|---|
| Làn B (sau #429) | **Đã chuyển** 22/12 | Duet | Chỗ trống: Duet mở thread việc mới |
| Làn D (sau #434) | **Đã chuyển** 22/12 | Duet | Như trên |
| Làn E (sau #432) | **Đã chuyển** 22/12 | Duet | Như trên |
| Làn A | Đang làm #435 (T-13-15) | Phiên local | Phiên local review và merge #435 như thường lệ; sau đó làn A chuyển sang Duet, phiên local không giao task mới |
| Brief chung + script liệt kê task + test chập chờn | **Đã chuyển** 22/12 | Repo ([lane-brief.md](lane-brief.md)) | Đọc được ngay từ nhánh; có hiệu lực trong `main` khi #436 merge |
| Review và merge PR vào int, đồng bộ `main` → int | **Ở lại** | Phiên local "Ra Soat" | Theo §2.2, §2.3; ghi nhật ký vào file theo dõi |
| File theo dõi `owner-review-2026-12-18.md` | Ở lại máy Owner (không commit) | Phiên local | Owner chưa chốt chép vào repo; phiên local vẫn ghi nhật ký merge và mục cần Owner ở đây |
| Việc ở máy Owner (§6) | Không chuyển | Owner / phiên local | Kết quả ghi vào file theo dõi |

### 7.2 Làn đang chạy

| Làn | Nơi chạy | Task | PR |
|---|---|---|---|
| A | local (subagent của phiên "Ra Soat") | T-13-15 | #435 |

Ba chỗ còn lại (tối đa 4) thuộc Duet; thread Duet tự ghi vào bảng này khi mở. Việc mới đề xuất: T-01-14, T-12-32, T-12-40,
T-16-34 (lưu ý ở §5.1: T-16-34 kéo theo tạo lại ảnh chuẩn, T-12-32 có thể chạm trần bundle).

### 7.3 Điều thread Duet cần biết

- Làm theo [lane-brief.md](lane-brief.md): draft PR vào `int/p2-2a`, không tự merge, ghi đủ báo cáo trong mô tả PR (phiên local
  đọc trên GitHub để review), chuyển Ready khi CI xanh.
- **Windows:** test chỉ có nghĩa trên Windows (junction, tên 8.3, tiến trình con, khoá file) không chạy được ở cloud: job
  `gates (windows-latest)` phải xanh. Test đo thời gian có thể chập chờn khác đi trên máy cloud (danh sách ở lane-brief).
- **E2E và ảnh chuẩn:** cần `gh workflow run e2e.yml` (`update_screenshots`) và tải artifact để xem ảnh. Ba ảnh `ja-sessions`,
  `ja-settings`, `vi-projects` đang lệch ảnh chuẩn (mục 125).
- Phiên local vẫn có thể đóng hoặc nén ngữ cảnh: nếu PR Ready lâu không ai review, báo Owner.
