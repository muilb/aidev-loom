# F12 — Projects và Settings: tasks Phase 1 (Owner duyệt 2026-12-09)

| Task | Mô tả | AC / INV | Phụ thuộc | Luồng | Trạng thái |
|---|---|---|---|---|---|
| T-12-01 | `adapters/git` hàm kiểm repo + `kernel/project`: `project.register` (gốc repo, ≥ 1 commit, không trùng; cảnh báo danh tính / remote / LFS / submodule; fetch branch mặc định) | AC-12-01, AC-12-31 (P1) | M0 | B | done |
| T-12-02 | `project.update/remove`, `projects.list`, `projects.health` (Phase 1: `identityMissing`) | AC-12-30 (engine) | T-12-01 | B | done |
| T-12-03 | `kernel/settings`: `settings.get/update` `.strict()`, mặc định (ngôn ngữ theo Windows, theme, nhãn icon, đóng cửa sổ, trần chat); `settings.get` kèm `agentDefaults` + `agentRoleSources` | AC-12-04, AC-12-09 (engine), AC-12-40 (engine) | M0 | B | done |
| T-12-04 | `providers.status` (không tốn token, không giá trị key), `isolation.status` (Mức A) | AC-12-06 | M0 | B | done |
| T-12-05 | `kernel/agents`: `resolveAgent` Phase 1, `agents.resolve({projectId})`, `agent.testModel` | AC-12-08, AC-12-10, AC-12-33 (engine) | T-12-04 | B | done |
| T-12-06 | UI màn Projects: danh sách + badge (gồm "chưa tin cậy"), thêm project (chọn thư mục, màn xác nhận + tin cậy R2 đọc `project.trustInfo`, `conflict` → tải lại), tab Tổng quan + Agent, mở đúng tab từ ⚠ / ⚙ | AC-12-01 (UI), AC-12-30, AC-12-31 (UI), AC-12-37 (UI) | T-16-05, T-12-02, T-16-02 | D | done |
| T-12-07 | UI Settings › Chung: ngôn ngữ đổi ngay, theme, nhãn icon, hành vi đóng cửa sổ | AC-12-09 | T-16-05, T-12-03 | D | done |
| T-12-08 | UI Settings › Agent: provider từ registry + trạng thái đăng nhập + hướng dẫn (`loginHintKey` dịch, `loginCommand` chỉ sao chép), chuỗi agent theo vai trò, nhãn mặc định / đã sửa + "Về mặc định", model, "Kiểm tra model" có xác nhận, kết quả resolve | AC-12-10, AC-12-33, AC-12-40, AC-12-41 | T-12-07, T-12-05 | D | done |
| T-12-09 | UI Settings › Bảo mật Phase 1: Mức A + giải thích, nút "Xuất gói chẩn đoán" (`pickFolder`, "Kèm transcript" có xác nhận, hiện đường dẫn + dung lượng); trang Jev / Giới hạn "có ở Phase 2" | F12 R10, R12 | T-12-07, T-12-10 | D | done |
| T-12-10 | `kernel/diagnostics`: `diagnostics.export({targetDir, includeTranscripts?})` → `{path, bytes}`, zip đã che secret (01 §11), không mã nguồn | F12 R12, INV-12, AC-12-39 | M0 | B | done |
| T-12-11 | i18n theo namespace `locales/<lang>/<ns>.json` + cập nhật `i18n-check`; `docs/glossary.md` (VI / JA / EN) | AC-12-09 (CI), NFR-10 | — | N-d | done |
| T-12-12 | `project.trust({projectId, configSha, commandsHash})` (lệch → `conflict`) + `project.trustInfo` (Phase 1 không `diff`): liệt kê cấu hình và toàn bộ lệnh ở commit cấu hình, lưu `commandsHash`; `trust.state` trong `projects.list` / `projects.health` | F12 R2, AC-12-37 (engine), AC-12-38 | T-12-01 | B | done |
| T-12-13 | UI Settings › Bảo mật › Khoá audit (R12b): trạng thái, mã khoá, ngày tạo, số khoá; "Xoay khoá audit" có xác nhận; bridge giả `audit.*` trong engine giả của `apps/ui` để chạy trước khi T-16-12 xong | AC-12-35, AC-12-36 (UI) | T-12-09 | D | done |

