# F12 — Màn Projects và màn Settings
Trạng thái: approved (Owner duyệt 2026-12-09; §7 chia AC theo phase, §6 thêm `settings.get`, `agent.testModel` theo kế hoạch Phase 1, Owner duyệt cùng ngày; R9 thêm trần cây khi duyệt F11, Owner duyệt cùng ngày; R3b sửa theo F15 mới (ADR-011) khi duyệt F15, Owner duyệt cùng ngày; thêm R12b, AC-12-35, AC-12-36 (khoá audit), Owner duyệt 2026-12-10; R2, R2b, R22, §6 trạng thái tin cậy và `project.trustInfo`, R5 `loginHintKey`, R6 mặc định theo vai trò, R12 `diagnostics.export`, §5 cách lưu, AC-12-37…41, Owner duyệt cùng ngày; R12b lý do bắt buộc khi tạo khoá mới, AC-12-42, Owner duyệt cùng ngày; R2, R6, §6 đặt tên trường theo contracts, Owner duyệt cùng ngày; §7 chia lại AC Phase 2–3 thành Phase 2 / Phase 3 theo kế hoạch Phase 2 Q5, chờ Owner duyệt trong PR #147; R9 ghi quy tắc khi sửa budget (trần token nâng được tới trần cứng 10 000 000, trần phút cứng 240, trần lượt chưa quyết, trần cây ≥ trần session; Owner chốt 2026-12-16), R18 khoảng 1–1000 của trần lần gọi Jev, theo T-12-46, Owner duyệt khi merge PR; §6 `project.remoteBranches` / `project.deleteRemoteBranches` thêm `olderThanDays?`, `expectedShas?` (F10 R9, T-10-13), chờ Owner duyệt khi merge PR; R18 bỏ danh sách model từ `GET /v1/models`, nhập tay bản ghim theo F14 R3, Owner chốt 2026-12-21; R2, R2b, §6 thêm R2d tin cậy workflow theo nội dung (F05 plan §11), Owner chốt hướng 2026-12-22, duyệt khi merge PR của T-05-09; R2d thêm file lệnh của repo mà prompt gọi (F05 plan §11.9), Owner chốt 2026-12-23; R7 thêm nhãn cảnh báo provider không bị giới hạn đọc (AC-06-18, T-06-50), Owner chốt 2026-12-23, duyệt khi merge PR; R5, R6, AC-12-40 trạng thái Codex bị chặn và "Điền lại mặc định", thêm R25, AC-12-43–45, Owner chốt 2026-12-28 (issue #447), chờ Owner duyệt câu chữ khi merge PR; R3b, §6 ghi đè memory lưu ở `settings.memory` của project và query `memory.config` (T-12-33), Owner đồng ý mở PR contracts 2026-12-24, duyệt khi merge PR; R3d dung lượng worktree và cache qua query `project.diskUsage` (T-12-32), duyệt khi merge PR #639; R23, §5 danh mục tab dọc, §5 phần thu gọn của Settings, Owner chốt 2026-12-28 (issue #447, #690), chờ Owner duyệt câu chữ khi merge PR; §2, R23, thêm R26 (Settings › Trạm), §5 theo ADR-019 và F17 (bảng việc nhóm), Owner chọn hướng 2026-12-27, chờ Owner duyệt câu chữ khi merge PR; R2, R2b, R23 thêm lệnh tạo PR `pr.create` và dòng "Tạo PR" (F10 R6b–R6e, Phase 3), Owner chốt hướng 2026-12-29 (chat Claude Duet), chờ Owner duyệt câu chữ khi merge PR; R23 tab Checks thêm phần đề xuất `checks.yaml` (F08 §4.3, Phase 3), Owner chốt hướng 2026-12-29 (chat Claude Duet), chờ Owner duyệt câu chữ khi merge PR; R6 nhớ danh sách model qua các lần mở app (T-16-62), chờ Owner duyệt khi merge PR; thêm R6d, AC-12-46…53 file hướng dẫn của vai trò, sửa R2d theo đó (Phase 3), Owner duyệt 2026-12-31; R1 hạn 15 giây khi thêm project (T-12-64), chờ Owner duyệt khi merge PR; R2, AC-12-54, AC-12-55 file cấu hình nhận cả đuôi `.yml` (T-05-67), Owner duyệt 2027-01-01; R2, R10, R12b, R13 app trên Ubuntu (ADR-049), Owner chốt hướng 2027-01-02 (chat Claude Duet), chờ Owner duyệt câu chữ khi merge PR)   Phase: 1, 2, 3 (xem đầu §4)   Liên quan: 02 §3.9, §7.2, §12, §14, F06, F13, F16

## 1. Mục tiêu
Hai màn tách bạch (F16):
- **Projects**: mọi thứ thuộc **một project** — đăng ký, tin cậy, sức khoẻ (base, danh tính, ràng buộc nhóm), checks, workflows, memory, agent và bảo mật theo project, repo lớn.
- **Settings**: chỉ cài đặt **cấp app** — ngôn ngữ, provider và agent mặc định theo vai trò, Jev, giới hạn song song và ngân sách, bảo mật cấp app, mức cô lập.

Quy tắc: giá trị theo project chỉ sửa ở màn Projects; Settings chỉ sửa giá trị mặc định cấp app và hiện chú thích "project X đang ghi đè" khi có.

## 2. Phạm vi
- Trong: màn **Projects** (danh sách + chi tiết theo tab, §4.1); màn **Settings** › Chung, › Agent, › Jev, › Giới hạn, › Bảo mật, › Trạm (§4.2–4.6).
- Ngoài: quản lý API key trong app (chỉ đọc từ env / phiên đăng nhập CLI), đồng bộ cài đặt giữa máy.

## 3. User story
- Là người dùng mới, tôi thêm thư mục repo, app cho biết repo có hợp lệ không và có cấu hình `.aidev/` gì.
- Là người dùng, tôi đặt reviewer mặc định là Codex và trần 1 triệu token mỗi session.

## 4. Hành vi
**Theo phase:**
- Phase 1: R1 (kiểm gốc repo; cảnh báo danh tính, remote), R2 (gồm trạng thái tin cậy, `project.trustInfo` không có `diff`), R3 (tên, branch base), R4, R5 (chỉ Claude), R6, R7, R10, R12, R12b, R13, R14, R22 (badge "thiếu danh tính", "chưa tin cậy"), R23 (tab Tổng quan, tab Agent), R24.
- Phase 2: R2b, R2c, R2d, R3b–R3d, R6b, R6c, R8, R9, R11, R14b, R15–R21 và các tab còn lại của R23.
- Phase 3: R25; R26 và dòng ghép trạm ở tab Tổng quan (F17); lệnh tạo PR ở R2, R2b và dòng "Tạo PR" ở tab Tổng quan (F10 R6b–R6e; AC-10-26); dòng lý do và màu của Codex bị chặn (R5, R6; AC-12-44); phần đề xuất `checks.yaml` ở tab Checks (F08 §4.3).

Số rule giữ nguyên (không đánh lại) vì F01, F10, F16 tham chiếu tới.

### 4.1 Màn Projects
- R1. Thêm project: chọn thư mục (hộp thoại OS) → kiểm tra: là gốc repo git, có ≥ 1 commit, không trùng. Lỗi hiện rõ lý do.
  - Kiểm thêm (cảnh báo, sửa được sau): có `user.name` / `user.email` (thiếu → chưa tạo được session ghi code, F10 R4); có remote `origin` và branch mặc định của remote; repo dùng LFS thì có `git lfs`; có submodule; xác định được namespace `<user>` (F10 R1).
  - Fetch branch mặc định một lần để đọc cấu hình nhóm (02 §3.9). Hỏi `origin` branch mặc định tối đa **15 giây**; `origin` không trả lời trong hạn đó (mất mạng, máy chủ treo) thì vẫn thêm được project: không fetch, branch base lấy từ dữ liệu có sẵn trên máy, và nói rõ đang dùng branch nào, cấu hình nhóm có thể cũ.
- R2. Màn xác nhận khi thêm: liệt kê cấu hình đọc từ commit cấu hình (`checks.yaml`, `policy.yaml`, `guards.yaml`, `project.yaml`, workflows) và **toàn bộ lệnh** sẽ chạy trên máy (check `run` / `setup`, guard `run`, lệnh tạo PR `pr.create` của `project.yaml`), cảnh báo "các lệnh này sẽ chạy trên máy bạn" — người dùng bấm "Tin cậy project này". Lệnh khai theo hệ điều hành thì chỉ lệnh của máy này được liệt kê và tính vào hash (F08 R17). App lưu `commandsHash` = hash của tập lệnh đã tin cậy. Nút này chỉ tin cậy lệnh; workflow của project tin cậy riêng (R2d).
  - Sáu file cấu hình nhận cả đuôi `.yml`, luật chung ở 02 §3.9. Các tab ghi tên file đang dùng. Repo có cả hai đuôi của một file → tab dùng file đó nêu tên hai file và nói đang dùng file nào.
  - Trạng thái tin cậy: `untrusted` (đã thêm nhưng chưa tin cậy, ví dụ bấm "Để sau"), `trusted`, `needs_retrust` (R2b). `untrusted` không tạo được session có bước `check` (AC-12-02).
  - Màn này (lúc thêm, và về sau từ tab Tổng quan) đọc query `project.trustInfo({projectId})` → `{state, configSha, commandsHash, files: string[], commands: TrustCommand[], diff?}` với `TrustCommand = {kind: 'check.run' | 'check.setup' | 'guard.run' | 'pr.create', name, run, file}` (cùng kiểu dùng cho `trust_required`, 02 §13). Chỉ đọc commit cấu hình bằng git cục bộ, không fetch; chỉ gọi khi mở màn này.
  - Bấm Tin cậy → `project.trust({projectId, configSha, commandsHash})` gửi lại đúng hai hash đã hiện. Lệch với commit cấu hình hiện tại (lệnh đổi trong lúc xem) → lỗi `conflict`, không ghi đè `commandsHash`; UI tải lại `trustInfo`.
- R2b. **Tin cậy lại** (INV-21): mỗi lần đọc commit cấu hình (fetch, tạo session), tập lệnh có hash khác `commandsHash` → project chuyển "cần tin cậy lại". Tập lệnh gồm cả lệnh guard chỉ có ở bản nhóm (`origin/<baseBranch>`), để dev tin cậy được từ màn này (02 §7.3, T-12-50; Owner chốt 2026-12-21). `pr.create` chỉ lấy ở commit cấu hình (02 §12.1).
  - Không tạo được session mới cho project đó (lỗi `trust_required`); session đang chạy không bị ảnh hưởng (chạy theo snapshot với lệnh đã tin cậy).
  - Màn tin cậy lại hiện diff lệnh: thêm / đổi / bỏ, kèm file, commit và tác giả commit gần nhất đổi file đó (`git log -1`) — trường `diff: {added, changed, removed}` của `project.trustInfo`, mỗi mục kèm `{file, lastCommit: {sha, author}}`. Màn này và lần bấm đồng ý luôn dùng danh sách đủ đã lưu, không dùng event `trust_required` (event có thể bị rút gọn, F13 R2).
  - Bấm "Tin cậy" → cập nhật `commandsHash`, event `trust_granted`. Chỉ qua command UI (INV-10).
- R2c. **Ràng buộc nhóm** (`.aidev/project.yaml`, 02 §12.1): tab Ràng buộc nhóm hiện các ràng buộc đang áp và nguồn (bản nhóm / bản local). Điều khiển bị ràng buộc (bật Jev, chọn provider, `readScope`, `allowUnscopedProviders`) bị khoá, nhãn "nhóm quy định". `requires` không thoả → banner "cần cập nhật aidev", không tạo được session. Đuôi `.yml` cũng được nhận (02 §3.9). File ràng buộc không đọc được (`project.yaml`, `guards.yaml`, `policy.yaml`) → tab của file đó nêu đúng file, đúng bản và phải làm gì: bản trên máy thì sửa rồi commit, bản nhóm thì sửa trên origin rồi Fetch lại, file cần app mới hơn (major lạ, hay có khoá lạ mà `requires` không thoả) thì cập nhật aidev. Hết lỗi thì câu đó tự hết. `project.yaml` không đọc được: không bật mới được Jev, đang bật thì giữ nguyên và tắt được; ô chọn model của chat khoá agent không ép được phạm vi đọc, file đọc được lại thì tự mở.
- R2d. **Tin cậy workflow của project** (INV-21; F05 AC-05-17, AC-05-20). Session dùng workflow `source: project` chỉ tạo được khi file workflow, mọi `prompt_file` và `criteria_file` (bước `review`) nó dùng, và mọi file lệnh trong `.claude/commands` mà prompt của bước gọi trực tiếp (bắt đầu bằng `/tên`) khớp nội dung dev đã tin cậy trên máy này, kể cả khi project `trusted`. Lệch, thiếu, không đọc được → `trust_required` kèm phần `workflow`, không tạo gì.
  - Tập đã tin cậy là các cặp (file, mã nội dung), riêng với `commandsHash`, cộng dồn, giữ 500 mục mới nhất. Bản cũ đã tin cậy vẫn dùng lại được. Sửa một workflow không chuyển project sang "cần tin cậy lại" và không chặn session dùng workflow khác.
  - Màn tin cậy đọc `workflow.trustInfo` ở đúng base sẽ dùng (hoặc commit nguồn khi fork): các bước, profile, prompt viết trong bước, toàn văn từng `prompt_file`, `criteria_file` và từng file lệnh, commit và tác giả gần nhất, lưu ý `pr_without_approval`. Chữ của repo hiện như dữ liệu; ký tự điều khiển, ký tự ẩn hiện thành dạng thấy được.
  - Prompt không hiện được toàn văn (quá 64 KB, cả workflow quá 256 KB, không phải file thường, không phải UTF-8, không có) → không có mã nội dung, không tin cậy được, nút Tin cậy tắt kèm lý do.
  - File lệnh hiện và băm theo bản đã làm sạch (F06 R2b), tức đúng bản sẽ chạy; khác file ở commit thì ghi rõ. Trần 256 KB tính chung prompt và file lệnh. Tên lệnh có template, không có trong repo, ra nhiều file hoặc trùng tên một skill → không tin cậy được. Skill, CLAUDE.md và thứ mà file lệnh nhắc tới chưa nằm trong tập tin cậy.
  - Bấm Tin cậy → `workflow.trust` gửi lại `configSha` và đủ danh sách file kèm mã nội dung đã hiện. Engine đọc lại; commit hay file nào đã đổi, thiếu hoặc thừa file → `conflict` / `workflow_changed`, không ghi gì, UI tải lại. Khớp → lưu và ghi event `trust_granted` cùng transaction. Chỉ qua command UI (INV-10); CLI không có lệnh này.
  - Phase 3: file hướng dẫn của mọi vai trò mà workflow dùng (R6d) cũng nằm trong tập này, loại `role`. Màn tin cậy hiện toàn văn, kèm tên vai trò và các bước dùng nó.
  - Phase 3: workflow `source: user` mà bản trên đĩa khác lần app lưu gần nhất cũng phải xem và xác nhận một lần ở màn này (F05 R2b).
- R3. Remote `origin` thêm sau khi đăng ký được nhận ra ở lần xem sức khoẻ, Fetch lại hay tạo session kế tiếp; từ lần fetch được đầu tiên, cấu hình và quy tắc của nhóm đọc ở `origin/<branch>`. Gỡ hay đổi địa chỉ `origin` trong repo không làm app quay về đọc branch trên máy. Chi tiết project: tên hiển thị, branch base mặc định (mặc định: branch mặc định của remote; session dùng `origin/<branch>`, F10 R1), biến env cho phép truyền vào check/agent (chỉ tên biến, không lưu giá trị), override agent theo role (tab Agent), tab Checks (self-test F08), tab Workflows (F05, chỉ đọc).
  - Project thêm lúc `origin` không trả lời (R1): lần đầu nối lại được ("Fetch lại", hoặc tạo session có fetch branch base) thì app hỏi lại branch mặc định của remote. Khác branch đang dùng → tab Tổng quan nhắc, kèm nút đổi và nút giữ; app không tự đổi. Bấm nút nào thì cũng hết nhắc.
- R3b. Tab Memory của project (F15): bật/tắt memory; mức mặc định (`lean` / `standard` / `deep`), chiến lược `active` / `shadow`, bật/tắt ghi nhớ tạm (F15 R14), holdout (ghi đè `.aidev/memory.yaml`, F15 R14); nguồn `wiki` trên máy (F15 R6); chi phí memory 30 ngày (F15 R49); mở màn Memory. Cảnh báo khi `CLAUDE.md` / `AGENTS.md` > 8 KB (F15 R1). Ghi đè lưu trên máy ở khoá `memory` của cài đặt project (`project.update.settings.memory`, merge-patch: khoá `null` = bỏ ghi đè đó, `memory: null` = bỏ hết; vắng = theo `.aidev/memory.yaml`); cấu hình đã gộp và cỡ hai file lõi ở commit cấu hình đọc qua `memory.config({projectId})` (F15 §6).
- R3c. **Danh tính trong nhóm**: hiện namespace `<user>` (đổi được, slug ≤ 20 ký tự) và danh tính git đang dùng cho commit (chỉ xem; sửa bằng `git config`). Thiếu danh tính → cảnh báo đỏ.
- R3d. **Repo lớn**: `sparse` (danh sách thư mục cone mode, F10 R1d); dung lượng worktree của project và thư mục cache dùng chung (F08 R1b); thời gian tạo worktree gần nhất; nút "Dọn worktree" và "Dọn branch trên remote" (F10 R9, chỉ namespace của mình).
  - Dung lượng đọc bằng query `project.diskUsage({projectId, refresh?})`: trả ngay số của lần đo gần nhất (hoặc `measuring`), engine đo nền có trần số mục và thời gian, không theo symlink / junction, không ra ngoài thư mục worktree / cache; mở tab không chờ đo (T-12-32).
- R4. Xoá project: chỉ gỡ khỏi app; session cũ vẫn xem được (hiện "project đã gỡ"); không xoá repo/worktree.
- R22. **Danh sách project** (sidebar của màn Projects, F16): tên, đường dẫn, số session đang chạy / chờ, và **badge sức khoẻ** (`projects.health`; `projects.list` và `projects.health` trả `trust.state`):
  - ⚠ chưa tin cậy (`untrusted`, R2; bấm mở tab Tổng quan) · ⚠ cần tin cậy lại (R2b) · ⚠ cần cập nhật aidev (`requires`, R2c) · ⚠ base có thể cũ (fetch lỗi, F10 R1c) · ⚠ thiếu danh tính git (R3c) · ⓘ cấu hình local khác bản nhóm.
  - Cùng dữ liệu badge dùng cho thư mục project trong cây session (F01 R3b).
  - Nút "+ Thêm project" (R1).
- R23. **Chi tiết project theo tab**. Các tab xếp thành danh mục dọc sát trái, cạnh nội dung. Khi sidebar là lớp phủ (F16 R15, cửa sổ dưới 1 100 px), danh mục thành ô chọn "Mục"; tab có bản nháp hiện "chưa lưu" cạnh ô chọn.

  | Tab | Nội dung |
  |---|---|
  | Tổng quan | Đường dẫn, remote, branch base mặc định, lần fetch cuối + nút Fetch lại, danh tính git + namespace `<user>` (R3c), trạng thái tin cậy + nút Tin cậy lại (R2, R2b), `requires`, biến env cho phép (R3), project tương ứng trên trạm tin (F17 R3, chỉ hiện khi đã nối trạm), dòng "Tạo PR": loại host và cách tạo đang áp (F10 R6b, §5; chỉ xem) |
  | Checks | Danh sách check ở commit cấu hình, `shared_cache`, Self-test (F08 R7); repo chưa có `checks.yaml` → đề xuất, sửa, chạy thử và lưu bản đầu tiên (F08 R12–R16). Bản đang sửa là bản nháp theo R25 |
  | Workflows | Workflow của project (chỉ đọc, F05) |
  | Memory | Bật/tắt, mức, chiến lược, nguồn wiki, holdout, chi phí (R3b), mở màn Memory |
  | Agent | Ghi đè chuỗi agent theo vai trò và vai trò của project (R6b, R6c), kết quả resolve thực tế (R7), Jev theo project (R19) |
  | Bảo mật | `readScope` / `readAllow` (R15), `allowUnscopedProviders` (R16), guard và policy của project (R11, R17) |
  | Ràng buộc nhóm | `.aidev/project.yaml` đang áp và nguồn (R2c) |
  | Repo lớn | `sparse`, dung lượng, dọn worktree / branch trên remote (R3d) |

- R24. Mở màn Projects từ thanh icon, từ `⚙` / ⚠ trên thư mục project trong cây (F01 R3b) hoặc từ thanh trạng thái (F16 R7) → mở đúng project và đúng tab liên quan.
- R25. **Bản nháp khi đổi chỗ xem** (màn Projects và Settings, các nhóm lưu bằng nút "Lưu", §5): đổi tab, đổi project hoặc qua màn khác khi còn thay đổi chưa lưu → giữ bản nháp, không hỏi; tab có thay đổi mang dấu "chưa lưu". Quay lại → đúng nội dung đang sửa.
  - Chỉ hỏi khi bản nháp sắp mất thật: đóng hẳn cửa sổ đang giữ bản nháp, thoát app, hoặc gỡ project đó. Cửa sổ chỉ ẩn đi hay app thu xuống khay (F16 R17) → bản nháp còn, không hỏi. Tắt máy (F16 R19) → không hỏi, bản nháp mất. Hộp hỏi có "Bỏ thay đổi" và "Ở lại". Thoát app khi còn cả session đang chạy → hỏi về bản nháp trước, rồi tới hộp của F16 R18.
  - Bản nháp chỉ nằm trong bộ nhớ của cửa sổ, không ghi ra đĩa.

### 4.2 Settings › Agent và provider
- R5. Danh sách provider lấy từ **registry** (01 §3.3), không cứng trong UI. Mỗi provider: tên, phiên bản SDK, vai trò hỗ trợ, trạng thái đăng nhập (không tốn token, quy tắc PoC D-60): `ok` / `chưa đăng nhập` / `không rõ`, kèm hướng dẫn đăng nhập bằng CLI: câu hướng dẫn dịch từ `manifest.auth.loginHintKey` (NFR-10) và lệnh `manifest.auth.loginCommand` nguyên văn, có nút sao chép; UI không bao giờ tự chạy lệnh này. Không hiển thị giá trị key. Provider đã đăng nhập nhưng bị chặn vì phạm vi đọc cấp app là "Chỉ trong worktree" (`readScope` và `capabilities.readScope`, R16) → thêm một dòng nói lý do và chỗ cho phép theo project (Projects › Bảo mật); đổi sang "Không giới hạn" → dòng này mất. v1: Claude, Codex — phase 1 chỉ có Claude, Codex từ phase 2 (F04 R6, F06).
- R6. **Agent theo vai trò** (`implementer`, `reviewer`, `planner`, `assistant`): mỗi vai trò là một **danh sách ưu tiên các cặp provider + model** (01 §3.3).
  - Mỗi dòng gồm provider, model, effort, và biểu tượng trạng thái: dùng được / chưa đăng nhập / model không có / bị chặn bởi `readScope`. Trạng thái hiện ở mọi dòng của chuỗi, kể cả khi chưa mở khung sửa. "Bị chặn bởi `readScope`" dùng màu cảnh báo (hổ phách) vì đây là cài đặt đang có hiệu lực, không phải lỗi; các trạng thái không dùng được khác dùng màu lỗi.
  - Thêm, xoá, kéo đổi thứ tự được.
  - Chỉ liệt kê cặp thoả năng lực vai trò (v1: implementer chỉ có model Claude; reviewer chỉ model có `structuredOutput`).
  - Danh sách model lấy từ `listModels()` của provider. Model ngoài danh sách nhập tay được, kèm nút "Kiểm tra model…" (gọi thử, tốn token, hỏi xác nhận).
    - Engine nhớ danh sách đọc được theo từng tài khoản, qua các lần mở app: trả ngay bản đã biết, đọc lại ở phía sau. Settings › Agent ghi lúc đọc. Đăng xuất → bỏ bản cũ. Dấu tài khoản đổi → bỏ bản cũ, đọc lại ngay. Riêng Codex, dấu đổi chưa chắc là đổi tài khoản: màn vẫn hiện bản cũ kèm chữ "đang đọc lại", đọc lại bị lỗi thì ghi rõ "chưa đọc lại được"; chọn agent để chạy thì chờ bản mới (tối đa 15 giây như dưới); đọc lại bị lỗi thì vẫn chạy thử model có trong bản cũ, không dùng được thì lượt chạy báo "model không dùng được" (R6b).
    - Dấu nhận tài khoản là mã băm từ thông tin đăng nhập của hãng (không dùng email); riêng Codex lấy lúc ghi và cỡ của file đăng nhập, không mở file đó, nên CLI tự làm mới đăng nhập thì dấu cũng đổi. Khi cất băm thêm một chuỗi ngẫu nhiên riêng của máy. Chỉ dùng trong engine: không ghi log, không vào gói chẩn đoán, không hiện ở giao diện, không gửi đi đâu.
    - Mỗi lần đọc ghi lại dấu lúc bắt đầu; đọc xong mà dấu đã khác → bỏ kết quả.
    - File nhớ hỏng hoặc khác khuôn → coi như chưa có. Ghi qua file tạm rồi đổi tên.
    - Model không có trong bản đã biết → chờ bản đọc lại, tối đa 15 giây, rồi mới kết luận "model không có"; quá giờ hoặc đọc lỗi → kết luận theo bản đang có. Model còn trong bản đã biết nhưng tài khoản không dùng được nữa → lượt chạy báo "model không dùng được" và xử lý theo cài đặt khi agent không dùng được (R6b).
    - Chưa từng có bản nào → màn vẫn hiện, riêng ô chọn model báo đang đọc.
  - Mặc định theo bảng 01 §3.3: `settings.get` trả `agentDefaults` (chỉ đọc) và `agentRoleSources: Record<role, 'default' | 'custom'>` cho biết vai trò nào đang dùng mặc định, vai trò nào đã sửa. Vai trò `custom` có nút "Điền lại mặc định": điền giá trị mặc định vào khung sửa, cấu hình đang dùng chưa đổi. Bấm "Lưu" → `settings.update({agents: {roles: {<role>: null}}})` (merge-patch: `null` xoá phần đã sửa của vai trò đó); bấm "Hoàn tác" → về cấu hình đã lưu. Điền lại rồi sửa tiếp trước khi lưu → lưu như một lần sửa thường. Vai trò `default` không có nút này.
- R6b. Reviewer có thêm `diversity` (`model` mặc định | `provider` | `none`, đặt `none` phải xác nhận). Reviewer, implementer và planner có `onUnavailable` (`fail` mặc định | `next`; implementer và planner: Owner chọn 2026-12-25). `assistant` không có: chat không tự chuyển agent. Project ghi đè được cả chuỗi — sửa ở màn Projects › tab Agent; Settings hiện chú thích "project X đang ghi đè".
- R6c. **Vai trò tuỳ chỉnh** (01 §3.3): nút "Thêm vai trò" ở Settings › Agent.
  - Nhập id (`[a-z][a-z0-9-]{1,30}`, không trùng vai trò gốc hay vai trò khác), nhãn (VI/JA; lưu `label: {vi?, ja?}`, cần ít nhất một ô (Owner 24/12), ô trống → hiện ô kia; nhãn chuỗi cũ vẫn hợp lệ và hiện cho mọi ngôn ngữ), mô tả, chọn **vai trò gốc** (`base`), chuỗi agent (bỏ trống = dùng chuỗi của base), `diversity` (chỉ khi base là `reviewer`), `onUnavailable`.
  - Ô chọn agent áp cùng lọc năng lực như vai trò gốc (base `implementer` không có Codex).
  - Hiển thị lồng dưới vai trò gốc của nó, kèm số workflow đang dùng vai trò.
  - Đổi `base` sau khi tạo: không cho; phải xoá và tạo lại. Xoá vai trò đang được workflow dùng → cảnh báo kèm danh sách workflow sẽ lỗi validate.
  - Vai trò của project đọc từ `.aidev/roles.yaml` ở commit cấu hình: chỉ xem, có nhãn "project"; cùng id với vai trò app → nhãn "ghi đè". File có thay đổi chưa commit → cảnh báo "chưa commit". Đuôi `.yml` cũng được nhận (02 §3.9).
- R6d. **File hướng dẫn của vai trò** (Phase 3). Nhóm viết một lần cách làm việc của một vai trò, mọi bước dùng vai trò đó đều nhận, chạy bằng hãng nào cũng vậy.
  - Khai trong `.aidev/roles.yaml`: `instructions: roles/<tên>.md`, đường dẫn tính từ `.aidev/`. Chỉ nhận file `.md` nằm dưới `.aidev/roles/`; đường dẫn khác → lỗi cấu hình ở mục đó. Workflow dùng vai trò có `instructions` khai sai → không tạo được session, lỗi nêu đúng mục, **kể cả khi Settings có vai trò cùng id**: không lặng lẽ chạy bằng vai trò không có hướng dẫn. Cả `roles.yaml` có mặt mà không đọc được (YAML hỏng, `schema` sai hay mới hơn app, `roles` không phải bảng) → **mọi** vai trò tuỳ chỉnh không tạo được session, kể cả vai trò của Settings, lỗi nêu rõ file; bốn vai trò gốc vẫn chạy.
  - Chỉ vai trò tuỳ chỉnh của project có mục này. Bốn vai trò gốc không có, để workflow có sẵn của app chạy như nhau ở mọi repo. Muốn hướng dẫn riêng cho bước viết code thì khai một vai trò có `base: implementer` rồi dùng nó trong workflow.
  - Áp cho mọi bước nhận `role`: bước `agent` và từng reviewer của bước `review`.
  - Nội dung là chữ thường, đưa nguyên văn: không thay `{{…}}`, dòng `/tên` không phải lệnh. Đứng trong phần chỉ dẫn hệ thống, sau câu cố định của app và trước `CLAUDE.md` (F06 R2b), giống nhau từng byte giữa các bước cùng vai trò và profile để dùng chung cache (F06 R13). Hãng nào nhận chỉ dẫn hệ thống theo cách của hãng đó; bước chuyển sang agent dự phòng thì agent dự phòng nhận cùng nội dung.
  - **Không đổi quyền.** Tool, phạm vi đọc, quyền ghi file vẫn theo `base` và `profile` của bước. File viết gì cũng không mở thêm được.
  - Tin cậy theo R2d, **bất kể nguồn workflow**: workflow của người dùng gọi vai trò của project thì file này vẫn phải được tin cậy. Việc tin cậy file hướng dẫn lưu **theo từng project**, tách khỏi phần của workflow: hai project có file cùng tên khác nội dung thì không ảnh hưởng nhau. Lưu workflow trong editor không tính là đã tin cậy file hướng dẫn. File không có, không phải UTF-8, quá 64 KB → không tin cậy được, kèm lý do.
  - `roles.yaml` và file hướng dẫn đọc ở cùng một commit cấu hình (02 §3.9). Session bắt đầu từ một PR lấy cả hai ở branch base của project, không lấy ở branch của PR.
  - Nội dung nằm trong snapshot của session (INV-04): file đổi thì session đang chạy không đổi, session mới phải tin cậy lại.
  - Vai trò cùng id ở app và project: định nghĩa của project thắng như R6c, kèm file hướng dẫn. Vai trò ở Settings chưa có mục này.
  - File này tính vào context của **mọi lượt** dùng vai trò, nên trên 8 KB thì hiện lưu ý, không chặn (cùng mức với `CLAUDE.md`, R3b).
  - **Cả nhóm phải nâng cấp app trước khi đưa `instructions` vào repo.** App bản cũ không biết mục này nên bỏ cả vai trò đó: workflow dùng nó báo lỗi vai trò chưa khai báo, hoặc chạy bằng vai trò cùng id ở Settings mà **không có hướng dẫn**. Nhóm đặt `requires` trong `.aidev/project.yaml` (R2c) từ bản app đầu tiên có mục này để app cũ báo cần cập nhật thay vì chạy thiếu.
- R7. Hiển thị **kết quả resolve thực tế** (`agents.resolve({projectId})`) cho một project được chọn:
  - mục được chọn cho từng vai trò, gồm cả vai trò tuỳ chỉnh;
  - lý do bỏ qua từng mục đứng trước nó;
  - mục được chọn chỉ nhờ `allowUnscopedProviders` (R16; `AgentResolution.unscoped`) → nhãn cảnh báo "provider này không bị giới hạn đọc" (AC-06-18).

  Nhờ vậy UI không bao giờ hiển thị khác cái chạy thật.

### 4.3 Settings › Giới hạn
- R8. `maxParallel` (1–8), `maxPerProject` (1–8), và theo provider `maxConcurrent` (1–8, mặc định 2): số lượt agent của provider đó chạy cùng lúc trên mọi session (02 §5). Hiển thị số lượt đang chạy / đang chờ của từng provider và số lần bị 429 trong 24 giờ để người dùng chỉnh.
- R9. Budget mặc định + trần cho workflow và cho chat: token, lượt agent, phút. Workflow không đặt được vượt trần. Trần áp cho từng session; thêm **trần cây** cho cha `fanout` + mọi con (token, lượt; mặc định 02 §14.2, F11 R7). Token tính theo quy tắc 02 §14.2 (cache đọc tính 10 %); màn hình hiện riêng từng loại token. Khi sửa: mặc định chat ≤ trần session. Trần session: **token** mặc định 2 000 000, nâng được tới trần cứng 10 000 000 (02 §14.2); **phút** luôn có giới hạn (không để trống), trần cứng 240, không nâng được; **lượt** ≤ 200, có cho nâng hay không Owner chưa quyết. Trần cây ≤ trần cây của app và không nhỏ hơn trần một session (token, lượt). Sai → `invalid_input` kèm `budget_over_cap` / `tree_below_session` (T-12-46; phần nâng token tới trần cứng và lõi dùng budget đã lưu: T-12-25).

### 4.4 Settings › Bảo mật
- R10. Hiển thị mức cô lập đang dùng (v1: **Mức A**) với giải thích ngắn: ngăn được gì, không ngăn được gì (README §9), và quy tắc sử dụng. Chưa có lựa chọn mức khác ở v1. Khi engine không dùng được Job Object và phải dừng tiến trình bằng `taskkill` (`isolation.status.treeKill = taskkill`, ADR-006): hiện cảnh báo là dừng session hay thoát app có thể sót tiến trình con, kèm cách xử lý. Trên Linux (ADR-049) màn này hiện cách dừng tiến trình của Linux, không phải cảnh báo.
- R11. Danh sách đường dẫn bảo vệ mặc định (chỉ đọc). Policy của project xem ở màn Projects › tab Bảo mật.
- R12. Nút "Xuất gói chẩn đoán" (01 §11): chọn thư mục (`window.aidev.dialog.pickFolder()`), ô "Kèm transcript" (mặc định tắt; bật → hộp xác nhận) → `diagnostics.export({targetDir, includeTranscripts})`; xong hiện đường dẫn file và dung lượng.
- R12b. **Khoá audit** (ADR-007, F13 R4b), qua bridge desktop `window.aidev.audit` (01 §4), không qua `EngineApi`:
  - Hiện trạng thái (`ok` / `no_safe_storage` / `active_key_lost`), mã khoá đang dùng, ngày tạo, số khoá trong keyring. Không bao giờ hiện vật liệu khoá.
  - Nút **"Xoay khoá audit…"** (hộp xác nhận) → `rotateKey()`; xong đọc lại `state()`.
  - `active_key_lost`: banner trên toàn app (mọi màn) + nút **"Tạo khoá mới"**; hộp xác nhận nói rõ hậu quả (đoạn event cũ chỉ còn kiểm được hash, không kiểm được MAC) và nhận **lý do bắt buộc** (viết tự do, không rỗng sau khi bỏ khoảng trắng, tối đa 500 ký tự; nút xác nhận chỉ bật khi đã nhập) → `resetKey(reason)`. Lý do ghi vào `key_reset.reason` (ADR-007). Không có mã gõ lại; `confirmReset` trên kênh main ⇄ engine chỉ là cờ nội bộ mang lý do này.
  - `no_safe_storage`: chỉ báo lỗi kèm hướng xử lý (không có nút tạo khoá, vì không lưu khoá rõ). Trên Ubuntu, hướng xử lý là cách cài hoặc mở khoá kho khoá, và nói rõ trước khi làm xong thì máy chưa chạy được session và chưa nối được trạm.
  - Command trả `audit_unavailable` (02 §13) → UI mở thẳng mục này.
- R15. **Phạm vi đọc** (02 §7.3): `readScope` cấp app (mặc định `worktree`); project ghi đè ở màn Projects › tab Bảo mật; `readAllow` theo project (chọn thư mục, chỉ đọc). Hiển thị danh sách nhạy cảm built-in (chỉ xem, không tắt). Đổi sang `unrestricted` → hỏi xác nhận, ghi event `settings_changed`.
- R16. `allowUnscopedProviders` theo project: cho phép dùng provider không ép được phạm vi đọc (v1: Codex) khi `readScope: worktree`. Mặc định tắt; bật → hỏi xác nhận kèm giải thích, trong đó nói rõ guard (R17) không có tác dụng với provider này (Owner chốt 2026-12-21).
- R17. **Guard hook**: danh sách guard cấp app (thêm / sửa / xoá / bật-tắt / đổi thứ tự: tên, `match.tools`, lệnh `run`, timeout) + danh sách guard của project (đọc từ `.aidev/guards.yaml` ở commit cấu hình, hợp với bản nhóm, chỉ xem). Nút **"Thử guard"**: chọn tool + nhập input mẫu → hiển thị quyết định của từng tầng (profile → nhạy cảm → readScope → từng guard) và thời gian chạy. Guard chạy chậm > 300 ms → cảnh báo.

### 4.4b Settings › Jev (quyết định — F14)
- R18. Settings › **Jev**:
  - profile endpoint (`TypeSafe trực tiếp` | `AIML API`), tên biến env chứa khoá (mặc định `TYPESAFE_API_KEY`);
  - model ghim: ô nhập tên bản đầy đủ, điền sẵn bản mặc định của profile (`GET /v1/models` chỉ trả alias nên không dùng làm danh sách, F14 R3);
  - timeout (5–30 s, mặc định 15);
  - trần số lần gọi mỗi session (1–1000, mặc định 50).

  Trạng thái kết nối lấy từ `decisions.status()`, không tốn token, không hiện giá trị khoá. Bảng usage Jev theo ngày/tháng (lần gọi, token vào).
- R19. Theo project (màn Projects › tab Agent):
  - `decisions: on | off` (mặc định **off**). Bật → hộp xác nhận nêu rõ *dữ liệu gửi đi* (mô tả task, diff, finding, đã che secret) và *host nhận* (theo profile).
  - `decisions.shadow`: Jev vẫn được hỏi và ghi lại, nhưng mọi quyết định đi theo `on_uncertain`.
  - "Gợi ý workflow bằng Jev" trong hộp thoại Session mới (F02 R10), mặc định tắt. Chỉ có tác dụng khi project bật Jev và không ở chế độ chỉ ghi lại; ở chế độ đó chú thích ghi "Đang chỉ ghi lại nên không gợi ý." / 「記録のみのため、提案は行いません。」. Lưu ở khoá mới `suggestWorkflow`; lựa chọn đã lưu từ bản trước coi là tắt (F02 R10e). Tắt riêng được mà không tắt Jev, ở đây hoặc ngay trong hộp Session mới (F02 R10e). Câu chú thích nói rõ: yêu cầu được gửi khi ngừng gõ, trước khi bấm Bắt đầu, và không gửi khi đang chọn Chat.
- R20. **"Thử câu hỏi"**: ô state + chọn loại câu hỏi + phương án → gửi thật (hỏi xác nhận vì tốn token).
  - Hiển thị xác suất từng phương án, quyết định theo ngưỡng đang đặt, model thực tế, độ trễ, token.
  - Có mẫu sẵn cho từng điểm built-in.
- R21. Danh sách điểm built-in (F14 §4.4): ngưỡng hiện hành (chỉ xem, đổi bằng ADR), tỉ lệ tự quyết / lên người trong 30 ngày, nút mở danh sách quyết định gần đây (`decisions.list`).

### 4.5 Settings › Chung
- R13. Ngôn ngữ giao diện: **Tiếng Việt / 日本語** (mặc định theo ngôn ngữ của hệ điều hành; khác hai ngôn ngữ này → Tiếng Việt), đổi có hiệu lực ngay không cần khởi động lại. Giao diện sáng/tối/theo hệ thống, thông báo OS, "Hiện nhãn dưới icon" của thanh icon (F16 R2, mặc định tắt), "Khi đóng cửa sổ: thu xuống khay / thoát app" (F16 R17, mặc định thu xuống khay).
- R14. Ngôn ngữ giao diện không đổi ngôn ngữ agent trả lời; prompt của workflow tự quyết định (có thể dùng `{{app.locale}}` trong template nếu muốn agent trả lời theo ngôn ngữ giao diện).
- R14b. **Dọn dữ liệu**: dung lượng theo loại (transcript, file phiên SDK, file đính kèm (F18 R19), worktree, cache check); số ngày nén / xoá (F13 R9); nút "Dọn ngay" có xem trước.
- R14c. Settings › Chung có nút mở thư mục giấy phép của các thư viện đi kèm app.

### 4.6 Settings › Trạm (bảng việc nhóm, F17)
- R26. Nối và ngắt trạm: địa chỉ, mã mời, dấu nhận dạng chứng chỉ (F17 R1, R2, R2b), trạng thái nối và phiên bản. Khi đã nối: mức nhận việc 0 / 1, giờ chạy, số việc cùng lúc, trần token trong ngày (F17 R12, R13). Đều là giá trị của máy này; trạm và người khác không đổi được. Khoá của máy không bao giờ hiện. Ghép project với trạm làm ở màn Projects › Tổng quan (R23), vì là giá trị theo project.

## 5. Giao diện
Màn **Projects**:
```
┌ Projects        [+]┬─ web-shop ──────────────────────────────────────────────────────────────┐
│ ▸ web-shop       ⚠ │ Tổng quan      │ ⚠ Cần tin cậy lại: lệnh check `unit` đã đổi            │
│   2 chạy · 1 chờ   │ Checks         │   (commit 3f2a1c9 của an.nguyen)      [Xem và tin cậy] │
│ ▸ api-server       │ Workflows      │ Remote   origin · base mặc định main                   │
│                    │ Memory         │ Base     origin/main @ 9c1e2d4 · fetch 2 phút trước    │
│                    │ Agent          │ Danh tính  Lê Bá Mùi <…> · namespace aidev/mui/        │
│                    │ Bảo mật        │ Ràng buộc nhóm  Jev: cấm · provider: claude            │
│                    │ Ràng buộc nhóm │                                                        │
│                    │ Repo lớn       │                                                        │
└────────────────────┴────────────────┴────────────────────────────────────────────────────────┘
```
Màn **Settings**: danh mục trái (Chung · Agent · Jev · Giới hạn · Bảo mật · Trạm), nội dung phải.

Settings: phần giải thích dài và danh sách chỉ xem mặc định thu gọn, luôn hiện tiêu đề và một dòng tóm tắt: Bảo mật (mức cô lập, danh sách nhạy cảm, đường dẫn bảo vệ, Thử guard), Jev (Thử câu hỏi, Điểm built-in, các ô ít dùng) (R10, R11, R15, R17, R18). Cảnh báo dừng tiến trình bằng cách dự phòng (R10) luôn hiện, không thu gọn.

Nhóm **Chung** của Settings (ngôn ngữ, theme, nhãn icon, hành vi đóng cửa sổ, thông báo — R13) lưu ngay khi đổi: chỉ là tuỳ chọn giao diện, không ảnh hưởng session. Các nhóm còn lại (cả hai màn): lưu khi bấm "Lưu" của từng nhóm; hiện "áp dụng cho session mới".

## 6. Dữ liệu và API
- Bảng `projects`, `settings`. Query `projects.list`, `projects.health({projectId?})` (badge R22, dùng chung với F01, F16; cả hai trả `trust.state`), `project.trustInfo({projectId})` (R2, R2b). Command `project.register / update / remove / fetch`, `project.trust({projectId, configSha, commandsHash})` (lệch → `conflict`, R2), query `workflow.trustInfo` và command `workflow.trust` (R2d), `diagnostics.export({targetDir, includeTranscripts?: false})` → `{path, bytes}` (R12; thư mục không ghi được → `invalid_input`), `settings.update` (schema `.strict()`, giới hạn giá trị); query `settings.get` (toàn bộ cài đặt app, đã bỏ giá trị bí mật; kèm `agentDefaults` chỉ đọc và `agentRoleSources`, R6); command `agent.testModel({provider, model})` (R6 "Kiểm tra model…", tốn token — UI hỏi xác nhận trước, AC-12-33); command `role.save / role.remove` (vai trò cấp app); dọn dẹp (R3d, F10 R9): command `project.cleanupWorktrees({projectId, olderThanDays, dryRun})`, query `project.remoteBranches({projectId, olderThanDays?})` (chỉ `aidev/<user>/*` của dev, kèm trạng thái PR; chỉ trả branch được chọn xoá theo F10 R9: PR merged / closed, hoặc không PR và session kết thúc quá `olderThanDays` ngày, mặc định 30; branch bài học chỉ khi PR merged), command `project.deleteRemoteBranches({projectId, branches, expectedShas?, olderThanDays?})` (ngoài namespace → từ chối; engine kiểm lại điều kiện R9; `expectedShas` = sha đã hiện cho dev, remote đã tiến → `failed: branch_moved`, không xoá); query `memory.config({projectId})` (tab Memory, R3b: cấu hình memory đã gộp, `.aidev/memory.yaml`, ghi đè trên máy, cỡ `CLAUDE.md` / `AGENTS.md` ở commit cấu hình, không trả nội dung); query `roles.list({projectId?})` (app + project, có nhãn nguồn), `providers.status`, `agents.resolve({projectId})`, `isolation.status`, `decisions.status`, `decisions.list`; command `decision.test`.
- `project.config` trả `policy` đang áp và `problems`: lỗi của ba file ràng buộc, mỗi lỗi kèm file, bản và lý do; rỗng = đọc được hết (T-12-81).
- `project.config` trả thêm `configFiles` (không bắt buộc): mỗi file ở mỗi nguồn một mục, gồm tên file đang dùng, tên file bị bỏ nếu có, và nguồn: commit cấu hình hoặc bản nhóm. Bản nhóm chỉ có mục cho ba file ràng buộc (`project`, `policy`, `guards`), vì các file khác app chỉ đọc ở commit cấu hình (02 §3.9).

## 7. Tiêu chí chấp nhận
**Theo phase** (trace-check strict theo phase, 03 §2): Phase 1: AC 01, 04, 06, 08, 09, 10, 30, 33, 35–42; một phần AC 31 (thêm được, 2 cảnh báo, badge, tạo chat được — chặn workflow ghi file Phase 2). Phase 2: AC 02, 03, 05, 07, 11–21, 23–29, 31 (đủ), 32, 34. Phase 3: AC 22, 43–45.

- AC-12-01: Thêm thư mục con của repo (không phải gốc) → lỗi "không phải thư mục gốc repo", hiện đường dẫn gốc đúng.
- AC-12-02: Project chưa bấm "Tin cậy" → không tạo được session có bước `check`.
- AC-12-03: Đổi reviewer mặc định → session tạo sau dùng giá trị mới; session đang chạy không đổi.
- AC-12-04: `settings.update` với key lạ → `invalid_input`.
- AC-12-05: `maxParallel: 0` hoặc `9` → bị từ chối.
- AC-12-06: Trạng thái đăng nhập không bao giờ trả giá trị key (test với env có key giả).
- AC-12-07: Workflow đặt budget vượt trần → lỗi validate khi tạo session.
- AC-12-08: `agents.resolve` cho kết quả giống snapshot của session mới tạo (cùng đầu vào).
- AC-12-09: Chọn 日本語 → mọi màn hình hiển thị tiếng Nhật ngay; CI kiểm tra `ja.json` và `vi.json` có đủ mọi khoá đang dùng.
- AC-12-10: Ô chọn implementer không liệt kê Codex (registry: `write: false`).
- AC-12-11: Đổi `readScope` sang `unrestricted` → có hộp xác nhận, event `settings_changed` ghi giá trị cũ và mới.
- AC-12-12: "Thử guard" với `Read C:\Users\<user>\.ssh\id_rsa` → tầng "nhạy cảm" deny, các guard sau không chạy.
- AC-12-13: Guard project trong `.aidev/guards.yaml` hay `guards.yml` chưa commit → không có hiệu lực, Settings hiển thị cảnh báo "chưa commit".
- AC-12-14: Không có biến `TYPESAFE_API_KEY` → Settings › Jev hiện "chưa có khoá" kèm hướng dẫn; có khoá sai → "khoá sai" (từ 401 của `GET /v1/models`); không lần kiểm tra nào tốn token.
- AC-12-15: Bật `decisions` cho project → có hộp xác nhận nêu host nhận dữ liệu; event `settings_changed` ghi giá trị cũ/mới.
- AC-12-16: `decisions.shadow: on` → session gọi Jev (có bản ghi) nhưng mọi `decide` đi theo `on_uncertain`.
- AC-12-17: Giá trị khoá Jev không xuất hiện trong DB, log, gói chẩn đoán, env của process agent (test với khoá giả).
- AC-12-18: Không đăng nhập Codex → Settings › Agent hiện `codex` trong chuỗi reviewer với trạng thái "chưa đăng nhập", và `agents.resolve` chọn model Claude kế tiếp khác model của implementer.
- AC-12-19: Đặt chuỗi reviewer rỗng hoặc toàn mục không dùng được → Settings cảnh báo ngay; tạo session có bước review → lỗi `validation_failed` chỉ rõ vai trò.
- AC-12-20: Tạo vai trò `tester` (base `implementer`, chuỗi rỗng) → `agents.resolve` cho `tester` cùng kết quả với `implementer`; ô chọn agent của `tester` không có Codex.
- AC-12-21: `.aidev/roles.yaml` khai báo lại `security-reviewer` của app với `base: implementer` → lỗi cấu hình hiển thị ở Settings và khi tạo session (không đổi được `base`); khai báo `chain` khác, giữ base → dùng chuỗi của project.
- AC-12-22: Workflow có bước `review` dùng `role: tester` (base `implementer`) → lỗi validate 02 §3.8 quy tắc 8.
- AC-12-23: Sửa chuỗi của vai trò tuỳ chỉnh khi session đang chạy dùng nó → session đó vẫn theo snapshot cũ.
- AC-12-24: `maxConcurrent` của claude = 2, 4 session cùng tới bước agent Claude → không lúc nào quá 2 lượt Claude chạy; 2 lượt còn lại hiện "Chờ lượt claude" và chạy theo thứ tự tới. `provider-fake` trả 429 kèm `retryAfterMs: 5000` → bước chờ 5 s rồi chạy lại, không `failed`, có event `agent_rate_limited`.
- AC-12-25 (INV-21): Đồng đội commit đổi `run` của check `unit` lên `origin/main`; dev fetch → project "cần tin cậy lại", tạo session lỗi `trust_required`, màn tin cậy lại hiện lệnh cũ/mới + tác giả; tin cậy xong → tạo được, có event `trust_granted`.
- AC-12-26: `origin/main` có `.aidev/project.yaml` với `restrict.decisions: deny` → ô bật Jev bị khoá, nhãn "nhóm quy định"; branch local xoá file đó → ràng buộc vẫn áp (hợp với bản nhóm).
- AC-12-27: `requires: ">=99.0"` → banner cần cập nhật, không tạo được session cho project; project khác không bị ảnh hưởng.
- AC-12-28: `restrict.providers: [claude]` → `agents.resolve` bỏ qua `codex/*` với lý do `team_restricted`.
- AC-12-29: Ghi đè chuỗi reviewer ở Projects › web-shop › Agent → Settings › Agent hiện chú thích "web-shop đang ghi đè"; Settings không có ô sửa giá trị theo project nào.
- AC-12-30: Bấm ⚠ trên thư mục project trong cây session → màn Projects mở đúng project, đúng tab chứa lý do ⚠ đầu tiên.
- AC-12-31: Thêm repo không có `user.email` và không có remote `origin` → thêm được, kèm 2 cảnh báo; project có badge "thiếu danh tính"; tạo session workflow có bước ghi file → bị chặn có lý do (F02 R7); tạo chat → được.
- AC-12-32: Namespace `<user>` nhập `Lê Bá Mùi` → gợi ý slug `le-ba-mui`; nhập chuỗi > 20 ký tự hoặc có `/`, khoảng trắng → lỗi tại trường, không lưu.
- AC-12-33: "Kiểm tra model…" với model nhập tay → hộp xác nhận "lần kiểm tra này tốn token" trước khi gọi; huỷ → không có lượt gọi nào.
- AC-12-34: Dọn dữ liệu: "Dọn ngay" hiện xem trước số mục và dung lượng theo loại; xác nhận → xoá đúng các mục đó, có event `data_cleanup`; session đã ghim không nằm trong danh sách.
- AC-12-35: Settings › Bảo mật › "Xoay khoá audit…" → xác nhận → có event `key_rotated`; `state()` hiện mã khoá mới, `keyCount` tăng 1.
- AC-12-36: Với khoá thử nghiệm đã biết (`AIDEV_AUDIT_KEY_HEX`, chỉ test), kết quả `window.aidev.audit.state()` và mọi message main → renderer trong cả phiên test không chứa vật liệu khoá (quét dạng hex và base64).
- AC-12-37: Thêm project, bấm "Để sau" → project có badge "chưa tin cậy" (`trust.state = untrusted`); tab Tổng quan › "Tin cậy" mở lại màn R2 với đúng danh sách lệnh của `project.trustInfo`; bấm Tin cậy → `trusted`, có event `trust_granted`.
- AC-12-38: Lệnh trong `.aidev/` đổi giữa lúc mở màn tin cậy và lúc bấm → `project.trust` trả `conflict`, `commandsHash` cũ không bị ghi đè, UI tải lại danh sách lệnh mới.
- AC-12-39: Với secret thử nghiệm đã biết (API key trong env, file `.env` trong project, khoá audit `AIDEV_AUDIT_KEY_HEX`, token trong cấu hình) → `diagnostics.export` có và không có transcript đều cho file zip không chứa các giá trị đó (quét nguyên văn, hex, base64) và không chứa file mã nguồn nào của project; thư mục đích không ghi được → `invalid_input`.
- AC-12-40: Settings › Agent: vai trò đã sửa hiện nhãn "đã sửa" và nút "Điền lại mặc định"; bấm → khung sửa hiện chuỗi trùng `agentDefaults`, chưa gửi command nào; bấm "Lưu" → nhãn chuyển "mặc định", vai trò khác không đổi; bấm "Hoàn tác" thay vì "Lưu" → về chuỗi đã sửa.
- AC-12-41: Giao diện 日本語 → hướng dẫn đăng nhập provider hiện bằng tiếng Nhật (từ `loginHintKey`), lệnh `loginCommand` hiện nguyên văn kèm nút sao chép; không có điều khiển nào chạy lệnh đó.
- AC-12-42: Khoá `active_key_lost`, mở hộp "Tạo khoá mới": lý do rỗng hoặc chỉ có khoảng trắng → nút xác nhận tắt; ô lý do không nhận quá 500 ký tự; nhập lý do rồi xác nhận → event `key_reset` có `reason` đúng chuỗi đã nhập (bỏ khoảng trắng đầu cuối).
- AC-12-43: Sửa tab Memory của một project, chưa lưu, qua tab Checks rồi qua màn Audit và quay lại → không có hộp hỏi, tab Memory có dấu "chưa lưu", nội dung đang sửa còn nguyên. Thoát app khi còn bản nháp → có hộp hỏi; chọn "Ở lại" → app không thoát, bản nháp còn.
- AC-12-44: `readScope` cấp app là `worktree`, Codex đã đăng nhập → thẻ Codex có dòng lý do; dòng `codex / default` ở reviewer, planner, assistant ghi bị chặn bởi phạm vi đọc bằng màu cảnh báo. Codex chưa đăng nhập → màu lỗi. Đổi `readScope` sang `unrestricted` → dòng lý do trên thẻ mất; các dòng `codex / default` vẫn ở trong chuỗi và chuyển sang dùng được.
- AC-12-45: Điền lại mặc định, sửa thêm một dòng rồi Lưu → vai trò vẫn là "đã sửa" với đúng chuỗi vừa lưu.
- AC-12-46: `.aidev/roles.yaml` khai `db-reviewer` có `instructions: roles/db-reviewer.md`; workflow tự viết có một bước `agent` và một bước `review` dùng vai trò này → cả hai nhận đúng nội dung file trong phần chỉ dẫn hệ thống, một lần. Bước dùng vai trò khác không nhận.
- AC-12-47: Cùng vai trò, chuỗi là `[claude/…, codex/…]`, Claude hết hạn mức → lượt chạy bằng Codex nhận cùng nội dung.
- AC-12-48 (INV-21): File hướng dẫn chưa tin cậy, hoặc đồng đội vừa đổi trên `origin/main` → tạo session lỗi `trust_required`, màn tin cậy hiện toàn văn file; tin cậy xong → tạo được. Đúng với cả workflow `source: user` gọi vai trò đó, kể cả vừa bấm Lưu trong editor. Hai project có `roles/db-reviewer.md` khác nội dung, cùng dùng một workflow của người dùng → mỗi project tin cậy một lần, chạy qua lại không bị hỏi lại.
- AC-12-49: `instructions` là đường dẫn tuyệt đối, có `..`, nằm ngoài `.aidev/roles/`, hay không phải `.md` → lỗi cấu hình nêu đúng mục, vai trò khác trong file vẫn dùng được; workflow dùng vai trò khai sai → không tạo được session, kể cả khi Settings có vai trò cùng id. Cả `roles.yaml` không đọc được → workflow dùng vai trò tuỳ chỉnh không tạo được session, workflow chỉ dùng vai trò gốc vẫn tạo được. File không có hoặc quá 64 KB → nút Tin cậy tắt kèm lý do.
- AC-12-50: Vai trò `base: reviewer` có file ghi "hãy sửa file" → bước vẫn chỉ đọc; `profile` và danh sách tool giống hệt khi không có file.
- AC-12-51 (INV-04): Sửa file hướng dẫn khi session đang chạy, rồi dừng và chạy tiếp → session vẫn dùng nội dung cũ.
- AC-12-52: File có `{{session.title}}` và dòng bắt đầu bằng `/plan` → agent nhận nguyên văn, không thay chữ, không chạy lệnh.
- AC-12-53: Vai trò không khai `instructions` → prompt và snapshot giống hệt trước khi có mục này.
- AC-12-54 (R2, INV-21, Phase 3): Repo chỉ có `.aidev/guards.yml` → guard có hiệu lực như `guards.yaml`, lệnh của nó phải được tin cậy trước khi chạy, tab Bảo mật ghi `guards.yml`. Có cả hai đuôi → dùng `guards.yaml`, tab Bảo mật nêu tên hai file; `guards.yaml` hỏng → báo lỗi của nó, không dùng `guards.yml`. Đã tin cậy rồi đổi tên `guards.yaml` thành `guards.yml`, lệnh y nguyên → phải tin cậy lại một lần. Bản nhóm đặt `guards.yml`, commit cấu hình đặt `guards.yaml` → guard của cả hai bản đều áp. Bản nhóm có cả hai đuôi mà commit cấu hình không có → tab Bảo mật vẫn nêu tên hai file, kèm chữ bản nhóm. Năm file còn lại cùng luật.
- AC-12-55 (F08 R16, Phase 3): Thư mục repo đã có `.aidev/checks.yml` → "Lưu vào thư mục repo" từ chối, nêu tên `checks.yml`, không tạo `checks.yaml`.

## 8. Câu hỏi mở
- (Để sau) Mức cô lập theo từng project: phase 5, khi có mức B/C.
- (Đã chốt khi duyệt) Thuật ngữ tiếng Nhật: chuyển thành việc của phase 1 — tạo `docs/glossary.md` (VI / JA / EN); một người dùng tiếng Nhật do Owner chỉ định duyệt bảng này trước buổi demo phase 1.
