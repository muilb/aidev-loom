# F10 — Workspace git, commit, PR
Trạng thái: approved (Owner duyệt 2026-12-09, gồm G2 theo ADR-006; §6 thêm `sessions.workspace_pin_json` (base chốt lúc tạo session, R1), `workspace_json` chỉ ghi khi worktree đã tạo (T-10-08), Owner chốt 2026-12-18, duyệt khi merge PR #275; R2b (chặn agent đổi cấu hình git dùng chung, trần 512 khoá fail-closed, `step_runs.output_json.gitConfig`), R1 nhận lại worktree đã tạo khi engine dừng trước khi ghi `workspace_json`, §6 `workspace_json.gitConfig`, Owner chốt 2026-12-18 (review #245); §6 `gitConfigError` trỏ tới schema contracts `GitConfigErrorSchema` / `GitConfigFailureOutputSchema`, Owner chốt 2026-12-18, duyệt khi merge PR #290; R6 viết lại, thêm R6b–R6e, §5, §6, AC-10-20 đến AC-10-28 và dòng Theo phase (tạo PR cho host ngoài GitHub, Phase 3), Owner chốt phase 2026-12-25, chốt chỗ khai báo và chỗ chạy lệnh 2026-12-29 (chat Claude Duet), chờ Owner duyệt câu chữ khi merge PR; R1, R9 thêm worktree tạo dở (T-10-21), đề xuất 2026-12-30, chờ Owner duyệt câu chữ)   Phase: 2, 3 (xem dòng Theo phase ở §7)   Liên quan: INV-06, INV-19, INV-21, 02 §3.9, §12.1, §13, §14.1, F12, F13, 01 §6.2 (L4), spike S6

## 1. Mục tiêu
Mỗi session làm việc trong worktree riêng; commit có kiểm soát; push đúng commit đã kiểm, không chạy hook do agent cài; tạo PR.

## 2. Phạm vi
- Trong: tạo/dọn worktree, step `git.commit`, step `git.pr`, fork session từ commit, mở thư mục worktree.
- Ngoài: merge PR, theo dõi trạng thái PR, rebase tự động lên base mới; app tự gọi API của GitLab, Bitbucket, Backlog… (host ngoài GitHub tạo PR bằng lệnh của project, R6e), app giữ khoá đăng nhập của host.

## 3. User story
- Là người dùng, tôi muốn branch `aidev/<user>/<seq>-<tiêu đề>` có commit rõ ràng và PR trỏ đúng base.
- Là người dùng chạy nhiều session trên cùng repo, tôi muốn chúng không làm hỏng `.git` của nhau và được báo trước khi PR của tôi sẽ xung đột với thay đổi đã vào base.
- Là một trong nhiều dev cùng làm trên một repo lớn (mỗi người một bản aidev), tôi muốn branch của tôi không đè branch của người khác, session bắt đầu từ base mới nhất của nhóm, và commit ghi đúng tên tôi.
- Là người dùng, tôi muốn fork một session đã xong để thử hướng khác từ commit cuối.
- Là nhóm để code ở GitLab tự dựng (hoặc host khác GitHub), tôi muốn session vẫn kết thúc bằng một PR / merge request có đủ tiêu đề và mục nguồn gốc, không phải viết lại bằng tay.

## 4. Hành vi
- R1. **Tạo worktree**: lúc tạo session, fetch (gộp 60 s, R1c) và chốt `baseSha`, `baseBranch`, `baseRef`, `fetchedAt`, cùng lúc băm snapshot (02 §3.9, §3.10); khi session chuyển `running` lần đầu, tạo worktree `<AIDEV_HOME>/worktrees/<sessionId>` từ đúng `baseSha` đã chốt, branch `aidev/<user>/<seq>-<slug>`. Engine dừng sau khi tạo worktree mà trước khi ghi `workspace_json` → lần chạy lại nhận lại worktree đã có khi khớp hết (worktree đã đăng ký của repo, branch của session, HEAD đúng `baseSha` đã chốt, cây sạch, submodule đủ); không khớp → `workspace_error` nêu lý do, không tạo trùng. Engine dừng khi đang tạo worktree → lần chạy lại gỡ phần dở rồi tạo mới; có thứ không phải do lần tạo đó sinh ra thì `workspace_error`, không gỡ.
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
- R2b. **Agent đổi cấu hình git dùng chung** (contracts `workspace-pin.ts`, review #225, #234, #245): agent có shell chạy được `git config` trong worktree, git ghi vào `.git/config` dùng chung với checkout của dev hay config toàn cục (filter, `core.hooksPath`, `sshCommand`, remote url…). Mỗi lượt agent của session có worktree được bọc:
  - Ngay trước lượt: chụp khoá cấu hình nguy hiểm của mọi file cấu hình áp cho worktree (repo chung, gitdir worktree, submodule, toàn cục, file include), lưu ở `workspace_json.gitConfig`. Giá trị dễ chứa bí mật (remote url, `credential.*`, `http.extraHeader`…) chỉ lưu băm.
  - Lượt xong (process agent đã dừng), trước mọi lệnh git khác của engine: so với ảnh chụp. Config của repo: gỡ khoá agent thêm, đặt lại giá trị nguyên văn của khoá thường (`restored: true`); khoá chỉ lưu băm bị đổi / xoá, file mất hay ghi hỏng, mọi thay đổi ở config toàn cục → không khôi phục (`restored: false`), dev tự xem.
  - Có thay đổi → bước `failed: workspace_error` (lý do `git_config_changed`), session `failed` resumable; kết quả so lưu ở `step_runs.output_json.gitConfig` (`GitConfigEnforceResult`: file, phạm vi, loại, khoá, giá trị mới chỉ với khoá không bí mật, `restored`; hơn 512 thay đổi → `truncated`). Chạy tiếp = chụp lại trước lượt sau.
  - Không chụp / so được (git lỗi, `commondir` sai, file cấu hình có hơn 512 khoá nguy hiểm hay vượt trần khác của ảnh chụp) → không chạy lượt agent, bước `failed: workspace_error` (lý do `git_config_unchecked`, thông báo nêu file và trần), không cắt bớt ảnh chụp (fail-closed).
  - Engine dừng giữa lượt agent (ảnh chụp còn trong `workspace_json`) → lần chạy sau so ảnh chụp đó trước khi bước chạy.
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
- R6. **Tạo PR**: sau khi push, thử lần lượt và dừng ở cách đầu tiên cho ra PR. Cách nào lỗi cũng **không** làm fail bước, vì branch đã ở trên remote.
  1. Project khai báo `pr.create` (R6e) → chạy lệnh đó. Lỗi → sang cách 3, không thử `gh`.
  2. Không khai báo `pr.create`, loại host sau khi đoán (R6b) là `github`, có `gh` đã đăng nhập → `gh pr create --base <baseBranch> --head <branch>` (body qua stdin) và label `aidev` nếu repo đã có label đó (không tự tạo label). Base không có trên remote → bỏ `--base`. PR đang mở từ branch này đã có → dùng PR đó.
  3. Còn lại → link mở trang tạo PR của host (R6c), kết quả `compare`.
  - Không có remote → không push, kết quả `local` (đường dẫn branch). Đã push thì kết quả luôn là `pr` hoặc `compare`.
  - **Đổi hành vi so với Phase 2:** remote là thư mục trên máy (hoặc địa chỉ không suy được trang web), đã push → `compare` không có `url`; Phase 2 trả `local`. Lý do: `local` nay chỉ có nghĩa là chưa push, và người dùng vẫn sao chép được nội dung PR (R6d). Phần code và test phải sửa khi làm ghi ở §6.
  - **Mục nguồn gốc** trong body: phiên bản aidev, workflow + hash snapshot, provider/model từng vai trò, kết quả từng check (`checkedSha`), verdict review, các lần policy override và finding bị bỏ qua **kèm lý do**, quyết định Jev đã dùng, commit memory. Người review và CI (`aidev-cli verify`, 01 §6) đọc được mà không cần app.
  - Tiêu đề và body được dựng (và che secret, INV-12) một lần, trước khi thử: `gh`, lệnh của project và bản để sao chép (R6d) dùng cùng nội dung.
- R6b. **Loại host**: khoá `pr.host` trong `.aidev/project.yaml` (02 §12.1), một trong `auto` (mặc định) · `github` · `gitlab` · `bitbucket` · `other`.
  - `auto` đoán theo tên host của remote như hiện nay: có nhãn `gitlab` (hoặc bắt đầu bằng `gitlab-`) → `gitlab`, `bitbucket.org` → `bitbucket`, còn lại → `github`.
  - Nhóm dùng host tự dựng có tên miền riêng khai báo đúng loại để link không bị đoán sai.
  - Khối `pr` sai schema → không tạo được session (`constraints_invalid`, 02 §13), như phần còn lại của `project.yaml`.
- R6c. **Link mở trang tạo PR** theo loại host. Tên branch và base được mã hoá URL:
  - `github`: `<web>/compare/<base>...<branch>?expand=1`;
  - `gitlab`: `<web>/-/merge_requests/new` với `merge_request[source_branch]`, `merge_request[target_branch]`;
  - `bitbucket` (Bitbucket Cloud): `<web>/pull-requests/new?source=<branch>&dest=<base>`. Bản Bitbucket tự dựng có dạng link khác → khai báo `other` với `new_url`;
  - `other`: mẫu `pr.new_url` với ba chỗ thế `{web}`, `{base}`, `{branch}`. Mẫu phải bắt đầu bằng `{web}` hoặc `https://`; chỗ thế lạ → sai schema. Không có mẫu → kết quả `compare` không có `url`.
  - `<web>` suy từ URL của `origin` (https hoặc ssh), đã bỏ thông tin đăng nhập. Không suy được → kết quả `compare` không có `url`, người dùng tự mở trang của host.
  - Link không chứa tiêu đề hay body (không đưa nội dung session vào URL).
- R6d. **Giữ nội dung PR**: kết quả `compare` → tiêu đề và body được lưu ở output của bước (§6), header session có hai nút "Sao chép tiêu đề", "Sao chép nội dung" (§5). Người dùng dán vào trang tạo PR của host, nên mục nguồn gốc không bị mất.
- R6e. **Lệnh tạo PR của project**: `pr.create` trong `.aidev/project.yaml`, cho host có công cụ dòng lệnh riêng (ví dụ `glab` của GitLab).
  - **Dạng danh sách đối số**, không qua shell, như `run` của guard (02 §7.3): `["glab", "mr", "create", "--source-branch={branch}", "--target-branch={base}", "--title={title}", "--description-file={body_file}", "--push=false", "--yes"]`.
  - Bốn chỗ thế: `{branch}`, `{base}`, `{title}`, `{body_file}` (đường dẫn file UTF-8 chứa body, nằm ngoài worktree, xoá sau khi lệnh kết thúc). Mỗi chỗ thế nằm trọn trong một đối số, không bao giờ tách thành đối số khác hay được đọc như lệnh.
  - **Định dạng đối số có chỗ thế:** chỗ thế đứng sau một phần chữ cố định trong cùng đối số, phần đó có ít nhất một ký tự khác `-`: `--title={title}` đúng; `{title}` đứng riêng, `-{title}` hay `{base}:{branch}` sai. Phần tử đầu (tên chương trình) không nhận chỗ thế. Sai định dạng hoặc chỗ thế lạ → sai schema (R6b).
  - **Tin cậy** (INV-21): lệnh nằm trong tập lệnh phải tin cậy, hiện ở màn tin cậy cùng lệnh check và guard, đúng như khai báo (chưa thế giá trị); đổi lệnh → "cần tin cậy lại" (F12 R2, R2b). Ngay trước khi chạy, engine so với tập đã tin cậy trong snapshot của session; không khớp → không chạy, sang cách 3 của R6 với `fallbackReason: untrusted_command` (khác check và guard, không fail bước; 02 §13).
  - **Chỗ chạy** (Owner chốt 2026-12-29): worktree của session, như `gh`. Trước khi chạy, engine làm sạch cây như trước khi chạy check (F08 R1, 02 §6.4), nên lệnh chỉ thấy nội dung của commit đã kiểm và các `cache_dirs`; không làm sạch được → không chạy, `command_failed`.
  - Chạy qua `adapters/process` như lệnh check (02 §6.3): chương trình resolve tuyệt đối, env allowlist kèm biến project cho phép (F12 R3), Job Object riêng, kill cả cây, timeout 120 s. Chương trình là file `.cmd` / `.bat` mà đối số có ký tự bị từ chối ở 02 §6.3 → không chạy, `command_failed`.
  - Thành công = exit 0 **và** dòng cuối khác rỗng của stdout là một URL `https://` → kết quả `pr` với URL đó. Chạy lại bước khi PR đã có: lệnh của project tự trả URL của PR đang mở (app không biết API của host); không trả được → sang cách 3.
  - Exit khác 0 hoặc không chạy được (`command_failed`), exit 0 mà không có URL (`command_no_url`), quá giờ (`command_timeout`) → sang cách 3 của R6, kèm phần cuối stderr (§6).
  - Đăng nhập là việc của công cụ đó. Label, người review, bản nháp… do lệnh của project tự đặt.
- R7. Chỉ push lên `refs/heads/aidev/<user>/…` của **chính dev** (kiểm trong adapter, test riêng); không bao giờ push lên `main`/`master`/`develop`, branch ngoài namespace của mình, hay force push.
- R8. **Fork**: session mới (cùng workflow hoặc workflow khác) với base = commit cuối của session nguồn; nguồn phải ở trạng thái cuối.
- R9. **Dọn dẹp**: session kết thúc giữ worktree; màn Projects › Repo lớn có "Dọn worktree của session đã kết thúc > N ngày" (F12 R3d) (hỏi xác nhận, không xoá branch đã push). Màn này cũng liệt kê thư mục worktree tạo dở (còn dấu "đang tạo") của session đã kết thúc hoặc không còn trong dữ liệu, ghi rõ "tạo dở". Gỡ theo cùng phép kiểm như R1: có file lạ hay commit mới thì không gỡ và nói lý do.
  - **Dọn branch trên remote** (host ngoài GitHub: app chưa đọc được trạng thái PR nên không liệt kê để xoá, §8): liệt kê `aidev/<user>/*` của chính dev có PR đã merge/đóng (qua `gh`) hoặc không có PR và session kết thúc > N ngày → dev chọn rồi xoá (hỏi xác nhận). Không bao giờ liệt kê hay xoá branch ngoài namespace của mình.
- R10. Đường dẫn: dùng `realpath.native` (Windows 8.3), hỗ trợ khoảng trắng/Unicode (bài học PoC).

## 5. Giao diện
- Header F03: tên branch (copy được), nút "Mở thư mục".
- Kết quả PR: link (chỉ hiện dạng link khi là `https://`), hoặc text compare/local.
- Kết quả `compare` (R6d): cạnh link có "Sao chép tiêu đề" và "Sao chép nội dung". Không có link → dòng "Branch đã push, hãy mở trang tạo PR của host" kèm hai nút đó. Có `fallbackReason` → thêm một dòng lý do; lệnh của project lỗi thì bấm xem được phần cuối stderr (hiện như dữ liệu).
- Màn tin cậy project (F12 R2): lệnh `pr.create` hiện với nhãn "Lệnh tạo PR", cùng danh sách với check và guard.
- Projects › tab Tổng quan (F12 R23): dòng "Tạo PR" ghi loại host đang áp và cách tạo (lệnh của project / `gh` / chỉ có link), chỉ xem.

## 6. Dữ liệu và API
- `sessions` thêm `workspace_pin_json = {user, baseSha, baseBranch, baseRef, fetchedAt?, fetchStale?, lfs, submodules, sparse?, projectBase}` (`WorkspacePinSchema`): phần chốt lúc tạo session (R1: base sau fetch, namespace, `git lfs`), ghi cùng transaction tạo session; khi session `running` lần đầu, worktree tạo từ đúng `baseSha` này.
- `sessions` thêm `workspace_json = {path, branch, baseSha, baseBranch, baseRef: 'origin/<b>' | '<b>', fetchedAt?, teamConfigSha?, sparse?, lfs, submodules}`, chỉ ghi khi worktree đã tạo (có `workspace_json` nghĩa là có worktree); `step_runs.output_json` của `git.pr` = `{kind: pr|compare|local, url?, pushedSha, baseStatus?, via?, title?, body?, fallbackReason?, commandStderrTail?}` (các khoá sau `baseStatus` ở dưới). `workspace_json.gitConfig` = ảnh chụp cấu hình git của lượt agent đang chạy (R2b, chỉ lưu cục bộ). Bước dừng vì cấu hình git: `step_runs.output_json.gitConfig` = `GitConfigEnforceResult` (khi so được) và `gitConfigError = {cause: git_config_changed|git_config_unchecked, message}` (R2b); schema ở contracts `git-config-snapshot.ts`: `GitConfigErrorSchema` (`message` 1–4000 ký tự) và `GitConfigFailureOutputSchema` cho phần `output_json` này (`git_config_changed` thì phải có `gitConfig` với ít nhất một thay đổi).
- Khoá mới của output `git.pr` (R6–R6e; dữ liệu cũ không có vẫn đọc được):
  - `via: gh | command | link`: cách đã cho ra kết quả. `kind: local` không có `via`.
  - `title`, `body`: chỉ có khi `kind: compare` (R6d), đã che secret (INV-12).
  - `fallbackReason: gh_failed | command_failed | command_no_url | command_timeout | untrusted_command`: chỉ có khi đã thử `gh` hoặc lệnh của project mà không ra PR. Không có `gh` thì không phải lỗi, không ghi.
  - `commandStderrTail`: 2 KB cuối của stderr, đã che secret; chỉ có khi lệnh của project đã chạy mà lỗi.
  - `url` bắt buộc với `pr`, có thể vắng với `compare` (R6c), không có với `local`.
  - Vì đổi hành vi ở R6, khi làm phải sửa: điều kiện "có `url` ⇔ không phải `local`" của `GitPrOutputSchema` (contracts), nhánh trả `local` cuối `createPr` (`adapters/git`), chữ "branch đã lên remote, không có PR" của header (T-03-29), và các test dùng remote bare trên máy đang chờ `local`. Session cũ đã lưu `local` kèm event `pushed` vẫn hiện như hiện nay.
- Query `session.prContent({sessionId})` → `{title, body} | null`: đọc output của bước `git.pr` gần nhất, cho hai nút sao chép (§5). `null` khi kết quả không phải `compare` hoặc là dữ liệu cũ.
- `.aidev/project.yaml` thêm khối `pr` (02 §12.1). Khoá này không phải ràng buộc: lấy nguyên khối ở commit cấu hình của session, không hợp với bản nhóm, và nằm trong snapshot (02 §3.10). `project.config` trả thêm `pr: {host, resolvedHost, method: command | gh | link, create?}` cho tab Tổng quan (F12 R23).
- `TrustCommand.kind` thêm `pr.create` (F12 R2): vào `commandsHash` và tập đã tin cậy trong snapshot. Project không có `pr.create` thì `commandsHash` không đổi.
- Event `pr_created` thêm `via?`, `fallbackReason?` (F13 R1); không mang tiêu đề hay nội dung PR.
- Chia phần khi làm: đoán loại host và dựng link là hàm thuần (tách từ `compareUrl` hiện có); mỗi cách tạo PR (lệnh của project, `gh`, link) là một phần riêng cùng một kiểu kết quả, một chỗ chọn thứ tự theo R6. Chạy tiến trình, làm sạch cây và so tin cậy dùng lại cái đã có của check và guard. Package cụ thể chốt ở plan.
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
- AC-10-20: `pr.host: gitlab`, remote `https://git.example.test/team/app.git` (tên host không có chữ `gitlab`), máy có `gh` đã đăng nhập → `gh` không được gọi, kết quả `compare`, link là `https://git.example.test/team/app/-/merge_requests/new` với đúng branch nguồn và branch đích.
- AC-10-21: `pr.host: other` với `new_url: "{web}/pulls/new?from={branch}&to={base}"`, branch `aidev/a/7-sua-loi`, base `release/bản-1` → link thay đúng ba chỗ, `/` và chữ có dấu trong tên được mã hoá. Bỏ `new_url` → kết quả `compare` không có `url`, header ghi "Branch đã push, hãy mở trang tạo PR của host". `new_url` bắt đầu bằng `http://`, hoặc có chỗ thế lạ → không tạo được session, lý do `constraints_invalid`.
- AC-10-22: Project không có khối `pr` → `kind` và `url` như trước thay đổi này: remote `github.com` có `gh` thì tạo PR qua `gh`, không có thì link compare; `gitlab.example.test` → link dạng GitLab. Khác biệt duy nhất: đã push mà không suy được địa chỉ web từ remote (ví dụ thư mục bare) → `compare` không có `url`, trước đây là `local`.
- AC-10-23: Kết quả `compare` → `session.prContent` trả `title` và `body`, `body` trùng từng byte với nội dung `gh` sẽ nhận (có mục "Nguồn gốc (aidev)"); header session có hai nút sao chép, bấm thì clipboard có đúng nội dung đó. Kết quả `pr` hoặc `local` → `session.prContent` trả `null`, không có nút.
- AC-10-24: `pr.create` là chương trình giả in `https://git.example.test/team/app/-/merge_requests/12` → kết quả `pr` với URL đó, `via: command`, `gh` không được gọi. Chương trình nhận đúng số đối số đã khai báo; tiêu đề `a" & echo x %PATH% !y!` tới nguyên văn trong một đối số, không có lệnh nào khác chạy; file body có lúc lệnh chạy và bị xoá sau đó; file bị git bỏ qua mà agent để lại trong worktree không còn khi lệnh chạy — test trên Windows.
- AC-10-25: `pr.create` exit 1, hoặc exit 0 mà không in URL `https://`, hoặc chạy quá 120 s → bước `git.pr` vẫn `passed`, kết quả `compare` kèm link theo loại host, `fallbackReason` lần lượt là `command_failed`, `command_no_url`, `command_timeout`; branch có trên remote với `pushedSha`; quá giờ thì cả cây tiến trình của lệnh bị kill.
- AC-10-26 (INV-21): Project chưa tin cậy, workflow không có bước `check` → session tạo được, tới `git.pr` thì `pr.create` không chạy, kết quả `compare` với `fallbackReason: untrusted_command`. Màn tin cậy liệt kê `pr.create` cùng lệnh check; đồng đội đổi `pr.create` trên `origin/main`, dev fetch → project "cần tin cậy lại", hiện lệnh cũ và mới.
- AC-10-27: Remote `git@bitbucket.org:team/app.git`, project khai báo `pr.host: bitbucket` hoặc không khai báo `pr` → kết quả `compare`, link là `https://bitbucket.org/team/app/pull-requests/new?source=…&dest=…` với đúng branch nguồn và base đã mã hoá; `gh` không được gọi.
- AC-10-28: `pr.create` có một đối số là `{title}`, `-{title}` hay `{base}:{branch}`, có chỗ thế lạ, hoặc chỗ thế ở phần tử đầu → không tạo được session, lý do `constraints_invalid`, lỗi nêu đúng vị trí đối số. `--title={title}` → hợp lệ.

**Theo phase** (trace-check strict theo phase, 03 §2): Phase 2: AC 01–19. Phase 3: AC 20–28.

## 8. Câu hỏi mở
- (Owner chốt 2026-12-25) **Phase:** R6b–R6e thuộc Phase 3 (Q-F10-PR-1).
- (Owner chốt 2026-12-29) **Chỗ khai báo:** khối `pr` trong `.aidev/project.yaml`, để cả nhóm dùng chung (Q-F10-PR-2; R6b, 02 §12.1).
- (Owner chốt 2026-12-29) **Chỗ chạy lệnh của project:** worktree của session, như `gh` (Q-F10-PR-3; R6e).
- (Để tới plan) Thử thật `glab` trên Windows với body nhiều dòng, và cách để lệnh trả URL của merge request đang mở khi chạy lại bước.
- (Để sau) GitLab tạo merge request ngay trong lệnh push (`git push -o merge_request.create`, Q-F10-PR-4): chưa cần, vì `glab` nhận body từ file.
- (Để sau) Trạng thái PR ở host ngoài GitHub (Q-F10-PR-5): "Dọn branch trên remote" (R9) đọc trạng thái qua `gh`; host khác thì trạng thái là "không rõ PR" và app không cho xoá branch đó. Cần thì thêm lệnh `pr.state` cùng cách với `pr.create`.
- (Đã chốt) Tên branch: `aidev/<user>/<seq>-<slug tiêu đề>` (R1).