## Phase 2 — tasks (draft, chờ Owner duyệt)

Mỗi task ≤ ~400 dòng thay đổi, một PR, tiêu đề `T-12-xx: …`. Luồng, môi trường: [kế hoạch Phase 2](../../../plans/phase2/README.md)
§6, §10. Mức là dự kiến; `scripts/risk-level` tính thật từ diff. Phụ thuộc chéo ghi bằng mã task của nhóm engine
(PR #148); nếu PR #148 đổi mã, sửa theo.

### 1. Engine

| Task | Mô tả | AC / INV | Phụ thuộc | Luồng | Môi trường | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|
| T-12-14 | `service-project`: cấu hình project Phase 2 trong `settings_json` + `project.update` merge-patch: namespace `<user>` (slug ≤ 20, gợi ý slug, lỗi tại trường), `sparse`, `readScope` / `readAllow`, `allowUnscopedProviders`, ghi đè chuỗi agent theo vai trò, `decisions` / `decisions.shadow` / gợi ý workflow (lưu); `settings_changed` giá trị cũ / mới khi đổi `readScope`, `allowUnscopedProviders` (biến env cho phép nếu Owner chọn Q9 của plan) | AC-12-32 (engine), F12 R3c, R3d, R6b, R15, R16 | M0 | C | duet | 2 | todo |
| T-12-15 | Tin cậy lại (INV-21): mỗi lần đọc commit cấu hình (fetch, `session.create`) so tập lệnh với `commandsHash` → `needs_retrust` + event `trust_required`; `project.trustInfo.diff` thêm / đổi / bỏ kèm file và `lastCommit` (`git log -1`); `project.trust` → `trust_granted`; session đang chạy theo snapshot | AC-12-25 (engine), INV-21 | M0, T-10-03 | C | duet | 2 | todo |
| T-12-16 | Ràng buộc nhóm: `.aidev/project.yaml` (`aidev/project@1`) ở `origin/<base>` và commit cấu hình, áp hợp (local chỉ thêm), `requires` semver, `restrict.*`, nguồn từng mục; khoá giá trị project mâu thuẫn ràng buộc; `projects.health` Phase 2 (`trustRequired`, `requiresUpdate`, `fetchStale`, `teamConfigDiffers`); snapshot ràng buộc đã áp + `teamConfigSha` (lõi) | AC-12-26 (engine), AC-12-27 (engine), F12 R2c, R22 | T-12-14, T-10-03 | C | duet | 2 | todo |
| T-12-17 | `.aidev/guards.yaml` (loại ràng buộc, hợp với bản nhóm) và `.aidev/roles.yaml` (loại chức năng) đọc ở commit cấu hình; cờ "chưa commit" theo file (working tree khác commit cấu hình); guard chưa commit không có hiệu lực; query cấu hình `.aidev/` của project (Q3 của plan) | AC-12-13 (engine), F12 R6c, R17 | T-12-16 | C | duet | 2 | todo |
| T-12-18 | Cổng tạo session theo project (port `ProjectGate` trong lõi): `needs_retrust` → `trust_required`; `untrusted` + bước `check` → chặn; `requires` không thoả hoặc loại ràng buộc major không hỗ trợ → chặn, project khác không ảnh hưởng; thiếu danh tính + bước ghi file → chặn có lý do, chat vẫn tạo được | AC-12-02, AC-12-27 (engine), AC-12-31 (đủ, engine), INV-21 | T-12-15, T-12-16, T-08-05 | C | duet | 2 | todo |
| T-12-19 | `service-agents`: `role.save / role.remove` (id `[a-z][a-z0-9-]{1,30}`, không trùng, không đổi `base`, lọc năng lực theo base, `settings_changed {keys}`), `roles.list({projectId?})` (app + project, nguồn, nhãn ghi đè, số workflow dùng, project đang ghi đè); `.aidev/roles.yaml` đổi `base` → lỗi cấu hình ở Settings và khi tạo session | AC-12-20 (engine), AC-12-21 (engine) | T-12-17 | F | duet | 2 | todo |
| T-12-20 | `resolveAgent` Phase 2 phần F12: tầng project ghi đè (qua port `ProjectAgentConfig`), vai trò tuỳ chỉnh chuỗi rỗng → chuỗi của base, `diversity` / `onUnavailable` theo base, `team_restricted` từ `restrict.providers`; snapshot định nghĩa vai trò tuỳ chỉnh (lõi); chuỗi toàn mục không dùng được → `agents.resolve` báo, `session.create` `validation_failed` chỉ rõ vai trò; đổi reviewer mặc định chỉ áp cho session mới | AC-12-03, AC-12-19 (engine), AC-12-23, AC-12-28, AC-12-29 (engine) | T-12-19, T-12-16, T-12-14 | F | duet | 2 | todo |
| T-12-21 | Codex trong chuỗi reviewer: `providers.status` có Codex "chưa đăng nhập" (provider giả), `agents.resolve` chọn model Claude kế tiếp khác model của implementer | AC-12-18 (engine) | T-12-20, T-06-30 | F | duet | 2 | todo |
| T-12-22 | `service-settings` nhóm `decisions` (profile, tên biến env khoá, model ghim, timeout 5–30 s, trần lượt gọi mỗi session) `.strict()`, nối cho decision provider / Decider; `decisions.status` theo profile + tên biến: "chưa có khoá", "khoá sai" (401 của `GET /v1/models`), không tốn token; quét khoá giả không có trong DB, log, gói chẩn đoán, env process agent | AC-12-14 (engine), AC-12-17 | M0, T-14-03 | E | duet | 2 | todo |
| T-12-23 | Jev theo project: bật / tắt `decisions` → `settings_changed` giá trị cũ / mới, từ chối khi `restrict.decisions: deny`; `decisions.shadow` vào snapshot, Decider vẫn hỏi Jev và ghi `decisions` nhưng mọi `decide` đi theo `on_uncertain` (decision-fake; lõi) | AC-12-15 (engine), AC-12-16 | T-12-14, T-12-16, T-14-05, T-14-08 | E | duet | 2 | todo |
| T-12-24 | Lõi: hàng FIFO theo provider `maxConcurrent` cho lượt agent (mọi session), bước hiện "Chờ lượt <provider>", `providers.status.turns.waiting` thật; 429 kèm `retryAfterMs` → chờ rồi chạy lại, không `failed`, event `agent_rate_limited`; test lặp 20 lần | AC-12-24 (engine) | M0 | A | duet | 2 | todo |
| T-12-25 | Budget theo Settings: `settings.update` nhóm `budget` (mặc định + trần chat, session, cây; mặc định ≤ trần); `session.create` so budget workflow với trần đang đặt → `validation_failed` (lõi) | AC-12-07, F12 R9 | M0 | A | duet | 2 | todo |
| T-12-26 | Guard cấp app trong `security.guards` (thêm / sửa / xoá / bật-tắt / thứ tự, timeout ≤ 10) vào snapshot; `guard.test` chạy chuỗi kiểm tra không cần session (`dryRunToolGuard`, lõi): quyết định từng tầng + thời gian, dừng ở lần deny đầu, cờ chậm > 300 ms | AC-12-12 (engine), F12 R17 | M0, T-06-23 | A | duet | 2 | todo |

### 2. UI màn Projects

| Task | Mô tả | AC / INV | Phụ thuộc | Luồng | Môi trường | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|
| T-12-27 | Tab Tổng quan Phase 2 + badge: màn tin cậy lại hiện diff thêm / đổi / bỏ, lệnh cũ / mới, file, commit, tác giả; badge cần tin cậy lại, cần cập nhật aidev, base có thể cũ, cấu hình khác bản nhóm; Fetch lại; namespace (gợi ý slug, lỗi tại trường, không lưu khi sai) | AC-12-25 (UI), AC-12-32 (UI), F12 R22 | T-12-14, T-12-15, T-12-16 | U2 | duet | 1 | todo |
| T-12-28 | Tab Ràng buộc nhóm (ràng buộc đang áp + nguồn); điều khiển bị ràng buộc khoá kèm nhãn "nhóm quy định" (component dùng chung); banner "cần cập nhật aidev" | AC-12-26 (UI), AC-12-27 (UI) | T-12-16, T-12-17, T-12-27 | U2 | duet | 1 | todo |
| T-12-29 | Tab Agent Phase 2: ghi đè chuỗi theo vai trò (dùng lại editor chuỗi của T-12-08), vai trò của project (nhãn "project" / "ghi đè", cảnh báo "chưa commit"); Jev theo project: bật có hộp xác nhận nêu dữ liệu gửi đi và host nhận theo profile, shadow, gợi ý workflow | AC-12-15 (UI), AC-12-29 (UI), F12 R6b, R19 | T-12-20, T-12-23, T-12-28 | U2 | duet | 1 | todo |
| T-12-30 | Tab Bảo mật: `readScope` ghi đè (`unrestricted` → xác nhận), `readAllow` (`pickFolder`, chỉ đọc), `allowUnscopedProviders` (xác nhận kèm giải thích), guard và policy của project chỉ xem, cảnh báo "chưa commit" | AC-12-13 (UI), F12 R11, R15, R16, R17 | T-12-14, T-12-17, T-08-06 | U2 | duet | 2 | todo |
| T-12-31 | Tab Checks (`project.checks`, `shared_cache`, Self-test) và tab Workflows (workflow của project, chỉ đọc, dùng lại danh sách của F05) | F12 R3, R23 | M0, T-08-06, T-08-09, T-05-04 | U2 | duet | 1 | todo |
| T-12-32 | Tab Repo lớn: `sparse` (cảnh báo `extensions.worktreeConfig`), dung lượng worktree và cache dùng chung, thời gian tạo worktree gần nhất, "Dọn worktree" và "Dọn branch trên remote" có xác nhận | F12 R3d | T-12-14, T-10-04, T-10-13 | U2 | duet | 1 | todo |
| T-12-33 | Tab Memory: bật / tắt, mức, chiến lược, holdout, chi phí 30 ngày, cảnh báo `CLAUDE.md` / `AGENTS.md` > 8 KB, mở màn Memory; nguồn `wiki`, consolidator ghi "có ở Phase 3" (Q8 của plan) | F12 R3b | M0, T-15-10, T-15-16 | U2 | duet | 1 | todo |

### 3. UI màn Settings

| Task | Mô tả | AC / INV | Phụ thuộc | Luồng | Môi trường | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|
| T-12-34 | Settings › Agent Phase 2: Codex trong registry + trạng thái đăng nhập; reviewer `diversity` (`none` → xác nhận) và `onUnavailable`; biểu tượng "bị chặn bởi `readScope`"; cảnh báo ngay khi chuỗi rỗng / toàn mục không dùng được; chú thích "project X đang ghi đè", không có ô sửa giá trị theo project | AC-12-18 (UI), AC-12-19 (UI), AC-12-29 (UI), F12 R6b | T-12-20, T-12-21 | U2 | duet | 1 | todo |
| T-12-35 | Settings › Agent › Vai trò tuỳ chỉnh: hộp "Thêm vai trò" (id, nhãn VI / JA, mô tả, base, chuỗi lọc theo năng lực của base, `diversity` khi base `reviewer`, `onUnavailable`); hiện lồng dưới vai trò gốc + số workflow; không đổi base; xoá có cảnh báo danh sách workflow; vai trò project chỉ xem; lỗi cấu hình `.aidev/roles.yaml` | AC-12-20 (UI), AC-12-21 (UI), F12 R6c | T-12-19, T-12-34 | U2 | duet | 1 | todo |
| T-12-36 | Settings › Giới hạn: `maxParallel`, `maxPerProject`, `maxConcurrent` theo provider + số lượt đang chạy / đang chờ / số lần 429 trong 24 giờ; budget mặc định + trần cho workflow, chat, trần cây, hiện riêng từng loại token (nhãn "Chờ lượt <provider>" trên dải bước thuộc F03) | AC-12-05 (UI), AC-12-24 (UI), F12 R8, R9 | T-12-24, T-12-25 | U2 | duet | 1 | todo |
| T-12-37 | Settings › Bảo mật Phase 2: `readScope` cấp app (`unrestricted` → xác nhận), danh sách nhạy cảm built-in (chỉ xem), đường dẫn bảo vệ mặc định (chỉ đọc) | AC-12-11 (UI), F12 R11, R15 | M0 | U2 | duet | 1 | todo |
| T-12-38 | Settings › Bảo mật › Guard: danh sách guard cấp app (thêm / sửa / xoá / bật-tắt / đổi thứ tự), guard của project chỉ xem, "Thử guard" (chọn tool + input mẫu → quyết định từng tầng + thời gian), cảnh báo guard chậm > 300 ms và guard `spawn` | AC-12-12 (UI), F12 R17 | T-12-26, T-12-37 | U2 | duet | 2 | todo |
| T-12-39 | Settings › Jev: profile, tên biến env khoá, model ghim (danh sách từ `GET /v1/models` khi có khoá, nhãn alias), timeout, trần lượt gọi; trạng thái "chưa có khoá" / "khoá sai" / "không kết nối được" kèm hướng dẫn; bảng usage ngày / tháng | AC-12-14 (UI), F12 R18 | T-12-22, T-14-11 | U2 | duet | 1 | todo |
| T-12-40 | Settings › Jev › "Thử câu hỏi" (state, loại câu hỏi, phương án, mẫu sẵn; xác nhận vì tốn token → `decision.test`; xác suất, quyết định theo ngưỡng, model, độ trễ, token) và danh sách điểm built-in (ngưỡng chỉ xem, tỉ lệ 30 ngày, mở `decisions.list`) | F12 R20, R21 | T-12-39, T-14-11 | U2 | duet | 1 | todo |
| T-12-41 | Settings › Chung › Dọn dữ liệu: dung lượng theo loại, số ngày nén / xoá, "Dọn ngay" (`data.cleanupPreview` → `data.cleanup`, khoá `retention.purgeTranscripts` theo plan F13) có xem trước số mục và dung lượng theo loại, session đã ghim không nằm trong danh sách | AC-12-34 (UI), F12 R14b | M0, T-13-10, T-13-11 | U2 | duet | 1 | todo |

### 4. Tích hợp và chạy thật

| Task | Mô tả | AC / INV | Phụ thuộc | Luồng | Môi trường | Mức | Trạng thái |
|---|---|---|---|---|---|---|---|
| T-12-42 | E2E bản đóng gói (remote bare cục bộ, CI `windows-latest`): đồng đội đổi lệnh check → badge, tạo session lỗi, màn tin cậy lại, tin cậy → tạo được; `restrict.decisions: deny` → ô Jev khoá | AC-12-25, AC-12-26, INV-21 | M2, T-12-18, T-12-28, T-12-29 | Làn 2 | duet | 1 | todo |
| T-12-43 | Jev thật trên máy Owner: Settings › Jev với khoá thật ("ok", model ghim) và khoá sai (401 thật); "Thử câu hỏi" thật; một session `decisions.shadow: on` gọi Jev thật nhưng đi theo `on_uncertain`; ghi kết quả vào một file trong `docs/plans/phase2/` (kế hoạch §10.4), không commit khoá hay log có dữ liệu thật | AC-12-14, AC-12-16 | T-12-23, T-12-40 | E | local | 0 | todo |
