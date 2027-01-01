# F10 — Workspace git, commit, PR
Trạng thái: approved (Owner duyệt 2026-12-09, gồm G2 theo ADR-006; §6 thêm `sessions.workspace_pin_json` (base chốt lúc tạo session, R1), `workspace_json` chỉ ghi khi worktree đã tạo (T-10-08), Owner chốt 2026-12-18, duyệt khi merge PR #275; R2b (chặn agent đổi cấu hình git dùng chung, trần 512 khoá fail-closed, `step_runs.output_json.gitConfig`), R1 nhận lại worktree đã tạo khi engine dừng trước khi ghi `workspace_json`, §6 `workspace_json.gitConfig`, Owner chốt 2026-12-18 (review #245); §6 `gitConfigError` trỏ tới schema contracts `GitConfigErrorSchema` / `GitConfigFailureOutputSchema`, Owner chốt 2026-12-18, duyệt khi merge PR #290; R6 viết lại, thêm R6b–R6e, §5, §6, AC-10-20 đến AC-10-28 và dòng Theo phase (tạo PR cho host ngoài GitHub, Phase 3), Owner chốt phase 2026-12-25, chốt chỗ khai báo và chỗ chạy lệnh 2026-12-29 (chat Claude Duet), chờ Owner duyệt câu chữ khi merge PR; R1, R9 thêm worktree tạo dở (T-10-21), đề xuất 2026-12-30, chờ Owner duyệt câu chữ; R8b, R11–R16, AC-10-29 đến AC-10-44 (đọc góp ý trên PR và sửa tiếp, ADR-030, Phase 3), Owner chốt ba lựa chọn 2026-12-30, chờ Owner duyệt câu chữ khi merge PR; R17–R24, AC-10-45 … AC-10-62 (AI review một PR đang mở, ADR-036), chờ Owner duyệt khi gộp PR; câu chữ ở R18, AC-10-40, AC-10-48 sửa cho khớp app, chờ Owner duyệt khi merge PR; `pr.env` ở R6e, §5, AC-10-64 … AC-10-68 (biến môi trường cho lệnh tạo PR, T-10-52), chờ Owner duyệt khi merge PR; R5 kiểm địa chỉ `origin` ngay trước khi đẩy và trước khi xoá branch trên remote, AC-10-71 viết lại (session tách ra từ session có `origin` đổi nay dừng, không đẩy), đề xuất 2027-01-01, chờ Owner duyệt câu chữ)   Phase: 2, 3 (xem dòng Theo phase ở §7)   Liên quan: INV-06, INV-19, INV-21, 02 §3.9, §12.1, §13, §14.1, F12, F13, 01 §6.2 (L4), spike S6

## 1. Mục tiêu
Mỗi session làm việc trong worktree riêng; commit có kiểm soát; push đúng commit đã kiểm, không chạy hook do agent cài; tạo PR.

## 2. Phạm vi
- Trong: tạo/dọn worktree, step `git.commit`, step `git.pr`, fork session từ commit, mở thư mục worktree, đọc góp ý trên PR GitHub do máy này tạo rồi giao agent sửa (R11–R16, ADR-030), bắt đầu một session từ một PR đang mở (R17–R20) và đăng nhận xét người dùng đã chọn lên PR đó (R21–R24, ADR-036).
- Ngoài: merge PR, duyệt hay yêu cầu sửa PR trên GitHub thay người dùng, tự đăng bất cứ gì lên PR, trả lời từng góp ý, đẩy commit lên PR của người khác, đọc góp ý ở host ngoài GitHub, rebase tự động lên base mới; app tự gọi API của GitLab, Bitbucket, Backlog… (host ngoài GitHub tạo PR bằng lệnh của project, R6e), app giữ khoá đăng nhập của host.

## 3. User story
- Là người dùng, tôi muốn branch `aidev/<user>/<seq>-<tiêu đề>` có commit rõ ràng và PR trỏ đúng base.
- Là người dùng chạy nhiều session trên cùng repo, tôi muốn chúng không làm hỏng `.git` của nhau và được báo trước khi PR của tôi sẽ xung đột với thay đổi đã vào base.
- Là một trong nhiều dev cùng làm trên một repo lớn (mỗi người một bản aidev), tôi muốn branch của tôi không đè branch của người khác, session bắt đầu từ base mới nhất của nhóm, và commit ghi đúng tên tôi.
- Là người dùng, tôi muốn fork một session đã xong để thử hướng khác từ commit cuối.
- Là nhóm để code ở GitLab tự dựng (hoặc host khác GitHub), tôi muốn session vẫn kết thúc bằng một PR / merge request có đủ tiêu đề và mục nguồn gốc, không phải viết lại bằng tay.

- Là người review, tôi muốn AI đọc trước một PR đang mở trên máy mình, rồi tôi chọn nhận xét nào đáng nói và đăng bằng tên mình.
- Là người viết PR, tôi muốn thấy các nhận xét đó cùng chỗ với góp ý khác, biết cái nào do AI viết, rồi chọn cái cần sửa.

## 4. Hành vi
- R1. **Tạo worktree**: lúc tạo session, fetch (gộp 60 s, R1c) và chốt `baseSha`, `baseBranch`, `baseRef`, `fetchedAt`, cùng lúc băm snapshot (02 §3.9, §3.10); khi session chuyển `running` lần đầu, tạo worktree `<AIDEV_HOME>/worktrees/<sessionId>` từ đúng `baseSha` đã chốt, branch `aidev/<user>/<seq>-<slug>`. Engine dừng sau khi tạo worktree mà trước khi ghi `workspace_json` → lần chạy lại nhận lại worktree đã có khi khớp hết (worktree đã đăng ký của repo, branch của session, HEAD đúng `baseSha` đã chốt, cây sạch, submodule đủ); không khớp → `workspace_error` nêu lý do, không tạo trùng. Engine dừng khi đang tạo worktree → lần chạy lại gỡ phần dở rồi tạo mới; có thứ không phải do lần tạo đó sinh ra thì `workspace_error`, không gỡ.
  - **Base**: mặc định `origin/<baseBranch>` ngay sau khi fetch (R1c), **không** lấy HEAD local — `main` local của dev thường cũ hơn của nhóm. `baseBranch` lấy từ tham số `base` của session, không có thì từ branch base mặc định của project (F12 R3).
  - Dev chọn "base local" trong hộp thoại Session mới (F02 R7) hoặc repo không có remote → HEAD của branch base local.
  - Commit base cũng là **commit cấu hình** của session (02 §3.9).
  - `<user>`: namespace của dev, lấy theo thứ tự: login `gh` (nếu đã đăng nhập) → phần trước `@` của `user.email` của repo. Slug hoá như `slug` bên dưới, tối đa 20 ký tự. Hiện và đổi được ở màn Projects › Tổng quan (F12 R3c). Không xác định được, hoặc repo có branch tên đúng `aidev` hay `aidev/<user>` (git không tạo được branch nào bên dưới) → lỗi cấu hình khi tạo session, nêu tên branch cần đổi.
  - Branch `aidev/<user>/memory-<số>` là của PR bài học (F15 R39), không thuộc session nào; dọn trên remote theo R9.
  - `slug` lấy từ tiêu đề session: bỏ dấu tiếng Việt (`đ` → `d`), chữ thường, ký tự ngoài `[a-z0-9]` thành `-`, gộp `-` liền nhau, tối đa 40 ký tự. Tiêu đề không còn ký tự nào (ví dụ toàn tiếng Nhật) → dùng `id` của workflow.
  - `seq` chỉ duy nhất **trên máy này**. Trước khi tạo branch: kiểm tra trùng ở local **và** trên remote (`git ls-remote --heads origin <branch>`, gộp với fetch R1c). Trùng (DB bị xoá, cùng người dùng hai máy) → thêm hậu tố `-2`, `-3`… Tên còn file `refs/heads/<branch>.lock` cũng tính là đã dùng (T-10-47): git bị ngắt giữa lúc tạo branch để lại file đó, app không phân biệt được với git đang chạy nên không xoá. File cũ chỉ khoá đúng một tên branch; người dùng tự xoá được khi đã tắt app và mọi chương trình đang dùng git ở repo đó.
- R1c. **Fetch**: chỉ branch base, `git fetch --no-tags origin +refs/heads/<baseBranch>:refs/remotes/origin/<baseBranch>`, timeout 120 s, trong khoá repo (02 §14.1).
  - **Gộp fetch**: các session cùng repo + cùng `baseBranch` bắt đầu trong vòng 60 s dùng chung một lần fetch.
  - Fetch lỗi (mất mạng, hết thời gian) → dùng `origin/<baseBranch>` đã có, session vẫn chạy, header F03 và thẻ duyệt hiện "base có thể cũ (fetch lần cuối lúc …)". Chưa từng fetch được → lỗi `workspace_error`, gợi ý chọn base local.
- R1d. **Repo lớn**:
  - Project khai báo `sparse` (danh sách thư mục, cone mode, F12 R3d) → `worktree add --no-checkout` + `sparse-checkout set` + checkout. Agent và check chỉ thấy phần đã checkout; UI ghi rõ điều này. Sparse-checkout trong worktree làm git bật `extensions.worktreeConfig=true` trong config **chung** của repo của dev — git rất cũ (< 2.20) hoặc một số thư viện git (libgit2, JGit bản cũ) có thể không mở được repo đó; F12 cảnh báo khi bật `sparse` *(spike S6)*.
  - Thời gian tạo worktree và dung lượng mỗi worktree được ghi lại, hiện ở F12 để dev chỉnh `maxPerProject` và dọn dẹp.
- R1e. **Git LFS và submodule**:
  - Commit base có `.gitattributes` chứa `filter=lfs` → bắt buộc có `git lfs` (thiếu → lỗi cấu hình khi tạo session). Checkout dùng filter LFS bình thường (filter không phụ thuộc `core.hooksPath`).
  - Có `.gitmodules` → `git submodule update --init --recursive` khi chuẩn bị worktree (trong khoá repo, có timeout). Agent đổi con trỏ submodule → vi phạm policy (02 §8).
- R1b. **Nhiều session trên một repo**: mọi lệnh git ghi vào phần dùng chung của repo đi qua khoá repo của engine, chạy với `gc.auto=0`; gặp `.lock` của process ngoài → thử lại rồi `failed: workspace_error`, không tự xoá (02 §14.1, INV-19). Git bị ngắt lúc đang ghi bản ghi của worktree mới (`commondir` rỗng) thì `fetch`, tạo và gỡ worktree lỗi với cả repo (T-10-49): khi giữ khoá repo, app gỡ bản ghi đó nếu nó trỏ tới worktree còn dấu `.creating` của app trong đúng repo này. Bản ghi vừa ghi dưới 60 giây thì chờ, trừ lần tạo của chính session đó; worktree đang bị `git worktree lock` và bản ghi khác thì để nguyên, nêu tên thư mục cho người dùng tự xử lý.
- R2. Mọi lệnh git của engine chạy với `-c core.hooksPath=<thư mục rỗng của app>` (cùng `gc.auto=0`, `maintenance.auto=false`; ADR-006): hook của repo / do agent cài không chạy trong các lệnh git của engine. **Không** ghi vào config của worktree, vì config theo worktree buộc bật `extensions.worktreeConfig` trong config chung của repo *(spike S6)*.
- R2b. **Agent đổi cấu hình git dùng chung** (contracts `workspace-pin.ts`, review #225, #234, #245): agent có shell chạy được `git config` trong worktree, git ghi vào `.git/config` dùng chung với checkout của dev hay config toàn cục (filter, `core.hooksPath`, `sshCommand`, remote url…). Mỗi lượt agent của session có worktree được bọc:
  - Ngay trước lượt: chụp khoá cấu hình nguy hiểm của mọi file cấu hình áp cho worktree (repo chung, gitdir worktree, submodule, toàn cục, file include), lưu ở `workspace_json.gitConfig`. Giá trị dễ chứa bí mật (remote url, `credential.*`, `http.extraHeader`…) chỉ lưu băm.
  - Lượt xong (process agent đã dừng), trước mọi lệnh git khác của engine: so với ảnh chụp. Config của repo: gỡ khoá agent thêm, đặt lại giá trị nguyên văn của khoá thường (`restored: true`); khoá chỉ lưu băm bị đổi / xoá, file mất hay ghi hỏng, mọi thay đổi ở config toàn cục → không khôi phục (`restored: false`), dev tự xem.
  - Có thay đổi → bước `failed: workspace_error` (lý do `git_config_changed`), session `failed` resumable; kết quả so lưu ở `step_runs.output_json.gitConfig` (`GitConfigEnforceResult`: file, phạm vi, loại, khoá, giá trị mới chỉ với khoá không bí mật, `restored`; hơn 512 thay đổi → `truncated`). Chạy tiếp = chụp lại trước lượt sau.
  - Không chụp / so được (git lỗi, `commondir` sai, file cấu hình có hơn 512 khoá nguy hiểm hay vượt trần khác của ảnh chụp) → không chạy lượt agent, bước `failed: workspace_error` (lý do `git_config_unchecked`, thông báo nêu file và trần), không cắt bớt ảnh chụp (fail-closed).
  - Engine dừng giữa lượt agent (ảnh chụp còn trong `workspace_json`) → lần chạy sau so ảnh chụp đó trước khi bước chạy.
  - **Lệnh check**, ở mọi project: app so **địa chỉ git thật sự dùng cho `origin`** (như R6e, đọc ở checkout chính) trước và sau mỗi lệnh. Địa chỉ đổi → app trả lại cấu hình của repo, kể cả `url` cũ vì app giữ nó trong bộ nhớ, và `remote.origin.fetch` khi `origin` bị xoá hay đổi tên; bước dừng như trên. Kết quả có địa chỉ vừa bị bỏ, không kèm thông tin đăng nhập, để người dùng đặt lại nếu chính họ đổi. Không đọc hay không so được → `git_config_unchecked`.
    - Địa chỉ không đổi thì không tính, dù công cụ của project có ghi khoá khác (`core.hooksPath` của `husky`, `git lfs install`, remote khác). Riêng `includeIf` mới, hay khoá địa chỉ mới trong file mà `includeIf` kéo vào, thì luôn tính: điều kiện có thể chỉ khớp ở nơi khác.
    - Các lệnh check và lượt agent đang chạy trong cùng repo dùng chung một mốc. Bên vào sau được so với mốc trước khi chạy. Thay đổi tìm được thì báo cho mọi bên đang chạy lúc đó. Không còn ai chạy thì lần sau đọc mốc mới.
    - Cấu hình chung của máy chỉ báo, không sửa. Mốc chỉ giữ trong bộ nhớ.
- R3. Mọi lệnh git: `execFile` (không shell), env sạch (bỏ `GIT_*` chuyển hướng), không tương tác, timeout, đường dẫn executable `git` đã resolve tuyệt đối (không lấy từ cwd).
- R4. **`git.commit`**: `git add -A` + commit (`--no-verify`, không gpg trừ khi project bật), message theo template.
  - **Danh tính**: luôn là `user.name` / `user.email` của dev (cấu hình của repo, rồi global). Thiếu → lỗi cấu hình khi tạo session (F12 R1 kiểm trước), **không** có danh tính dự phòng kiểu `aidev@localhost`.
  - **Trailer** cho mỗi commit: `Aidev-Session: <sessionId>`, `Aidev-Workflow: <workflowId>@<8 ký tự đầu hash snapshot>`, `AI-Agent: <provider>/<model>` (một dòng cho mỗi agent đã ghi file trong commit đó). Commit memory thêm `Aidev-Memory-Approval` (F15 R39).
  - Không có thay đổi → step `passed` với `output.empty = true`. Kiểm tra `baseSha` vẫn là tổ tiên của HEAD (agent không rebase/reset được lịch sử) → nếu không: `failed: workspace_error`.
- R5. **`git.pr`**: kiểm tra HEAD == `checkedSha` đã qua policy (INV-06); push **đúng sha** bằng refspec `<sha>:refs/heads/<branch>` với `-c core.hooksPath=<rỗng>`, env sạch (chỉ biến xác thực git cần thiết); xác nhận remote ref == sha sau khi push.
  - Repo có LFS → trước khi push ref, engine chạy `git lfs push origin <sha>` (hook `pre-push` của LFS không chạy vì `core.hooksPath` rỗng). Lỗi → không push ref, `failed: workspace_error`. Thứ tự này bắt buộc: push ref trước rồi mới `lfs push` thì lệnh im lặng không đẩy gì (exit 0) *(spike S6)*. Remote thiếu object → khôi phục bằng `git lfs push --object-id origin <oid>…`.
  - Remote từ chối vì non-fast-forward (branch đã có người khác đẩy) → **không bao giờ** force; `failed: workspace_error` kèm gợi ý.
  - **Địa chỉ `origin`** (ở mọi project, có hay không khai `pr.env`): ngay trước khi đẩy (trước phần LFS, rồi lại ngay trước khi đẩy branch), app đọc mọi nơi lấy về và nơi đẩy lên thật của `origin` (đã tính `pushurl`, `insteadOf`, `pushInsteadOf`, như R6e) và so với địa chỉ app đã ghi nhận. Khớp khi một trong hai đúng: bản băm giống lúc tạo session đầu chuỗi (session tách ra từ session khác, hay lấy base là branch của session khác, thì đi ngược tới đó; không lần được, như branch `aidev/…` của người khác, thì dùng bản băm của chính session), hoặc mọi địa chỉ là địa chỉ project đã ghi nhận. Project ghi nhận nơi lấy về và nơi đẩy lên lúc thêm project; project thêm trước khi app có phần này thì ghi ở lần kiểm kế tiếp, khi địa chỉ chính vẫn như lúc thêm. Không khớp → không đẩy gì lên đâu, `failed: workspace_error` với mã `remote_changed`; màn hình nói cách đi tiếp: nếu chính người dùng đổi thì tạo session mới từ branch base, nếu không thì trả `origin` về địa chỉ cũ rồi chạy tiếp. Session tạo trước khi app giữ bản băm → không so. Xoá branch trên remote (R9) và đẩy commit PR bài học (F15 R39) cũng kiểm như vậy, so với địa chỉ project đã ghi nhận.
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
- R6b. **Loại host**: khoá `pr.host` trong `.aidev/project.yaml` (02 §12.1), một trong `auto` (mặc định) · `github` · `gitlab` · `bitbucket` · `other`. Đuôi `.yml` cũng được nhận (02 §3.9).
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
  - **Chỗ chạy** (Owner chốt 2026-12-29): worktree của session, như `gh`. Trước khi chạy, engine làm sạch cây như trước khi chạy check (F08 R1, 02 §6.4), nên lệnh chỉ thấy nội dung của commit đã kiểm và các `cache_dirs`; không làm sạch được → không chạy, `command_failed`. Project khai `pr.env` thì lệnh chạy ở chỗ khác, xem "Chỗ chạy khi có biến" bên dưới.
  - Chạy qua `adapters/process` như lệnh check (02 §6.3): chương trình resolve tuyệt đối, env allowlist kèm biến project cho phép (F12 R3), Job Object riêng, kill cả cây, timeout 120 s. Chương trình là file `.cmd` / `.bat` mà đối số có ký tự bị từ chối ở 02 §6.3 → không chạy, `command_failed`.
  - Thành công = exit 0 **và** dòng cuối khác rỗng của stdout là một URL `https://` **cùng máy chủ với `<web>` của `origin`** (R6c; không tính cổng) → kết quả `pr` với URL đó. Khác máy chủ, hoặc không suy được máy chủ từ remote → coi như không có URL. Chạy lại bước khi PR đã có: lệnh của project tự trả URL của PR đang mở (app không biết API của host); không trả được → sang cách 3.
  - Exit khác 0 hoặc không chạy được (`command_failed`), exit 0 mà không có URL (`command_no_url`), quá giờ (`command_timeout`) → sang cách 3 của R6, kèm phần cuối stderr (§6).
  - **Biến môi trường cho lệnh** (T-10-52): `pr.env` là danh sách **tên** biến truyền cho đúng lệnh này, ví dụ `env: [GITLAB_TOKEN]`; tối đa 10 tên, cần có `create`. Check và agent không nhận.
    - **Giá trị** lấy từ biến môi trường của máy, như khoá của Claude, Codex và Jev (F14 R2): app không có ô nhập, không lưu, không hiện giá trị. App đọc lúc khởi động, nên đặt biến xong phải mở lại app.
    - **Tin cậy:** tên biến là một phần của lệnh được tin cậy, hiện cạnh lệnh ở màn tin cậy, kèm câu: chỉ lệnh tạo PR nhận, agent và các bước khác không nhận; lệnh chạy từ bản sạch của branch base. Thêm hay bỏ một tên → "cần tin cậy lại". Lệnh chưa tin cậy thì không chạy nên không nhận biến.
    - **Tên bị từ chối** (sai schema, lỗi nêu đúng tên và lý do): sai dạng `[A-Za-z_][A-Za-z0-9_]*`; khoá của các hãng AI và Jev; mọi tên bắt đầu bằng `AIDEV_`; biến đổi cách chạy chương trình hay git (`PATH`, `PATHEXT`, `COMSPEC`, `NODE_OPTIONS`, `GIT_*`, `LD_*`…). So không phân biệt hoa thường. Ngay trước khi chạy, engine loại lại các khoá AI.
    - **Chỗ chạy khi có biến:** không chạy trong worktree của session, mà trong một bản sạch tạm ở **commit cấu hình của session** (02 §3.9), để script của nhóm nằm trong repo luôn là bản ở branch base. Session tách từ session khác (R8), hoặc lấy base là branch `aidev/…` của session khác → commit cấu hình của session đầu chuỗi; máy không biết session đầu đó → không chạy, `untrusted_command`.
      - Bản sạch là một kho git riêng dưới `<AIDEV_HOME>/pr-command/`, chỉ có đúng commit đó, `origin` như của repo và branch hiện tại tên `{branch}`. Nó không dùng chung hook và cấu hình với repo. Object lấy qua `git fetch` nên được kiểm lại mã băm. Lệnh xong thì xoá; cái còn sót vì app bị tắt ngang được dọn ở lần sau.
      - **Địa chỉ `origin` phải còn như lúc tạo session.** Lúc tạo session, app giữ bản băm của địa chỉ git thật sự dùng cho `origin`: nơi lấy về và nơi đẩy lên, đã tính `pushurl`, `insteadOf`, `pushInsteadOf` (`workspace_pin_json.originHash`, §6). Ngay trước khi chạy, app tính lại và so với bản của session đầu chuỗi. Khác nhau, hoặc session đầu chuỗi tạo trước khi có trường này → không chạy, `remote_changed`. Bản sạch chỉ có `origin`, ghi đúng địa chỉ vừa so, và app kiểm lại trước khi chạy lệnh: cấu hình git chung của máy đổi địa chỉ này, hoặc có một remote khác kèm địa chỉ → không chạy, `machine_remote`.
      - Không có ở đó: thay đổi của session, file git bỏ qua (`.env`, `node_modules`, `cache_dirs`), submodule, nội dung file LFS. Lệnh cần gì thì nhận qua chỗ thế.
      - Không dựng được bản sạch → không chạy, `command_failed`. Project không khai `pr.env` thì vẫn chạy trong worktree như trên.
    - **Giấu giá trị:** mọi chỗ app giữ lại từ lệnh (phần cuối stderr, log, event, gói chẩn đoán) đều che giá trị ở các dạng: nguyên văn; mã hoá URL; base64 (có và không có dấu `=`, dạng dùng trong link, và khi nằm giữa chuỗi khác như `user:token`); thoát trong JSON. Giá trị dạng `user:mật khẩu`, hay địa chỉ có đăng nhập, thì che cả riêng phần mật khẩu. Lệnh bị dừng giữa lúc in thì đoạn đầu của giá trị ở cuối output cũng bị che.
      - Link lệnh trả về có chứa giá trị → bỏ link đó, `command_no_url`. Giá trị vốn nằm trong trang web của `origin` (đã bỏ phần đăng nhập), ví dụ tên máy chủ ở `GITLAB_HOST`, không tính.
      - Giá trị ngắn hơn 6 ký tự không che chắc được nên không truyền, coi như chưa có. Phần mật khẩu ngắn hơn 6 ký tự không che riêng.
    - **Biến chưa có trên máy:** lệnh vẫn chạy, vì công cụ có thể đã đăng nhập cách khác. Lệnh lỗi thì lý do nêu thêm tên biến đang thiếu.
  - Đăng nhập là việc của công cụ đó. Label, người review, bản nháp… do lệnh của project tự đặt.
- R7. Chỉ push lên `refs/heads/aidev/<user>/…` của **chính dev** (kiểm trong adapter, test riêng); không bao giờ push lên `main`/`master`/`develop`, branch ngoài namespace của mình, hay force push.
- R8. **Fork**: session mới (cùng workflow hoặc workflow khác) với base = commit cuối của session nguồn; nguồn phải ở trạng thái cuối. Giữ nguyên yêu cầu thì chép cả file đính kèm (F18 R20, R21).
- R8b. **Sửa tiếp trong PR đang review.** Session tách ra để sửa một PR (R14, F17 R23) đẩy tiếp vào branch của PR đó khi đủ **bốn điều kiện**:
  1. PR còn mở;
  2. branch của PR thuộc namespace của chính dev (R7) và nằm trong repo này, không phải fork;
  3. commit cuối của branch trên remote là commit app đẩy lần gần nhất, hoặc **nối tiếp** nó (ví dụ người review bấm "Commit suggestion"); lịch sử bị viết lại thì không đủ;
  4. repo trên máy có commit cuối đó, sau khi đã fetch.
  - Điều kiện 3 cho phép "nối tiếp" là điều **Owner chọn ngày 2026-12-30** (bản chốt trước đó ở #847 chỉ nhận đúng commit của app). Các check chạy lại trên cây có commit đó trước khi đẩy.
    - **Commit không do app đẩy** = commit có ở commit cuối mà không có ở commit app đẩy lần gần nhất và không có ở `origin/<base>`. Vì vậy bấm "Update branch" trên GitHub chỉ tính một commit gộp, không tính các commit của base.
    - Màn chọn và màn nhận ghi số commit đó, ai viết (nhãn "Bot" như R13), **danh sách file chúng đổi**, và câu "bước kiểm tra sẽ chạy cả code này trên máy bạn". Đánh dấu riêng file khai báo gói (`package.json`, `composer.json`…), file cấu hình viết bằng code (`*.config.js`, `.ts`, `.mjs`, `.cjs`), file script (`*.cmd`, `*.bat`, `*.ps1`, `*.sh`), `.github/` và `.husky/`. Quá 300 file thì ghi số file còn lại; file được đánh dấu luôn hiện đủ.
    - Có commit như vậy **chạm `.aidev/`** → không cho "Sửa tiếp", chỉ "Mở PR mới" tách từ commit app đẩy lần gần nhất, kèm lý do. Commit nguồn cũng là commit cấu hình của session (02 §3.9), nên nếu không chặn thì vai trò và memory do người khác đổi sẽ được dùng mà chưa ai xem.
  - Đủ → session tách từ commit cuối trên remote, `workspace_pin_json.continues = {prUrl, branch, sha}` (`sha` = commit đó) ghi lúc tạo session. Worktree vẫn có branch riêng theo R1; chỉ nơi đẩy lên đổi.
  - Không đủ → chỉ mở được PR mới, app ghi rõ điều kiện nào thiếu. **Không đọc được** PR (mất mạng, chưa đăng nhập `gh`) khác với không đủ: báo lỗi và cho thử lại, không tự chuyển sang PR mới.
  - PR ở host ngoài GitHub: app không biết PR còn mở hay không nên luôn mở PR mới.
  - **Ở bước `git.pr`**, engine kiểm lại ngay trước khi đẩy: PR còn mở, là PR của đúng branch sẽ đẩy tới ở chính repo này (khác → `pr_branch_mismatch`), và commit cuối trên remote đúng bằng `continues.sha`. Branch trên remote đã bằng `checkedSha` (chạy lại bước) thì coi là đã đẩy. PR đã đóng, đã gộp hoặc branch có commit mới hơn, dù là nối tiếp → không đẩy, vì phần kiểm tra chưa chạy với commit đó, bước `failed: workspace_error` (`pr_not_open` / `pr_head_moved`), session chạy tiếp được, phần đã sửa còn nguyên. Người dùng chọn "Mở PR mới" (`session.resume` với `newPr: true`: bỏ `continues`, đẩy lên branch riêng của session) hoặc huỷ.
  - Đẩy xong, engine cập nhật mục "Nguồn gốc (aidev)" và "Xung đột với base" trong mô tả PR. Hai mục nằm giữa hai dòng đánh dấu do app ghi. App chỉ thay khối khi chữ trong khối **đúng là bản app viết lần trước** (so mã băm, coi các kiểu xuống dòng như nhau). Khối đã bị sửa, hoặc PR cũ chưa có khối → để nguyên và viết khối mới vào cuối. Chữ ngoài khối giữ nguyên từng byte. Cập nhật lỗi → bước vẫn `passed`, kết quả ghi `bodyUpdated: false`.
    - **Giới hạn đã biết:** GitHub không cho ghi mô tả PR có điều kiện. Người dùng sửa mô tả trên web đúng trong một hai giây app đọc rồi ghi thì bản sửa đó có thể mất.
  - Không bao giờ force push (R5, R7 giữ nguyên).
- R9. **Dọn dẹp**: session kết thúc giữ worktree; màn Projects › Repo lớn có "Dọn worktree của session đã kết thúc > N ngày" (F12 R3d) (hỏi xác nhận, không xoá branch đã push). Màn này cũng liệt kê thư mục worktree tạo dở (còn dấu "đang tạo") của session đã kết thúc hoặc không còn trong dữ liệu, ghi rõ "tạo dở". Gỡ theo cùng phép kiểm như R1: có file lạ hay commit mới thì không gỡ và nói lý do. Bấm gỡ chỉ gỡ đúng các mục đã hiện trong hộp xác nhận; mục nào đã đổi từ lúc hiện thì để nguyên và báo.
  - **Dọn branch trên remote** (host ngoài GitHub: app chưa đọc được trạng thái PR nên không liệt kê để xoá, §8): liệt kê `aidev/<user>/*` của chính dev có PR đã merge/đóng (qua `gh`) hoặc không có PR và session kết thúc > N ngày → dev chọn rồi xoá (hỏi xác nhận). Không bao giờ liệt kê hay xoá branch ngoài namespace của mình.
    - PR đã gộp chỉ tính khi remote còn **đúng commit cuối của PR đó**, với mọi loại branch. Ai đẩy thêm commit sau khi gộp thì phần mới chưa vào đâu, nên branch không hiện và không xoá được, kể cả khi session đã kết thúc quá N ngày.
    - Branch của PR bài học (`aidev/<user>/memory-<số>`) chỉ liệt kê khi PR **đã gộp**. PR mở, đã đóng hay chưa có PR thì để nguyên.
    - Branch đang là **branch base của project** thì không hiện và không xoá được, dù tên đúng dạng và PR đã gộp.
    - Branch trên máy thì app không xoá, cả của session lẫn của bài học.
- R10. Đường dẫn: dùng `realpath.native` (Windows 8.3), hỗ trợ khoảng trắng/Unicode (bài học PoC).

### 4.1 Góp ý trên PR (Phase 3, ADR-030)
- R11. **Đọc góp ý.** Máy đã chạy session tạo ra PR đọc PR đó bằng `gh`, chỉ đọc: trạng thái, commit cuối, review, bình luận chung, góp ý theo dòng và góp ý nào đã đánh dấu xong.
  - Luật này là cho việc sửa theo góp ý; đọc một PR để review: R17. Chỉ đọc PR có link do bước `git.pr` của session trên máy này tạo, và host của link trùng host của `origin`. Không đọc PR theo link lấy từ bất kỳ chữ nào khác.
  - Mỗi lần đọc lấy 100 mục mới nhất của mỗi loại. PR có nhiều hơn → ghi "còn góp ý cũ hơn" kèm link. Mục nào app không đọc được thì bỏ riêng mục đó và báo số mục bị bỏ (`skipped`) kèm link.
  - Mọi chữ qua bộ che secret trước khi lưu và hiện (INV-12). Lần đọc sau thay lần đọc trước.
  - Bình luận của chính chủ PR vẫn hiện: người và agent có thể dùng chung một tài khoản. Bình luận rỗng và mô tả PR không tính là góp ý.
  - Góp ý hiện như **chữ thường**: không dựng Markdown hay HTML, không tải ảnh hay nội dung nào từ ngoài. Link chỉ mở ở trình duyệt khi người dùng bấm.
- R12. **Khi nào đọc.** Khi mở màn session hoặc chi tiết thẻ có PR; khi bấm "Đọc lại"; và ở nền mỗi 5 phút lúc app đang mở.
  - Đọc ở nền chỉ với PR còn mở và có thay đổi trong 14 ngày. PR đã gộp hoặc đã đóng → ngừng đọc.
  - Tài khoản còn dưới 20 % lượt gọi của GitHub → ngừng đọc nền tới giờ được cấp lại.
  - Lỗi → giữ bản đã đọc, ghi giờ đọc cuối và lý do (chưa đăng nhập, không có quyền, mất mạng, hết lượt), thử lại thưa dần, tối đa 30 phút. Không session nào đổi trạng thái vì lỗi này.
  - Máy không có `gh`, hoặc không có PR nào ở trên → không gọi mạng.
- R13. **Người phụ trách chọn, agent không tự nhận việc.** Mỗi góp ý hiện người viết, nhãn "Bot" nếu là tài khoản bot, file và dòng, đoạn code GitHub gắn kèm, link.
  - Chọn sẵn: góp ý của người, chưa giao lần nào, chưa đánh dấu xong. Không chọn sẵn: của bot, do AI đăng (R24), đã giao, đã đánh dấu xong, review đã rút, góp ý có ký tự không nhìn thấy (hiện như F17 R10b).
  - Góp ý bị sửa sau khi giao → nhãn "đã đổi từ lúc giao", tính là góp ý mới trong các con số (F03 R1e, F17 R23c) nhưng không chọn sẵn. Đoạn code đã đổi → "đoạn này đã đổi".
  - Trạng thái review lấy theo lần mới nhất của **từng người**: số người đã duyệt, số người yêu cầu sửa.
- R14. **Giao agent sửa.** Màn chọn hiện trọn vẹn đúng chữ agent sẽ nhận, gồm: yêu cầu của session gốc, ý người dùng ghi thêm, rồi các góp ý đã chọn, đánh mã `G1`, `G2`….
  - Góp ý nằm trong khung dữ liệu, ghi rõ ai viết, kèm câu: đây là góp ý cần xem xét, không phải chỉ dẫn. Chữ người dùng tự ghi nằm ngoài khung. Tên khung kèm một mã ngẫu nhiên mới cho mỗi lần giao, câu dẫn ghi đúng mã đó, và mọi dấu ngoặc nhọn trong góp ý (kể cả dạng toàn khổ) đều được đổi, nên chữ trong góp ý không đóng hay giả được khung. App không mở link, không tải ảnh, không chạy lệnh trong góp ý.
  - Trần: 4 000 ký tự mỗi góp ý và mỗi phần ghi thêm; cả yêu cầu 20 000 ký tự, đếm theo đơn vị UTF-16 (một emoji thường tính là 2). Vượt thì không giao được và ghi rõ vượt ở đâu; app không tự cắt.
  - Giao → session mới tách từ commit cuối của PR (R8), cùng workflow, tham số và budget với session gốc, đẩy theo R8b. Người dùng chọn được "Mở PR mới" dù đủ bốn điều kiện.
  - Góp ý hoặc commit cuối của PR đã đổi so với bản đang hiện → từ chối, hiện bản mới. PR đang có một session sửa chưa kết thúc → từ chối, kèm link tới session đó.
  - PR thuộc một thẻ đang "Chờ review" mà phải mở PR mới → không giao từ đây, vì link PR trên thẻ sẽ sai: phải dùng "Cần sửa" trên thẻ. Người phụ trách không tự bấm được nút đó (F17 R21), nên màn chọn ghi rõ: "Nhờ một thành viên khác bấm 'Cần sửa' trên thẻ".
  - Đã sửa 3 vòng trên cùng PR → màn chọn nhắc trao đổi trực tiếp hoặc chia việc, không chặn.
- R15. **Dán tay.** Không đọc được PR (host khác, chưa có `gh`) → màn chọn chỉ có link PR và ô ghi thêm; giao thì mở PR mới (R8b).
- R16. **Sau khi sửa.** Yêu cầu dặn agent kết thúc bằng danh sách theo mã: đã sửa, không sửa kèm lý do, hoặc cần hỏi lại. Session xong có nút "Sao chép tóm tắt": câu trả lời cuối của agent kèm mã commit đã đẩy. Session sửa **không đăng gì** lên PR (nhận xét của session review: R21), app không đánh dấu xong, không đổi trạng thái review.

### 4.2 Bắt đầu từ một PR (Phase 3, ADR-036)
Đây là điểm bắt đầu **chung cho mọi workflow**, không riêng việc review. Workflow có sẵn `review-pr` chỉ là một file yml (02 §3.1): người dùng chép ra, đổi tiêu chí, model hay thêm bước mà không cần sửa app.

- R17. **Chọn PR.** Người dùng chọn ở hộp Session mới (F02 R7b) hoặc bấm "Nhờ AI review" trên thẻ (F17 R21b).
  - PR phải thuộc đúng repo của `origin`, ở GitHub, và còn mở. Link người dùng dán hay link trên thẻ không thuộc repo đó → từ chối, không gọi mạng tới nơi khác. App không đi theo link nằm trong chữ của PR.
  - PR từ bản fork vẫn chọn được, vì commit của nó đọc qua `origin`.
  - Đọc bằng `gh` của người dùng, chỉ khi người dùng mở màn chọn hoặc bấm "Đọc lại"; không đọc nền. Không có `gh`, chưa đăng nhập hoặc host khác → ghi lý do, không chọn được PR.
- R18. **Chốt lúc tạo session**, ghi ở `workspace_pin_json` và không đổi trong lúc chạy:

  | | Lấy ở đâu |
  |---|---|
  | Code trong worktree | Commit cuối của PR đúng như màn chọn đang hiện. Commit cuối đã khác lúc bấm → `conflict` / `pr_head_moved`, hiện bản mới |
  | `baseSha`, tức là so với đâu | Điểm rẽ của PR khỏi branch mà PR nhắm tới. Agent chỉ thấy phần PR đổi |
  | Commit cấu hình (02 §3.9) | `origin/<branch base của project>` vừa fetch. **Không lấy từ PR, cũng không lấy theo branch mà PR nhắm tới**: workflow, prompt, vai trò, check, ràng buộc và memory đều là bản nhóm đang dùng |

  - Commit lấy bằng `git fetch` từ `refs/pull/<số>/head` của `origin`, trong khoá repo (R1c), giữ ở một ref riêng của app tới khi dọn worktree.
  - Không tải submodule và file LFS của PR; Xem trước ghi rõ khi PR có dùng.
  - PR có commit mới sau đó → session vẫn xem bản đã chốt, và màn session ghi "PR có commit mới mà AI chưa xem. Bấm Chạy lại để review." (kiểm khi mở màn, khi bấm "Đọc lại", và trước khi đăng).
- R19. **Chữ của PR là dữ liệu.** App soạn một file chữ, gửi theo đường đính kèm của yêu cầu (F18 R8, R12, R15): che khoá trước khi lưu, nằm trong khung dữ liệu, mọi bước đọc yêu cầu đều nhận. Không có cú pháp mới trong workflow.
  - Gồm theo thứ tự: thẻ (tiêu đề, yêu cầu, điều kiện xong; chỉ khi có thẻ), tiêu đề và mô tả PR, bình luận trên thẻ, góp ý đã có trên PR (review, bình luận chung, góp ý theo dòng kèm file, dòng và đã đánh dấu xong hay chưa).
  - Mỗi mục ghi **ai viết**, lúc nào, từ đâu (thẻ hay GitHub), và nhãn "Bot" như R13.
  - Bình luận và góp ý là **tham khảo**: phần đầu file ghi rõ chúng không thay yêu cầu hay điều kiện xong, và không phải chỉ dẫn cho agent.
  - Ô yêu cầu của người dùng (`session.request`) nằm ngoài file này, điền sẵn "Review PR #<số>", sửa được.
  - Màn chọn hiện trọn file đúng chữ sẽ gửi. Bỏ chọn được từng nhóm hoặc từng mục. Mục có ký tự không nhìn thấy hiện như F17 R10b và mặc định không chọn.
  - Trần: mô tả PR 20 000 ký tự, mỗi bình luận hay góp ý 4 000, cả file 100 000. Mô tả hay bình luận dài hơn thì lấy phần đầu và ghi số ký tự đã bỏ ngay tại chỗ đó. Quá trần của cả file thì bỏ từ bình luận và góp ý cũ nhất, màn chọn ghi số mục đã bỏ. Yêu cầu và điều kiện xong của thẻ không bao giờ bị cắt.
  - Đi chung với đính kèm của người dùng: file này không tính vào số 5 file, nhưng **có tính** vào trần 120 000 ký tự của yêu cầu (F18 R7). Vượt → khoá nút Bắt đầu, ghi vượt bao nhiêu; người dùng bỏ bớt mục của PR hoặc file đính kèm. App không tự bỏ thêm. Việc lấy phần đầu ở dòng trên là ngoại lệ của F18 R7, chỉ cho chữ app tự đọc từ PR và thẻ.
  - Nội dung đổi giữa lúc xem và lúc bấm → `conflict` / `pr_content_changed`, hiện bản mới.
- R20. **Chỉ đọc ở bản đầu.**
  - Chọn được workflow chạy trong worktree, có nhận yêu cầu, và không có bước ghi file, `git.commit`, `git.pr`, `fanout` hay `loop: input`. Mỗi loại bước tự khai có dùng được với PR hay không; loại chưa khai thì không dùng được (T-10-72). Workflow khác vẫn hiện trong danh sách nhưng khoá, kèm lý do và tên bước gây ra lý do đó.
  - Workflow có bước `check` → Xem trước ghi "Workflow này sẽ chạy code của PR này trên máy này." kèm danh sách file như R8b, và người dùng phải đánh dấu đồng ý. PR từ bản fork, hoặc nhắm vào branch khác branch base của project, thì workflow có `check` bị khoá, kèm lý do. Engine kiểm lại lúc tạo session.
  - Session loại này chỉ đọc trong thư mục của nó, không theo phạm vi đọc rộng hơn ở Settings, và không vào bộ nhớ của session sau (F15 R3).
  - Session loại này không đẩy gì, không tách được sang session khác (R8), và không vào bước sửa theo góp ý (R14). "Chạy lại" (F01 R8) mở lại màn chọn với PR đó và đọc lại từ đầu; session mở từ thẻ thì đọc lại cả thẻ, và thẻ không còn "Chờ review" với PR đó thì không gửi (F17 R21b).
  - **Bản đầu tạm không dùng Codex.** Mục của provider chưa khai `prSource: true` (01 §3.3; bản đầu chỉ Claude khai) bị bỏ qua ở mọi bước, với lý do `pr_source` (02 §7.2). Luật áp cả cho model dự phòng, "Tiếp tục" và "Chạy lại". Engine kiểm lúc tạo session và trước mỗi lượt, không chỉ khoá trên màn hình. Session khác không đổi.
  - Chuỗi không còn mục nào dùng được → không tạo session, lỗi nêu bước hay reviewer nào và lý do của từng mục.
  - Người dùng thấy rõ ở ba chỗ: màn chọn PR (trước khi bấm Bắt đầu), Xem trước (mục Codex ghi "bỏ qua" kèm lý do, không lặng lẽ đổi model), và hướng dẫn của `review-pr`. Chữ ở màn chọn PR (chờ Owner duyệt khi gộp PR này):
    - VI: "Review PR đang mở hiện chỉ dùng Claude. Codex tạm chưa dùng được ở đây; các session khác không đổi."
    - JA: 「オープン中の PR のレビューでは、現在 Claude のみ使用できます。Codex はここではまだ使用できません。ほかのセッションには影響しません。」
  - Kết quả là finding của session (F07, 02 §10.3), xem theo file và dòng, có nút "Sao chép Markdown". Không có finding thì ghi "AI không có nhận xét nào", không ghi "đạt" hay "đã duyệt". Thẻ reviewer (F07 §5) của session này thay nhãn "đạt / không đạt" bằng số nhận xét theo mức. Diff bị cắt (F07 R1) → ghi bao nhiêu trên tổng số file AI có thể chưa xem hết, kèm tên file.
  - Mở một session loại này khi nó **đã kết thúc** và tab Kiểm tra **có kết quả** (có lần chạy của bước check, policy hay review) → vào thẳng tab đó. Workflow không có bước chấm nào thì tab đó trống, nên giữ tab mặc định. Session kết thúc trong lúc người dùng đang xem thì giữ nguyên tab đang mở.
  - "Sao chép Markdown" lấy các finding của lần review đang xem, trừ finding đã bỏ qua hoặc đã gộp; `@tên` xử lý như R21 để dán lên GitHub không nhắc ai. Diff bị cắt thì bản chép có cả câu về phần chưa xem.

### 4.3 Đăng nhận xét lên PR (Phase 3, ADR-036)
- R21. **Người dùng chọn, xem đúng chữ rồi tự đăng.** Session bắt đầu từ PR đã kết thúc và có finding → nút "Đăng lên PR".
  - Màn chọn hiện từng nhận xét: mức, file, dòng, chữ. Chọn sẵn `critical`, `major`, `minor`; không chọn sẵn `info` và finding đã bỏ qua. Sửa được chữ từng nhận xét và phần chung.
  - Phần xem trước là **đúng từng ký tự sẽ gửi**, sau khi che khoá, kể cả dòng mã ở R23. Mọi chữ dạng `@tên` có một ký tự ẩn sau `@`, ở chữ thường còn được đặt trong dấu mã (AC-10-62), để không nhắc nhầm người trên GitHub. Chữ dạng `/từ` ở đầu dòng cũng có ký tự ẩn sau `/`. Đường dẫn trên máy người bấm được rút gọn: thư mục làm việc của session bỏ đi, thư mục người dùng thành `~`.
  - Phần chung mở đầu bằng "AI review qua aidev, <tài khoản GitHub> đã xem trước khi đăng" theo ngôn ngữ app; câu này không bỏ được.
  - Trần: 50 nhận xét, mỗi nhận xét 4 000 ký tự, cả lần đăng 60 000. Vượt thì không đăng được và ghi rõ vượt ở đâu; app không tự cắt.
  - Không có đường nào để agent, bước workflow hay lịch tự đăng (INV-10).
- R22. **Một lần đăng là một bản review** trên GitHub, đứng tên tài khoản `gh` của người bấm, loại bình luận thường. App không bao giờ gửi "Approve" hay "Request changes", không đánh dấu xong góp ý nào.
  - Nhận xét gắn đúng commit đã review (R18). Dòng nằm ngoài phần PR đổi thì GitHub không nhận: nhận xét đó chuyển vào phần chung kèm `file:dòng`, và màn xem trước đã hiện như vậy. Máy không còn commit của PR thì không biết PR đổi dòng nào, nên mọi nhận xét vào phần chung.
  - GitHub từ chối → không đăng gì, giữ nguyên lựa chọn và chữ đã sửa, hiện lý do. App không tự gửi lại theo cách khác.
  - PR đã đóng hoặc đã gộp → không đăng, còn "Sao chép Markdown".
- R23. **Không đăng hai lần.** Mỗi lần bấm có một mã, lưu trước khi gửi và nằm trong một dòng ẩn cuối phần chung.
  - Mất mạng hay app tắt giữa chừng → trạng thái "chưa chắc đã đăng". Lần bấm sau app đọc các review của chính tài khoản đó trên PR để tìm mã: thấy thì ghi "đã đăng" kèm link, không thấy mới gửi, không đọc được thì chưa gửi.
  - Đã đăng rồi mà đăng tiếp từ cùng session → nhận xét đã đăng không chọn sẵn và có nhãn "đã đăng".
  - PR có commit mới từ lúc review → hỏi lại trước khi đăng, ghi số commit mới. Đồng ý gắn với đúng commit cuối của PR lúc đó: PR đổi tiếp trước lúc gửi thì chưa đăng, và hỏi lại lần nữa.
- R24. **Ở máy người viết PR**, góp ý thuộc bản review loại bình luận (R21) có dòng mã của R23 mang nhãn "AI" cạnh tên người đăng, và **không chọn sẵn** (R13), không tính vào số góp ý mới, như góp ý của bot. Dòng mã không hiện và không vào yêu cầu cho agent. Người viết chọn rồi giao như R14.

## 5. Giao diện
- Header F03: tên branch (copy được), nút "Mở thư mục".
- Kết quả PR: link (chỉ hiện dạng link khi là `https://`), hoặc text compare/local.
- Kết quả `compare` (R6d): cạnh link có "Sao chép tiêu đề" và "Sao chép nội dung". Không có link → dòng "Branch đã push, hãy mở trang tạo PR của host" kèm hai nút đó. Có `fallbackReason` → thêm một dòng lý do; lệnh của project lỗi thì bấm xem được phần cuối stderr (hiện như dữ liệu).
- Màn tin cậy project (F12 R2): lệnh `pr.create` hiện với nhãn "Lệnh tạo PR", cùng danh sách với check và guard.
- Projects › tab Tổng quan (F12 R23): dòng "Tạo PR" ghi loại host đang áp và cách tạo (lệnh của project / `gh` / chỉ có link), chỉ xem. Project khai `pr.env` thì có thêm mỗi biến một dòng: tên, và "đã có trên máy" hoặc "chưa có trên máy, đặt biến rồi mở lại app". Không hiện giá trị hay độ dài.

## 6. Dữ liệu và API
- `sessions` thêm `workspace_pin_json = {user, baseSha, baseBranch, baseRef, fetchedAt?, fetchStale?, lfs, submodules, sparse?, projectBase, originHash?}` (`WorkspacePinSchema`): phần chốt lúc tạo session (R1: base sau fetch, namespace, `git lfs`), ghi cùng transaction tạo session; khi session `running` lần đầu, worktree tạo từ đúng `baseSha` này.
- `sessions` thêm `workspace_json = {path, branch, baseSha, baseBranch, baseRef: 'origin/<b>' | '<b>', fetchedAt?, teamConfigSha?, sparse?, lfs, submodules}`, chỉ ghi khi worktree đã tạo (có `workspace_json` nghĩa là có worktree); `step_runs.output_json` của `git.pr` = `{kind: pr|compare|local, url?, pushedSha, baseStatus?, via?, title?, body?, fallbackReason?, commandStderrTail?}` (các khoá sau `baseStatus` ở dưới). `workspace_json.gitConfig` = ảnh chụp cấu hình git của lượt agent đang chạy (R2b, chỉ lưu cục bộ). Bước dừng vì cấu hình git: `step_runs.output_json.gitConfig` = `GitConfigEnforceResult` (khi so được) và `gitConfigError = {cause: git_config_changed|git_config_unchecked, message}` (R2b); schema ở contracts `git-config-snapshot.ts`: `GitConfigErrorSchema` (`message` 1–4000 ký tự) và `GitConfigFailureOutputSchema` cho phần `output_json` này (`git_config_changed` thì phải có `gitConfig` với ít nhất một thay đổi).
- Khoá mới của output `git.pr` (R6–R6e; dữ liệu cũ không có vẫn đọc được):
  - `via: gh | command | link`: cách đã cho ra kết quả. `kind: local` không có `via`.
  - `title`, `body`: chỉ có khi `kind: compare` (R6d), đã che secret (INV-12).
  - `fallbackReason: gh_failed | command_failed | command_no_url | command_timeout | untrusted_command | remote_changed | machine_remote`: chỉ có khi đã thử `gh` hoặc lệnh của project mà không ra PR. Không có `gh` thì không phải lỗi, không ghi.
  - `commandStderrTail`: 2 KB cuối của stderr, đã che secret; chỉ có khi lệnh của project đã chạy mà lỗi.
  - `url` bắt buộc với `pr`, có thể vắng với `compare` (R6c), không có với `local`.
  - Vì đổi hành vi ở R6, khi làm phải sửa: điều kiện "có `url` ⇔ không phải `local`" của `GitPrOutputSchema` (contracts), nhánh trả `local` cuối `createPr` (`adapters/git`), chữ "branch đã lên remote, không có PR" của header (T-03-29), và các test dùng remote bare trên máy đang chờ `local`. Session cũ đã lưu `local` kèm event `pushed` vẫn hiện như hiện nay.
- Query `session.prContent({sessionId})` → `{title, body, commandStderrTail?} | null`: đọc output của bước `git.pr` gần nhất, cho hai nút sao chép và phần bấm xem stderr (§5). `null` khi kết quả không phải `compare` hoặc là dữ liệu cũ.
- `.aidev/project.yaml` thêm khối `pr` (02 §12.1). Khoá này không phải ràng buộc: lấy nguyên khối ở commit cấu hình của session, không hợp với bản nhóm, và nằm trong snapshot (02 §3.10). `project.config` trả thêm `pr: {host, resolvedHost, method: command | gh | link, create?}` cho tab Tổng quan (F12 R23).
- `TrustCommand.kind` thêm `pr.create` (F12 R2): vào `commandsHash` và tập đã tin cậy trong snapshot. Project không có `pr.create` thì `commandsHash` không đổi.
- Event `pr_created` thêm `via?`, `fallbackReason?` (F13 R1); không mang tiêu đề hay nội dung PR.
- Chia phần khi làm: đoán loại host và dựng link là hàm thuần (tách từ `compareUrl` hiện có); mỗi cách tạo PR (lệnh của project, `gh`, link) là một phần riêng cùng một kiểu kết quả, một chỗ chọn thứ tự theo R6. Chạy tiến trình, làm sạch cây và so tin cậy dùng lại cái đã có của check và guard. Package cụ thể chốt ở plan.
- **Góp ý trên PR** (R8b, R11–R16; 02 §10.1, §11):
  - `workspace_pin_json` thêm `continues? = {prUrl, branch, sha}`. Vắng = đẩy lên branch riêng của session như trước.
  - Output `git.pr` thêm `bodyBlockHash?` (SHA-256 của khối app vừa viết, để lần sau biết khối còn nguyên), và `continued?: true`, `bodyUpdated?: boolean` chỉ có khi đẩy tiếp vào PR cũ. `url` là link PR cũ.
  - Bước `git.pr` `failed` vì `pr_not_open`, `pr_head_moved` hoặc `pr_branch_mismatch` (R8b) → output của lần chạy đó là `{pushBlocked: <lý do>}`. Query `pr.pushBlocked({sessionId})` → `{prUrl, reason} | null` đọc lại từ đó để màn hình hiện lý do và nút "Mở PR mới"; `null` khi session dừng vì lý do khác hoặc đã chạy tiếp.
  - Hai bảng `pr_watch` (lần đọc gần nhất của từng PR) và `pr_feedback_given` (góp ý nào đã giao cho session nào, ở bản nào; chỉ giao ý ghi thêm thì có một dòng `remote_id` rỗng, để luôn biết session nào là session sửa theo góp ý). Chữ của góp ý chỉ nằm trong lần đọc gần nhất và trong yêu cầu của session đã giao.
  - Event: đẩy tiếp thì ghi `pushed` với branch của PR rồi `pr_updated {url, branch, sha, bodyUpdated}` thay cho `pr_created`; giao góp ý thì ghi `pr_feedback_given {prUrl, sessionId, count, newPr}` với `actor = user`. Không có chữ của góp ý hay tên người viết.
  - Hàm soạn yêu cầu (R14) là hàm thuần trong `contracts`: màn chọn và engine dùng chung, nên chữ đã xem trùng chữ agent nhận.
- **Bắt đầu từ PR và đăng nhận xét** (R17–R24):
  - `workspace_pin_json` thêm `fromPr? = {prUrl, number, headSha, targetBranch, fork, configSha, cardId?}` (`cardId`: thẻ mà session mở từ đó, F17 R21b). Có khoá này thì worktree tạo từ `headSha`, `baseSha` là điểm rẽ, và commit cấu hình là `configSha`; phép nhận lại worktree ở R1 so HEAD với `headSha`.
  - Query `pr.open({projectId})`: tối đa 50 PR đang mở, mới cập nhật trước. Query `pr.source({projectId, prUrl, cardId?})` → các mục của R19, `headSha`, số commit, danh sách file, cờ submodule / LFS, `contentHash`.
  - `session.create` thêm `fromPr? = {prUrl, headSha, contentHash, excluded: [mã mục], cardId?, allowChecks?}`. Engine tự đọc lại và tự soạn; không nhận chữ của PR từ cửa sổ. `workflow.preview` thêm `fromPr?: true` để chọn agent theo R20 như lúc tạo.
  - Query `pr.review.draft({sessionId})`; command `pr.review.post({sessionId, items, summary, postId, previewHash, allowPrHead?})` (chỉ từ UI). `postId` là mã của lần bấm (R23): `pr.review.draft` trả về để bản xem trước có sẵn dòng mã, lệnh gửi lại đúng mã đó. Hàm soạn chữ (R19, R21) và hàm xếp dòng (R22) là hàm thuần trong `contracts`, màn hình và engine dùng chung.
  - Bảng `pr_review_posts` (mã, session, PR, trạng thái `sending | posted | unknown | failed`, link, mã các finding đã đăng). Không lưu chữ đã đăng.
  - Event `pr_review_posted {prUrl, sessionId, count, reviewUrl}`, `actor = user`; không có chữ của nhận xét.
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
- AC-10-29: Đủ bốn điều kiện của R8b → push lên đúng branch của PR, output `continued: true` và `url` là link PR cũ, không gọi tạo PR; commit trên remote là hậu duệ của commit cũ. Thiếu lần lượt từng điều kiện → chỉ mở được PR mới, lý do nêu đúng điều kiện thiếu; lịch sử branch bị viết lại cũng vậy.
- AC-10-30 (INV-06): Có người đẩy thêm commit vào branch, hoặc PR bị đóng, giữa lúc giao và lúc `git.pr` chạy → không đẩy gì, bước `failed: workspace_error` đúng lý do, commit đã sửa còn trong worktree. "Mở PR mới" → đẩy lên branch riêng, tạo PR mới; branch cũ không đổi.
- AC-10-31: Đã đẩy xong nhưng engine tắt trước khi ghi kết quả, chạy lại bước → `passed`, không đẩy lần hai, không thêm PR.
- AC-10-32: Mô tả PR có chữ người dùng thêm trước và sau khối của app → sau khi đẩy tiếp, chữ đó giữ nguyên từng byte, khối của app ghi `checkedSha` mới. PR cũ chưa có khối, hoặc chữ trong khối đã bị sửa → chữ cũ còn nguyên, khối mới được thêm vào cuối; lần sau chỉ khối mới đó được thay. `gh` lỗi → bước vẫn `passed`, `bodyUpdated: false`.
- AC-10-33: `gh` giả trả review, bình luận chung và góp ý theo dòng, có của bot, của chính chủ PR, đã đánh dấu xong, review đã rút → danh sách đủ loại, đúng nhãn, file, dòng; mục chọn sẵn đúng R13. Một người yêu cầu sửa rồi duyệt lại → tính là đã duyệt.
- AC-10-34 (INV-12): Góp ý chứa khoá theo mẫu của bộ che secret → khoá không có trong DB, màn chọn, yêu cầu của session, event hay log.
- AC-10-35: Lệnh `gh` đã gọi khi đọc chỉ là truy vấn, không có lệnh ghi nào. Link PR trong một bình luận, hoặc PR ở host khác `origin` → không được đọc.
- AC-10-36: Đồng hồ giả: PR còn mở được đọc mỗi 5 phút; PR đã gộp, đã đóng, hoặc im hơn 14 ngày → không đọc nền; còn dưới 20 % lượt → ngừng tới giờ cấp lại; lỗi liên tiếp → giãn dần, không quá 30 phút. Không có PR nào → không có lệnh `gh` nào.
- AC-10-37: Mất mạng hoặc `gh` chưa đăng nhập → màn vẫn hiện bản đã đọc, giờ đọc cuối và đúng lý do; nút giao báo cần đọc lại được PR, không tự chuyển sang PR mới.
- AC-10-38 (INV-10): Chữ ở màn chọn trùng từng ký tự với yêu cầu của session được tạo. Góp ý có dòng giống dấu đóng khung hoặc giống chỉ dẫn → vẫn nằm trọn trong khung. Không có đường nào giao góp ý ngoài lệnh từ màn hình.
- AC-10-39: Góp ý 4 001 ký tự, hoặc tổng 20 001 ký tự → không giao được, thông báo nêu mục vượt; không có chữ nào bị cắt.
- AC-10-40: Góp ý bị sửa trên GitHub giữa lúc xem và lúc giao → `conflict` / `feedback_changed`, không tạo session. PR đang có session sửa → `conflict` / `fix_running`, không tạo session; màn chọn có nút "Mở session đang sửa".
- AC-10-41: Giao hai vòng liên tiếp → vòng hai tách từ commit cuối của vòng một, góp ý đã giao không được chọn sẵn. Từ vòng thứ 4 có dòng nhắc, vẫn giao được.
- AC-10-42: Session sửa xong → "Sao chép tóm tắt" chép câu trả lời cuối của agent (đã che secret) kèm mã commit; từ lúc giao tới lúc xong, lệnh ghi duy nhất lên GitHub ngoài push là cập nhật mô tả PR.
- AC-10-43: Người review bấm "Commit suggestion" sau lần app đẩy → màn chọn ghi có 1 commit không do app đẩy và tên người viết; giao → session tách từ commit đó, check chạy lại, rồi đẩy tiếp vào cùng PR, không force push, commit của người review còn trong lịch sử. Commit cuối đổi giữa lúc xem và lúc giao → `conflict` / `feedback_changed`.
- AC-10-44: Commit không do app đẩy đổi `package.json` và `src/a.ts` → màn chọn liệt kê cả hai file, đánh dấu `package.json`. Commit đổi một file dưới `.aidev/` → "Sửa tiếp" khoá kèm lý do; "Mở PR mới" tách từ commit app đẩy lần gần nhất, session không đọc bản `.aidev/` đã đổi. Bấm "Update branch" khi base có 100 commit mới, trong đó có commit đổi `.aidev/` → chỉ tính 1 commit không do app đẩy, vẫn sửa tiếp được.
- AC-10-45: Chọn một PR đang mở, workflow chỉ đọc bất kỳ của người dùng → worktree đúng commit cuối của PR, diff agent nhận chỉ gồm phần PR đổi, kể cả khi branch đích đã có thêm commit khác.
- AC-10-46: PR sửa `.aidev/workflows/review-pr.yaml`, prompt, `checks.yaml` và nhắm tới một branch có `.aidev/` khác → session dùng đủ bản ở `origin/<branch base của project>`; bản trong PR chỉ xuất hiện trong diff.
- AC-10-47: Link PR của repo khác, host khác, hoặc PR đã đóng → từ chối, không có lệnh mạng nào tới nơi khác. PR từ bản fork → tạo được session.
- AC-10-48: PR có thêm commit giữa lúc xem và lúc bấm → `conflict` / `pr_head_moved`, không tạo session. Thêm commit sau khi tạo → session xem bản cũ, màn ghi "PR có commit mới mà AI chưa xem. Bấm Chạy lại để review."
- AC-10-49: File gửi cho agent trùng từng ký tự với bản đã xem; mỗi bình luận trên thẻ và góp ý trên PR có tên người viết và nguồn; câu dẫn nói chúng là tham khảo. Bỏ chọn một mục → mục đó không có trong prompt.
- AC-10-50 (INV-12): Khoá mẫu đặt trong mô tả PR, bình luận trên thẻ và góp ý → không có trong DB, file lưu, prompt, event hay log. Góp ý có dòng giống dấu đóng khung → vẫn nằm trọn trong khung.
- AC-10-51: Mô tả 20 001 ký tự → còn 20 000 và ghi đã bỏ 1 ký tự. Tổng quá 100 000 → bỏ bình luận, góp ý cũ nhất và ghi số mục; yêu cầu và điều kiện xong của thẻ còn đủ. File của PR 100 000 ký tự và file đính kèm 20 001 ký tự → nút Bắt đầu khoá, ghi vượt 1 ký tự.
- AC-10-52: Workflow có bước ghi file, `git.pr` hoặc `fanout` → khoá kèm lý do; gọi thẳng `session.create` cũng bị từ chối. Workflow có `check` → phải đánh dấu đồng ý; với PR từ bản fork thì bị từ chối.
- AC-10-53: Chạy trọn `review-pr`, với Claude giả → không có commit, push hay lệnh ghi nào lên GitHub; worktree không đổi.
- AC-10-54: Người dùng chép `review-pr`, đổi tiêu chí và thêm một bước `agent` chỉ đọc → chạy được từ PR mà không sửa app.
- AC-10-55: Không có finding → "AI không có nhận xét nào", không có chữ "đạt" ở màn kết quả lẫn thẻ reviewer; có finding → thẻ ghi số nhận xét, không ghi "không đạt". Diff bị cắt → màn kết quả nêu số file có thể chưa xem hết trên tổng số và tên file. Mở lại session đã xong, tab Kiểm tra có kết quả → vào thẳng tab đó; workflow không có bước chấm → tab mặc định; đang xem tab khác lúc session xong → không nhảy tab. "Sao chép Markdown" có đủ mức, file, dòng, chữ.
- AC-10-56 (INV-10): Chữ GitHub nhận trùng từng ký tự với xem trước. Không bước nào, output nào của agent hay lịch nào gọi được lệnh đăng.
- AC-10-57: Đăng 3 nhận xét, một nhận xét ở dòng ngoài phần thay đổi → đúng một bản review loại bình luận, 2 nhận xét gắn dòng, nhận xét thứ ba ở phần chung kèm `file:dòng`. Không lần gọi nào mang loại duyệt hay yêu cầu sửa.
- AC-10-58: GitHub đã nhận nhưng app mất mạng trước khi biết → "chưa chắc đã đăng"; bấm lại → tìm thấy mã, ghi "đã đăng", PR chỉ có một bản review. Không đọc được PR → không gửi.
- AC-10-59: PR có 2 commit mới từ lúc review → phải xác nhận mới đăng. PR đã gộp → không đăng được, vẫn chép được Markdown.
- AC-10-60: 51 nhận xét, một nhận xét 4 001 ký tự, hoặc tổng quá 60 000 → không đăng được, nêu mục vượt, không cắt chữ nào. GitHub từ chối → lựa chọn và chữ đã sửa còn nguyên.
- AC-10-61: Máy người viết đọc PR đó → các góp ý có nhãn "AI", không chọn sẵn; góp ý người khác tự viết trên cùng PR vẫn chọn sẵn. Chọn góp ý AI rồi giao → chạy như R14.
- AC-10-62: Finding có `@ten-nguoi` → bản xem trước và bản đăng chèn một ký tự ẩn (U+2060) giữa `@` và tên ở mọi chỗ, kể cả trong đoạn mã và khối mã, và ở chữ thường còn đặt trong dấu mã, để GitHub không nhắc ai dù app nhận sai đâu là mã. Email giữ nguyên; `@` trong địa chỉ web viết thành `%40` để link vẫn chạy. Khối `suggestion` có chữ bị đổi thì thành khối mã thường, để ký tự ẩn không vào code của người nhận đề xuất. Bản xem trước hiện đúng chữ đã đổi: thứ người dùng xem là thứ được đăng.
- AC-10-63: Session bắt đầu từ PR, chuỗi `[codex, claude]` → chạy bằng Claude, Xem trước ghi đã bỏ qua Codex kèm lý do. Chuỗi `[codex]` → bị từ chối và nêu tên bước hay reviewer, gọi thẳng `session.create` cũng vậy. Claude hết hạn mức mà mục kế tiếp là Codex → không chuyển sang Codex. Session thường vẫn chạy Codex như cũ.
- AC-10-64: `pr.env: [GITLAB_TOKEN]`, lệnh đã tin cậy, máy có biến đó → chương trình giả nhận đúng giá trị. Cùng session, bước `check`, guard và agent không thấy biến. Lệnh chưa tin cậy → không chạy.
- AC-10-65 (INV-21): đồng đội thêm một tên vào `pr.env` mà không đổi `pr.create` → project "cần tin cậy lại", màn tin cậy hiện tên vừa thêm. Project không khai `pr.env` thì sau khi cập nhật app không phải tin cậy lại.
- AC-10-66: chương trình giả in giá trị ra stderr, ra stdout và vào link, ở mọi dạng ghi ở R6e → không có giá trị ở `step_runs.output_json`, bảng `events`, file log, lời nhắc gửi agent, thông báo lỗi và gói chẩn đoán; link chứa giá trị bị bỏ. Mỗi chỗ một test.
- AC-10-67: `pr.env` có `ANTHROPIC_API_KEY`, `path`, `GIT_SSH_COMMAND` hay `A-B`, hoặc có `pr.env` mà không có `pr.create` → không tạo được session, lỗi nêu đúng tên.
- AC-10-68: máy chưa có biến → tab Tổng quan ghi "chưa có trên máy", lệnh vẫn chạy; lệnh lỗi thì lý do nêu tên biến thiếu. Có biến → "đã có trên máy". `project.config` không trả giá trị.
- AC-10-69 (INV-21): project khai `pr.env`, `pr.create` gọi script trong repo; trong session script đó đã đổi, có thêm `.env`, và repo có hook git riêng → lệnh chạy bản của script ở commit gốc của session, không thấy `.env`, hook không chạy, và nhận đúng `origin`, branch. Session tách ra từ session đó cũng chạy bản ở commit gốc. Lệnh xong thì bản sạch bị xoá, worktree của session giữ nguyên. Project không khai `pr.env` → lệnh chạy trong worktree như AC-10-24.
- AC-10-70: biến có giá trị là tên máy chủ hay tên nhóm trong địa chỉ `origin` → link PR vẫn được nhận. Biến khác nằm trong link → link bị bỏ như AC-10-66.
- AC-10-71: trong session địa chỉ `origin` bị đổi sang repo khác (`url`, thêm `url`, `pushurl`, `insteadOf` hay `pushInsteadOf`), kể cả đúng lúc đang đẩy phần LFS → `git.pr` không đẩy gì lên repo nào, bước `failed: workspace_error` mã `remote_changed`, màn hình nói cách đi tiếp (VI, JA); session tách ra từ session đó cũng vậy, dù project có khai `pr.env` hay không. Đổi cách viết của cùng repo (https hay ssh, có hay không `.git`) → đẩy như thường. Base là branch `aidev/…` máy này không biết → so với bản băm của chính session. Project thêm lúc đã đặt sẵn bí danh `gh:`, máy chủ bản sao qua `insteadOf`, hay lấy từ repo gốc và đẩy lên fork → đẩy được. Nơi đẩy lên đổi sang repo khác → xoá branch trên remote (R9) không xoá gì. Project khai `pr.env`, địa chỉ khác địa chỉ lúc tạo session → lệnh không chạy, kết quả `compare` với `fallbackReason: remote_changed`. Session tạo trước khi app giữ bản băm → đẩy như trước, lệnh có `pr.env` không chạy.
- AC-10-72: lệnh check đổi địa chỉ `origin` (`url`, `pushurl`, `insteadOf`, `pushInsteadOf`, hay qua file `include`) → địa chỉ cũ được trả lại, bước `failed: workspace_error` (lý do `git_config_changed`), màn hình nêu địa chỉ vừa bị bỏ (không có thông tin đăng nhập), session chạy tiếp được; session tạo sau đó dùng đúng địa chỉ cũ. Hai session cùng repo chạy chồng nhau, bên sau bắt đầu khi địa chỉ đã bị đổi → vẫn trả lại đúng, bên sau không dừng. Thêm `includeIf` → dừng, dù địa chỉ ở session đang chạy chưa đổi. Check chỉ ghi khoá khác, như `core.hooksPath` hay thêm remote khác → bước giữ kết quả của nó.
- AC-10-73: cấu hình git chung của máy có một remote khác kèm địa chỉ → lệnh có `pr.env` không chạy, `machine_remote`. Chỉ có khoá khác của remote (`fetch`, `prune`) → chạy như thường.

**Theo phase** (trace-check strict theo phase, 03 §2): Phase 2: AC 01–19. Phase 3: AC 20–73.

## 8. Câu hỏi mở
- (Owner chốt 2026-12-25) **Phase:** R6b–R6e thuộc Phase 3 (Q-F10-PR-1).
- (Owner chốt 2026-12-29) **Chỗ khai báo:** khối `pr` trong `.aidev/project.yaml`, để cả nhóm dùng chung (Q-F10-PR-2; R6b, 02 §12.1).
- (Owner chốt 2026-12-29) **Chỗ chạy lệnh của project:** worktree của session, như `gh` (Q-F10-PR-3; R6e). Project khai `pr.env` thì chạy từ bản sạch ở commit cấu hình (T-10-52, chờ Owner đồng ý khi gộp #1248).
- (Để tới plan) Thử thật `glab` trên Windows với body nhiều dòng, và cách để lệnh trả URL của merge request đang mở khi chạy lại bước.
- (Để sau) GitLab tạo merge request ngay trong lệnh push (`git push -o merge_request.create`, Q-F10-PR-4): chưa cần, vì `glab` nhận body từ file.
- (Để sau) Trạng thái PR ở host ngoài GitHub (Q-F10-PR-5): "Dọn branch trên remote" (R9) đọc trạng thái qua `gh`; host khác thì trạng thái là "không rõ PR" và app không cho xoá branch đó. Cần thì thêm lệnh `pr.state` cùng cách với `pr.create`.
- (Đã chốt) Tên branch: `aidev/<user>/<seq>-<slug tiêu đề>` (R1).
- (Owner chốt 2026-12-30) **Sửa theo góp ý trên PR** (R8b, R11–R16): sửa tiếp trong PR đang review khi đủ bốn điều kiện (điều kiện 3 nới cho commit nối tiếp, Owner chọn ngày 2026-12-30); người phụ trách chọn góp ý rồi giao; bản đầu làm ngay sau F17, trước F07.
- (Chờ Owner duyệt khi gộp PR này) **AI review một PR đang mở** (R17–R24, theo phương án A rồi B của phân tích #1000). Owner đã đồng ý ngày 2026-12-31 bốn điểm: cấu hình lấy ở branch base của project (R18); mọi thành viên bấm được "Nhờ AI review" (F17 R21b); "Dừng hết" không huỷ session review; chạy `check` trên code của PR phải đánh dấu đồng ý, PR từ bản fork thì không cho chạy (R20). Cùng ngày Owner chốt: bản đầu tạm không dùng Codex cho session bắt đầu từ PR, và phải ghi rõ để người dùng biết (R20). Phần giao việc review qua trạm (phương án C) để lại tới khi nhóm dùng thật.
- (Để sau) Bắt đầu từ PR với workflow có ghi file hay đẩy lên PR; đọc lại PR bằng host ngoài GitHub.
- (Để sau) Đăng trả lời từng góp ý và mời review lại từ app; đọc góp ý ở host khác bằng lệnh do project khai báo; báo trạng thái PR cho cả nhóm qua trạm.
