# F10 — Workspace git, commit, PR
Trạng thái: approved (Owner duyệt 2026-12-09, gồm G2 theo ADR-006; §6 thêm `sessions.workspace_pin_json` (base chốt lúc tạo session, R1), `workspace_json` chỉ ghi khi worktree đã tạo (T-10-08), Owner chốt 2026-12-18, duyệt khi merge PR #275; R6 viết lại, thêm R6b–R6e, AC-10-20 đến AC-10-26 và dòng Theo phase (tạo PR cho host ngoài GitHub): **bản nháp, chờ Owner duyệt**)   Phase: 2   Liên quan: INV-06, INV-19, INV-21, 02 §3.9, §14.1, 01 §6.2 (L4), spike S6

## 1. Mục tiêu
Mỗi session làm việc trong worktree riêng; commit có kiểm soát; push đúng commit đã kiểm, không chạy hook do agent cài; tạo PR.

## 2. Phạm vi
- Trong: tạo/dọn worktree, step `git.commit`, step `git.pr`, fork session từ commit, mở thư mục worktree.
- Ngoài: merge PR, theo dõi trạng thái PR, rebase tự động lên base mới; app tự gọi API của GitLab, Bitbucket, Backlog… (host ngoài GitHub tạo PR bằng lệnh của project, R6e).

## 3. User story
- Là người dùng, tôi muốn branch `aidev/<user>/<seq>-<tiêu đề>` có commit rõ ràng và PR trỏ đúng base.
- Là người dùng chạy nhiều session trên cùng repo, tôi muốn chúng không làm hỏng `.git` của nhau và được báo trước khi PR của tôi sẽ xung đột với thay đổi đã vào base.
- Là một trong nhiều dev cùng làm trên một repo lớn (mỗi người một bản aidev), tôi muốn branch của tôi không đè branch của người khác, session bắt đầu từ base mới nhất của nhóm, và commit ghi đúng tên tôi.
- Là người dùng, tôi muốn fork một session đã xong để thử hướng khác từ commit cuối.
- Là nhóm để code ở GitLab tự dựng (hoặc host khác GitHub), tôi muốn session vẫn kết thúc bằng một PR / merge request có đủ tiêu đề và mục nguồn gốc, không phải viết lại bằng tay.

## 4. Hành vi
- R1. **Tạo worktree**: lúc tạo session, fetch (gộp 60 s, R1c) và chốt `baseSha`, `baseBranch`, `baseRef`, `fetchedAt`, cùng lúc băm snapshot (02 §3.9, §3.10); khi session chuyển `running` lần đầu, tạo worktree `<AIDEV_HOME>/worktrees/<sessionId>` từ đúng `baseSha` đã chốt, branch `aidev/<user>/<seq>-<slug>`.
  - **Base**: mặc định `origin/<baseBranch>` ngay sau khi fetch (R1c), **không** lấy HEAD local — `main` local của dev thường cũ hơn của nhóm. `baseBranch` lấy từ tham số `base` của session, không có thì từ branch base mặc định của project (F12 R3).
  - Dev chọn "base local" trong hộp thoại Session mới (F02 R7) hoặc repo không có remote → HEAD của branch base local.
  - Commit base cũng là **commit cấu hình** của session (02 §3.9).
  - `<user>`: namespace của dev, lấy theo thứ tự: login `gh` (nếu đã đăng nhập) → phần trước `@` của `user.email` của repo. Slug hoá như `slug` bên dưới, tối đa 20 ký tự. Hiện và đổi được ở màn Projects › Tổng quan (F12 R3c). Không xác định được → lỗi cấu hình khi tạo session.
  - `slug` lấy từ tiêu đề session: bỏ dấu tiếng Việt (`đ` → `d`), chữ thường, ký tự ngoài `[a-z0-9]` thành `-`, gộp `-` liền nhau, tối đa 40 ký tự. Tiêu đề không còn ký tự nào (ví dụ toàn tiếng Nhật) → dùng `id` của workflow.
  - `seq` chỉ duy nhất **trên máy này**. Trước khi tạo branch: kiểm tra trùng ở local **và** trên remote (`git ls-remote --heads origin <branch>`, gộp với fetch R1c). Trùng (DB bị xoá, cùng người dùng hai máy) → thêm hậu tố `-2`, `-3`…
- R1c. **Fetch**: chỉ branch base, `git fetch --no-tags origin +refs/heads/<baseBranch>:refs/remotes/origin/<baseBranch>`, timeout 120 s, trong khoá repo (02 §14.1).
  - **Gộp fetch**: các session cùng repo + cùng `baseBranch` bắt đầu trong vòng 60 s dùng chung một lần fetch.
  - Fetch lỗi (mất mạng, hết thời gian) → dùng `origin/<baseBranch>` đã có, session vẫn chạy, header F03 và thẻ duyệt hiện "base có thể cũ (fetch lần cuối lúc …)". Chưa từng fetch được → lỗi `workspace_error`, gợi ý chọn base local.
- R1d. **Repo lớn**:
  - Project khai báo `sparse` (danh sách thư mục, cone mode, F12 R3d) → `worktree add --no-checkout` + `sparse-checkout set` + checkout. Agent và check chỉ thấy phần đã checkout; UI ghi rõ điều này. Sparse-checkout trong worktree làm git bật `extensions.worktreeConfig=true` trong config **chung** của repo của dev — git rất cũ (< 2.20) hoặc một số thư viện git (libgit2, JGit bản cũ) có thể không mở được repo đó; F12 cảnh báo khi bật `sparse` *(spike S6)*.
  - Thời gian tạo worktree và dung lượng mỗi worktree được ghi lại, hiện ở F12 để dev chỉnh `maxPerProject` và dọn dẹp.
- R1e. **Git LFS và submodule**:
  - Commit base có `.gitattributes` chứa `filter=lfs` → bắt buộc có `git lfs` (thiếu → lỗi cấu hình khi tạo session). Checkout dùng filter LFS bình thường (filter không phụ thuộc `core.hooksPath`).
  - Có `.gitmodules` → `git submodule update --init --recursive` khi chuẩn bị worktree (trong khoá repo, có timeout). Agent đổi con trỏ submodule → vi phạm policy (02 §8).
- R1b. **Nhiều session trên một repo**: mọi lệnh git ghi vào phần dùng chung của repo đi qua khoá repo của engine, chạy với `gc.auto=0`; gặp `.lock` của process ngoài → thử lại rồi `failed: workspace_error`, không tự xoá (02 §14.1, INV-19).
- R2. Mọi lệnh git của engine chạy với `-c core.hooksPath=<thư mục rỗng của app>` (cùng `gc.auto=0`, `maintenance.auto=false`; ADR-006): hook của repo / do agent cài không chạy trong các lệnh git của engine. **Không** ghi vào config của worktree, vì config theo worktree buộc bật `extensions.worktreeConfig` trong config chung của repo *(spike S6)*.
- R3. Mọi lệnh git: `execFile` (không shell), env sạch (bỏ `GIT_*` chuyển hướng), không tương tác, timeout, đường dẫn executable `git` đã resolve tuyệt đối (không lấy từ cwd).
- R4. **`git.commit`**: `git add -A` + commit (`--no-verify`, không gpg trừ khi project bật), message theo template.
  - **Danh tính**: luôn là `user.name` / `user.email` của dev (cấu hình của repo, rồi global). Thiếu → lỗi cấu hình khi tạo session (F12 R1 kiểm trước), **không** có danh tính dự phòng kiểu `aidev@localhost`.
  - **Trailer** cho mỗi commit: `Aidev-Session: <sessionId>`, `Aidev-Workflow: <workflowId>@<8 ký tự đầu hash snapshot>`, `AI-Agent: <provider>/<model>` (một dòng cho mỗi agent đã ghi file trong commit đó). Commit memory thêm `Aidev-Memory-Approval` (F15 R39).
  - Không có thay đổi → step `passed` với `output.empty = true`. Kiểm tra `baseSha` vẫn là tổ tiên của HEAD (agent không rebase/reset được lịch sử) → nếu không: `failed: workspace_error`.
- R5. **`git.pr`**: kiểm tra HEAD == `checkedSha` đã qua policy (INV-06); push **đúng sha** bằng refspec `<sha>:refs/heads/<branch>` với `-c core.hooksPath=<rỗng>`, env sạch (chỉ biến xác thực git cần thiết); xác nhận remote ref == sha sau khi push.
  - Repo có LFS → trước khi push ref, engine chạy `git lfs push origin <sha>` (hook `pre-push` của LFS không chạy vì `core.hooksPath` rỗng). Lỗi → không push ref, `failed: workspace_error`. Thứ tự này bắt buộc: push ref trước rồi mới `lfs push` thì lệnh im lặng không đẩy gì (exit 0) *(spike S6)*. Remote thiếu object → khôi phục bằng `git lfs push --object-id origin <oid>…`.
  - Remote từ chối vì non-fast-forward (branch đã có người khác đẩy) → **không bao giờ** force; `failed: workspace_error` kèm gợi ý.
- R5b. **Kiểm tra base đã đổi** (chỉ cảnh báo, không chặn, không rebase):
  - Chạy khi tạo approval có `show: [diff]` (F09 R13) và lại ngay trước khi push ở `git.pr`.
  - `fetch` branch base (có remote) hoặc đọc branch base local (không có remote). Base vẫn là `baseSha` → không làm gì.
  - Base đã tiến → `git merge-tree --write-tree <base mới> <checkedSha>` (không đụng worktree), ra `baseStatus = {aheadBy, conflicts: [file]}`.
  - Có xung đột → event `base_conflict {aheadBy, files}`. `git.pr` vẫn push và tạo PR; body PR có mục "Xung đột với base" liệt kê file.
- R6. **Tạo PR**: sau khi push, thử lần lượt và dừng ở cách đầu tiên thành công. Cách nào lỗi cũng **không** làm fail bước (nhánh đã ở trên remote).
  1. Project khai báo `pr.create` (R6e) → chạy lệnh đó; không thử `gh`.
  2. Không khai báo `pr.create`, loại host (R6b) là `github` hoặc `auto`, có `gh` đã đăng nhập → `gh pr create --base <baseBranch> --head <branch>` (body qua stdin) và label `aidev` nếu repo đã có label đó (không tự tạo label). Base không có trên remote → bỏ `--base`.
  3. Còn lại → link mở trang tạo PR của host (R6c), kết quả `compare`.
  - Không có remote → không push, kết quả `local` (đường dẫn branch).
  - **Mục nguồn gốc** trong body: phiên bản aidev, workflow + hash snapshot, provider/model từng vai trò, kết quả từng check (`checkedSha`), verdict review, các lần policy override và finding bị bỏ qua **kèm lý do**, quyết định Jev đã dùng, commit memory. Người review và CI (`aidev-cli verify`, 01 §6) đọc được mà không cần app.
  - Tiêu đề và body là một, không phụ thuộc cách tạo: `gh`, lệnh của project và bản để sao chép (R6d) nhận cùng nội dung.
- R6b. **Loại host**: khoá `pr.host` trong `.aidev/project.yaml` (đọc ở commit cấu hình, 02 §3.9), một trong `auto` (mặc định) · `github` · `gitlab` · `bitbucket` · `other`.
  - `auto` giữ cách đoán hiện có theo tên host của remote: có nhãn `gitlab` → GitLab, `bitbucket.org` → Bitbucket Cloud, còn lại → GitHub. Project không khai báo gì thì hành vi không đổi.
  - Nhóm dùng host tự dựng có tên miền riêng khai báo đúng loại để link không bị đoán sai.
  - Giá trị lạ → `config_error` khi tạo session, như các file `.aidev/` khác.
- R6c. **Link mở trang tạo PR** theo loại host, tên branch và base được mã hoá URL:
  - `github`: `<web>/compare/<base>...<branch>?expand=1`;
  - `gitlab`: `<web>/-/merge_requests/new` với `merge_request[source_branch]`, `merge_request[target_branch]`;
  - `bitbucket`: `<web>/pull-requests/new?source=<branch>&dest=<base>`;
  - `other`: mẫu `pr.new_url` của project với ba chỗ thế `{web}`, `{base}`, `{branch}`; mẫu phải bắt đầu bằng `{web}` hoặc `https://`. Không có mẫu → kết quả `compare` không có `url` (branch đã ở trên remote, người dùng tự mở trang của host).
  - `<web>` suy từ URL của `origin` (https hoặc ssh), đã bỏ thông tin đăng nhập. Không suy được → kết quả `compare` không có `url`.
  - Link không chứa tiêu đề hay body (không đưa nội dung session vào URL).
- R6d. **Giữ nội dung PR**: kết quả khác `pr` → tiêu đề và body đã dựng được lưu ở output của bước (§6) và hiện ở header session với hai nút "Sao chép tiêu đề", "Sao chép nội dung" cạnh link (§5). Người dùng dán vào trang tạo PR của host; mục nguồn gốc không bị mất khi không có `gh`.
- R6e. **Lệnh tạo PR của project**: `pr.create: "<lệnh>"` trong `.aidev/project.yaml`, cho host có công cụ dòng lệnh riêng (ví dụ `glab` của GitLab).
  - Là lệnh chạy trên máy dev nên thuộc tập lệnh phải tin cậy (INV-21): hiện ở màn tin cậy project cùng lệnh check / guard (F12 R2), đổi nội dung → "cần tin cậy lại" (F12 R2b). Ngay trước khi chạy, engine so với tập đã tin cậy trong snapshot của session; không khớp → không chạy, đi tiếp cách 3 của R6, lý do `untrusted_command`.
  - Chạy qua `adapters/process` như lệnh check (02 §6.3: shell của hệ điều hành, executable resolve tuyệt đối, env allowlist, Job Object riêng, kill cả cây), cwd = worktree của session, timeout 120 s.
  - Dữ liệu vào chỉ qua biến môi trường, **không** ghép vào chuỗi lệnh: `AIDEV_PR_BRANCH`, `AIDEV_PR_BASE`, `AIDEV_PR_TITLE`, `AIDEV_PR_BODY_FILE` (file UTF-8 ngoài worktree, xoá sau khi lệnh kết thúc). Tiêu đề do người dùng hoặc agent đặt nên không được thành một phần của lệnh.
  - Thành công = exit 0 **và** dòng cuối khác rỗng của stdout là một URL `https://` → kết quả `pr` với URL đó. Chạy lại bước khi PR đã có: lệnh của project tự trả URL của PR đang mở (app không biết API của host).
  - Exit khác 0, không có URL, timeout, không chạy được → đi tiếp cách 3 của R6. Event `pr_created` ghi `via` và `fallbackReason` (§6); 2 KB cuối của stderr (đã che secret) lưu ở output của bước để người dùng biết vì sao.
  - Đăng nhập là việc của công cụ đó (app không giữ token của host, không truyền biến secret). Label, người review, bản nháp… do lệnh của project tự đặt.
- R7. Chỉ push lên `refs/heads/aidev/<user>/…` của **chính dev** (kiểm trong adapter, test riêng); không bao giờ push lên `main`/`master`/`develop`, branch ngoài namespace của mình, hay force push.
- R8. **Fork**: session mới (cùng workflow hoặc workflow khác) với base = commit cuối của session nguồn; nguồn phải ở trạng thái cuối.
- R9. **Dọn dẹp**: session kết thúc giữ worktree; màn Projects › Repo lớn có "Dọn worktree của session đã kết thúc > N ngày" (F12 R3d) (hỏi xác nhận, không xoá branch đã push).
  - **Dọn branch trên remote**: liệt kê `aidev/<user>/*` của chính dev có PR đã merge/đóng (qua `gh`) hoặc không có PR và session kết thúc > N ngày → dev chọn rồi xoá (hỏi xác nhận). Không bao giờ liệt kê hay xoá branch ngoài namespace của mình.
- R10. Đường dẫn: dùng `realpath.native` (Windows 8.3), hỗ trợ khoảng trắng/Unicode (bài học PoC).

## 5. Giao diện
- Header F03: tên branch (copy được), nút "Mở thư mục".
- Kết quả PR: link (chỉ hiện dạng link khi là `https://`), hoặc text compare/local.
- Kết quả `compare` (R6d): cạnh link có "Sao chép tiêu đề" và "Sao chép nội dung"; không có link → dòng "Branch đã push, mở trang tạo PR của host" kèm hai nút đó. Lệnh của project lỗi → thêm dòng lý do, bấm xem được phần cuối stderr.
- Projects › tab Tổng quan (F12 R23): dòng "Tạo PR" ghi loại host đang áp và cách tạo (`gh` / lệnh của project / chỉ có link), chỉ xem.

## 6. Dữ liệu và API
- `sessions` thêm `workspace_pin_json = {user, baseSha, baseBranch, baseRef, fetchedAt?, fetchStale?, lfs, submodules, sparse?, projectBase}` (`WorkspacePinSchema`): phần chốt lúc tạo session (R1: base sau fetch, namespace, `git lfs`), ghi cùng transaction tạo session; khi session `running` lần đầu, worktree tạo từ đúng `baseSha` này.
- `sessions` thêm `workspace_json = {path, branch, baseSha, baseBranch, baseRef: 'origin/<b>' | '<b>', fetchedAt?, teamConfigSha?, sparse?, lfs, submodules}`, chỉ ghi khi worktree đã tạo (có `workspace_json` nghĩa là có worktree); `step_runs.output_json` của `git.pr` = `{kind: pr|compare|local, url?, pushedSha, baseStatus?, via?: gh|command|link, title?, body?, fallbackReason?, commandStderrTail?}`; `title` / `body` chỉ có khi `kind` là `compare` (R6d), `fallbackReason` (`gh_failed` · `command_failed` · `command_no_url` · `command_timeout` · `untrusted_command`) và `commandStderrTail` chỉ có khi một cách tạo PR đã thử mà lỗi (R6, R6e). Dữ liệu cũ không có các khoá mới vẫn đọc được.
- `.aidev/project.yaml` thêm khối `pr` (02 §12.1): `pr: { host?: auto|github|gitlab|bitbucket|other, new_url?: "<mẫu>", create?: "<lệnh>" }`. Khác `restrict`, khối này không phải ràng buộc: lấy **nguyên** ở commit cấu hình của session, không hợp với bản nhóm. `pr.create` vào tập lệnh của `commandsHash` (F12 R2).
- Event `pr_created` thêm `via?`, `fallbackReason?`.
- Interface `Workspace` trong `kernel`; cài đặt ở `adapters/git`.

## 7. Tiêu chí chấp nhận
- AC-10-01: Agent tạo `.git/hooks/pre-push` trong repo chính (giả lập) → push của engine không chạy hook đó.
- AC-10-02: Sau khi check pass, HEAD bị đổi (commit mới) → `git.pr` không push (INV-06).
- AC-10-03: Remote ref sau push trùng `pushedSha`.
- AC-10-04: Agent chạy `git reset --hard <base~1>` → `git.commit` kế tiếp `failed: workspace_error`.
- AC-10-05: Repo tại đường dẫn có khoảng trắng + Unicode + TEMP dạng 8.3 trên Windows → tạo worktree, commit, push (remote local) thành công.
- AC-10-06: Không có remote → kết quả `local`, không lỗi.
- AC-10-07: Adapter từ chối push tới `main` kể cả khi được gọi trực tiếp.
- AC-10-08: Fork session đã PR → session mới có base = `pushedSha` của nguồn.
- AC-10-09 (INV-19): 4 session cùng bắt đầu trên một repo, mỗi session commit 5 lần rồi push lên remote local → 4 worktree, 4 branch, không lỗi `.lock`, `git fsck` sạch. Chạy lặp 20 lần.
- AC-10-10: Session tiêu đề "Thêm validate email", `seq` 12 → branch `aidev/<user>/12-them-validate-email`; tiêu đề "メール検証" → `aidev/<user>/<seq>-implement`.
- AC-10-11: Tạo sẵn `.git/index.lock` giả (process ngoài) → engine thử lại 3 lần, `failed: workspace_error`; file lock vẫn còn nguyên.
- AC-10-12: Hai session sửa cùng dòng của `a.ts`; PR của session 1 merge vào base → thẻ duyệt của session 2 hiện "Base đã tiến 1 commit, xung đột: a.ts"; `git.pr` vẫn tạo PR, body có mục xung đột, worktree không đổi.
- AC-10-13: Hai bản app (hai thư mục `AIDEV_HOME`, cùng `seq` 7, cùng `<user>`) cùng push lên một remote → branch thứ hai có hậu tố `-2`; không lần push nào bị từ chối hay đè.
- AC-10-14: Dev A và B (`user.email` khác) cùng `seq` 7, cùng tiêu đề → `aidev/a/7-…` và `aidev/b/7-…`; adapter từ chối push của A lên `aidev/b/…` kể cả khi gọi trực tiếp.
- AC-10-15: `main` local cũ hơn `origin/main` 5 commit → session mặc định có `baseSha` = `origin/main` sau fetch; chọn "base local" → `baseSha` = `main` local.
- AC-10-16: Repo không có `user.email` → tạo session lỗi cấu hình; có → mọi commit của session có tác giả đó và đủ 3 trailer.
- AC-10-17: Repo LFS, agent thêm file `*.psd` thuộc LFS → sau `git.pr`, clone mới từ remote lấy được nội dung file thật (không phải con trỏ).
- AC-10-18: Mất mạng khi bắt đầu session → dùng `origin/main` đã có, header hiện "base có thể cũ"; 3 session cùng bắt đầu trong 60 s → chỉ có một lần fetch.
- AC-10-19: "Dọn branch trên remote" chỉ liệt kê `aidev/<user>/*` của chính dev.
- AC-10-20: `pr.host: gitlab`, remote `https://git.example.test/team/app.git` (tên host không có chữ `gitlab`), không có `gh` → kết quả `compare`, link là `https://git.example.test/team/app/-/merge_requests/new` với đúng branch nguồn và branch đích.
- AC-10-21: `pr.host: other` với `new_url: "{web}/pulls/new?from={branch}&to={base}"`, branch `aidev/a/7-sửa-lỗi` → link thay đúng ba chỗ, `/` và chữ có dấu trong tên branch được mã hoá; bỏ `new_url` → kết quả `compare` không có `url`, giao diện ghi "Branch đã push".
- AC-10-22: Project không có khối `pr` → kết quả như trước thay đổi này: có `gh` thì tạo PR qua `gh`, không có thì link đoán theo tên host (`gitlab.example.test` → dạng GitLab, `github.com` → dạng compare).
- AC-10-23: Kết quả `compare` → output của bước có `title` và `body`, `body` trùng từng byte với nội dung `gh` sẽ nhận (có mục "Nguồn gốc (aidev)"); header session có hai nút sao chép, bấm thì clipboard có đúng nội dung đó. Kết quả `pr` → output không có `title` / `body`.
- AC-10-24: `pr.create` là lệnh giả in `https://git.example.test/team/app/-/merge_requests/12` → kết quả `pr` với URL đó, `via: command`, `gh` không được gọi; lệnh nhận đủ bốn biến `AIDEV_PR_*`, file body có lúc lệnh chạy và bị xoá sau đó; tiêu đề `a" & echo x %PATH% !y!` đến lệnh nguyên văn qua `AIDEV_PR_TITLE`, không có lệnh nào khác chạy — test trên Windows.
- AC-10-25: `pr.create` exit 1, hoặc exit 0 mà không in URL `https://`, hoặc chạy quá 120 s → bước `git.pr` vẫn `passed`, kết quả `compare` kèm link theo loại host, `fallbackReason` đúng từng trường hợp, branch có trên remote với `pushedSha`; cây tiến trình của lệnh bị kill khi timeout.
- AC-10-26 (INV-21): Snapshot của session không có `pr.create` trong tập đã tin cậy (lệnh đổi sau khi dev tin cậy) → lệnh không chạy, kết quả `compare` với `fallbackReason: untrusted_command`; màn tin cậy project liệt kê `pr.create` cùng lệnh check.

**Theo phase** (trace-check strict theo phase, 03 §2): Phase 2: AC 01–19. Phase 3: AC 20–26.

## 8. Câu hỏi mở
- Q-F10-PR-1 (chờ Owner): phase của R6b–R6e. Bản nháp ghi Phase 3 vì phạm vi Phase 2 đã đóng băng (03 §6). Kéo vào Phase 2 thì tính là một change request của Phase 2.
- Q-F10-PR-2 (chờ Owner): chỗ khai báo `pr`. Bản nháp đặt trong `.aidev/project.yaml` vì loại host là việc chung của cả nhóm; `project.yaml` hiện chỉ có ràng buộc "chỉ siết", nên khối `pr` là loại khoá mới trong file này. Phương án khác: file riêng `.aidev/pr.yaml`, hoặc cài đặt project trên từng máy (không cần commit, nhưng mỗi dev tự đặt).
- Q-F10-PR-3 (chờ Owner): lệnh của project chạy trong worktree của session, như `gh` hiện nay. Worktree có thể còn file agent tạo mà git bỏ qua; các bảo vệ của 02 §6.3 (không tìm executable trong cwd) vẫn áp. Phương án chặt hơn: chạy ở một bản clone tạm chỉ có commit đã kiểm.
- Q-F10-PR-4: GitLab tạo được merge request ngay trong lệnh push (`git push -o merge_request.create …`), không cần cài thêm công cụ. Chưa thử với body nhiều dòng và mục nguồn gốc dài; cần một spike nhỏ trước khi đưa vào làm cách có sẵn cho `gitlab`.
- Q-F10-PR-5: "Dọn branch trên remote" (R9) hỏi trạng thái PR qua `gh`. Với host khác, app không biết PR đã merge hay chưa nên chỉ còn điều kiện theo số ngày; có cần lệnh `pr.state` tương tự `pr.create` không.
- Tài liệu phải sửa cùng khi Owner đồng ý hướng này (chưa sửa trong bản nháp): 02 §12.1 (khối `pr` của `project.yaml`), F12 R2 / R2b (tập lệnh tin cậy gồm `pr.create`), F12 R23 (dòng "Tạo PR" ở tab Tổng quan), F13 R1 (payload của event `pr_created`), glossary (chữ VI / JA của hai nút sao chép).
- (Đã chốt) Tên branch: `aidev/<user>/<seq>-<slug tiêu đề>` (R1).
