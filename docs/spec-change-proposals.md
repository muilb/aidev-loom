# Đề xuất đổi spec từ Phase 0

Repo này **không sửa** `docs/v2` (session duyệt spec là nơi duy nhất sửa). Khi spike cho thấy spec phải đổi,
đề xuất ghi ở đây để session đó xử lý; Owner duyệt. Mỗi mục: spec, mục, đề xuất, bằng chứng. Bằng chứng chi tiết
(số đo, fixture, test) nằm ở ghi chú spike `docs/spikes/Sx-*.md` mục "Đề xuất đổi spec".

Trạng thái: `mở` = chưa xử lý; session duyệt spec cập nhật cột này khi đã sửa / từ chối.

## A. Bảo mật — nên xử lý trước (lỗ trong chuỗi kiểm soát)

| # | Spike | Spec | Mục | Đề xuất | Bằng chứng | Trạng thái |
|---|---|---|---|---|---|---|
| A1 | S4 | 02 | §7.1, §7.3 (mục mới) | Lệnh shell nhúng trong command/skill (`` !`lệnh` ``) **không** đi qua hook `PreToolUse` → phải tắt bắt buộc bằng `disableSkillShellExecution` (hoặc cho qua cùng chuỗi qua event `PreSkillShellCommand` khi SDK hỗ trợ). Tool `Skill` chỉ có khi step bật `skills`. | Hook gọi 0 lần, lệnh vẫn chạy 4/4; có khoá: 0/4 (S4). S2 thấy `PreSkillShellCommand` trong type SDK 0.3.337, chưa chạy thử. | đã sửa vào docs/v2 (2026-12-09) |
| A2 | S4, S9 | F06 | §4.2 R2 | Bỏ `settingSources: ['project']`: nạp `project` kéo theo hook, `env` và `permissions.allow` của `.claude/settings.json` của repo (trái 02 §5 allowlist và 02 §7.3 "engine sở hữu hook"). Thay bằng `settingSources: []` + plugin snapshot (commands/skills lấy từ commit cấu hình) + `tools` tường minh. | Hook repo chạy mọi lượt, env repo vào process, allow repo cho Write; plugin: command 2/2, skill 3/3 (S4). Adapter S9 tạm đặt `[]`. | đã sửa vào docs/v2 (2026-12-09) |
| A3 | S2 | 02 | §7.3, §15 INV-13 | Grep/Glob duyệt thư mục đọc gián tiếp file nhạy cảm (hook chỉ thấy thư mục) → thêm lớp rule deny của Claude Code (`Read(**/.env*)`, `Read(**/*.pem)`…) sinh từ danh sách nhạy cảm; INV-13 tính cả đọc gián tiếp; Grep/Glob trên thư mục chứa mục nhạy cảm → deny. | Grep trên worktree in nội dung `.env`, `*.pem`; có rule deny → bị bỏ khỏi lượt duyệt (S2 kịch bản E/F). | đã sửa vào docs/v2 (2026-12-09) |
| A4 | S2 | 02, F06 | §7.3; F06 R2 | Hook **không bao giờ** trả `allow` (chỉ deny hoặc `{}`): `allow` mở rộng quyền ngoài `allowedTools` dưới `dontAsk`. Matcher `onFailure: 'block'`. | Write ngoài `allowedTools` vẫn chạy khi hook trả allow (S2 kịch bản H). | đã sửa vào docs/v2 (2026-12-09) |
| A5 | S2 | 02 | §7.1 | Ánh xạ profile bằng `tools` + `disallowedTools`, không chỉ `allowedTools` + `dontAsk`. | Kịch bản H2 (S2). | đã sửa vào docs/v2 (2026-12-09) |
| A6 | S2 | 02 | §7.3 bảng mức chắc chắn | Chuẩn hoá đường dẫn theo chữ trước (namespace `\\?\` `\\.\`, UNC loopback, ADS, dấu chấm/khoảng trắng cuối, drive-relative, tên thiết bị; không chuẩn hoá được → deny), rồi `realpath.native` trên tiền tố dài nhất còn tồn tại; gốc danh sách nhạy cảm cũng canonicalize. | `paths.test.ts`, `paths.win.test.ts` (S2); `fs.realpathSync` thường không giải tên 8.3 (S2, S6). | đã sửa vào docs/v2 (2026-12-09) |
| A7 | S6 | 02 | §6.4 (và F08 R1) | `git clean -xfd` → `git clean -ffdx` + `-e` cho từng `cache_dirs`, clean cả trong submodule: `-xfd` để nguyên repo lồng `evil/.git` → agent giấu được file khỏi cây sạch (INV-07). | Test S6 (`adapters/git`). | đã sửa vào docs/v2 (2026-12-09) |
| A8 | S6 | 02, 01 | 02 §6.3; 01 §6.3 | Luôn resolve tuyệt đối executable; đặt `NoDefaultCurrentDirectoryInExePath=1` cho **cả engine** lẫn process con; shell `%SystemRoot%\System32\cmd.exe /d /v:off /s /c` (không lấy `ComSpec`); đối số `.cmd` chứa `" % !` bị từ chối. | libuv vẫn chạy `hostname.exe` trong cwd khi biến chỉ đặt cho process con (S6). | đã sửa vào docs/v2 (2026-12-09) |
| A9 | S10 | F14, F13 | ghi vết lỗi | Không lưu nguyên body lỗi của Jev: 422 chép lại `input` (có thể chứa state). | Fixture 422 (S10). | đã sửa vào docs/v2 (2026-12-09) |

## B. Contract agent provider (02 §5, 01 §3.3, F06)

| # | Spike | Spec | Mục | Đề xuất | Bằng chứng | Trạng thái |
|---|---|---|---|---|---|---|
| B1 | S9 | 02, F06 | 02 §5 quy tắc usage; F06 R4 | 02 §5 và F06 R4 mâu thuẫn về cách tính usage. Chốt: phát usage dần theo `message.id`; tổng lượt = `modelUsage` (Claude) / `turn.completed` (Codex) **trừ mốc khi resume**; ghi rõ `input` đã gồm phần cache. | `modelUsage` hơn `result.usage` ~1,18k input/lượt; Codex resume cộng dồn 20 442 = 10 210 + 10 232 (S9). | đã sửa vào docs/v2 (2026-12-09) |
| B2 | S9 | 02 | §5 AgentEvent | Thêm `retryAfterMs?` vào event `error`. | Văn xuôi §5 có nhắc, type thiếu; Claude có `rate_limit_event.resetsAt`. | đã sửa vào docs/v2 (2026-12-09) |
| B3 | S9 | 02 | §5 `rate_limited` | Báo `quota` khi thời điểm reset xa hơn trần chờ 10 phút. | `resetsAt` gói thuê bao theo cửa sổ 5 giờ / 7 ngày (S9). | đã sửa vào docs/v2 (2026-12-09) |
| B4 | S9 | 02 | §5 AgentErrorCode, §13 | Thêm mã `max_turns` (F06 R12). | Claude `error_max_turns`; hiện tạm map `timeout` (S9). | đã sửa vào docs/v2 (2026-12-09) |
| B5 | S9 | 02, F06 | 02 §5 AgentEvent; F06 R16 | Thêm event `compacted {trigger, preTokens}`; ghi rõ Codex không phát được. | Claude `compact_boundary`; Codex tự nén (rollout có `compacted`) nhưng stream SDK không phát event (S9). | đã sửa vào docs/v2 (2026-12-09) |
| B6 | S9 | 02, F06 | 02 §5 AgentRunInput; F06 R17 | Thêm `persistSession?`. Codex: không tắt ghi phiên qua SDK, không đổi `CODEX_HOME` (auth đi theo → 401); dọn bằng `codex delete --force <threadId>` chỉ với id aidev ghi. | `CODEX_HOME` trống → 401; `config.ephemeral` bị bỏ qua; xoá 1 thread không đụng 73 file khác (S9). | đã sửa vào docs/v2 (2026-12-09) |
| B7 | S9 | 02 | §5 AgentRunInput, §7.3 | Thêm kênh `toolGuard` để engine cắm guard chain vào provider (02 §7.3 nói engine sở hữu hook nhưng input không có chỗ). | `fixtures/guard-blocked.jsonl` (S9). | đã sửa vào docs/v2 (2026-12-09) |
| B8 | S9 | 02, F06 | 02 §7.1 `chat`; F06 R9b | Biểu diễn được "chat không có project" (profile `none` hoặc `cwd` optional). | `cwd` đang bắt buộc (S9). | đã sửa vào docs/v2 (2026-12-09) |
| B9 | S9 | 02 | §7.1 bảng profile | Ghi chú: Codex read-only vẫn có shell nhưng trong sandbox OS chỉ đọc. | `fixtures/write-probe.jsonl`: ghi bị Access denied (S9). | đã sửa vào docs/v2 (2026-12-09) |
| B10 | S9 | 01 | §3.3 ModelInfo | `contextTokens` optional hoặc cập nhật sau lượt đầu. | `supportedModels()` không trả; `modelUsage.contextWindow` haiku = 1 000 000 (S9). | đã sửa vào docs/v2 (2026-12-09) |
| B11 | S9 | 01, 02 | 01 §3.3 capabilities; 02 §5 limits | Thêm `capabilities.maxTurns` hoặc ghi `maxTurns` là best-effort. | Codex SDK không có option tương đương (S9). | đã sửa vào docs/v2 (2026-12-09) |
| B12 | S6 | 02 | §5, §6.3 | Allowlist env thêm biến hệ thống Windows không chứa secret (`SystemRoot`, `PATHEXT`, `COMSPEC`, `APPDATA`, `LOCALAPPDATA`, `ProgramFiles*`…); ghi rõ biến engine luôn ép (`NoDefault…=1`, `GIT_CONFIG_*`, `GIT_TERMINAL_PROMPT=0`). | Thiếu `LOCALAPPDATA` → npm đổi chỗ cache không báo (S6); S9 cũng nghi Bash/PowerShell cần `SYSTEMROOT`, `COMSPEC`, `PATHEXT`. | đã sửa vào docs/v2 (2026-12-09) |
| B13 | S4 | 01 | §3.3 ProviderManifest | `slashCommands`: claude `true`, codex `false`; ghi chú Codex tự nạp `AGENTS.md` / `.agents/skills` (engine không kiểm soát được). | Codex `/hello` 0/1, AGENTS.md 1/1, skill 2/2 (S4). | đã sửa vào docs/v2 (2026-12-09) |
| B14 | S4 | F06, README | F06 §4.1 + §7; README §6.1 | Thêm khoá step `skills: off\|all\|[tên]` và `project_instructions` (CLAUDE.md → `systemAppend`); viết lại `/<lệnh>` thành `/<plugin>:<lệnh>` sau khi kiểm có trong snapshot; AC: shell nhúng không chạy, hook/env repo không hiệu lực; AC-06-02 đổi fixture sang plugin snapshot. README §6.1 đổi "`settingSources: ['project']`" → "plugin snapshot + option `skills`". | `/hello` không namespace 0/2 khi dùng plugin (S4). | đã sửa vào docs/v2 (2026-12-09) |

## C. Structured output (S3) — F07, F06, 02 §5

| # | Spike | Spec | Mục | Đề xuất | Bằng chứng | Trạng thái |
|---|---|---|---|---|---|---|
| C1 | S3 | F07 | §4 R2 | Schema strict `{verdict, findings[{ref: string\|null, file, line, severity, message}]}`, mọi khoá `required` (tuỳ chọn = nullable); `ref` thay `id`. | Codex 400 `invalid_json_schema` khi có khoá tuỳ chọn (2/2); strict: Claude 35/35, Codex 25/25. | đã sửa vào docs/v2 (2026-12-09) |
| C2 | S3 | F07 | §4 R3 + §7 | "Không hợp lệ" gồm cả `success` không có structured và `error_max_structured_output_retries`; thử lại = resume phiên reviewer kèm lỗi validate (1 lần) rồi `review_invalid`; vendor từ chối schema → `config_error`, không thử lại; thêm AC. | Claude 5/5 `success` rỗng với schema không thoả; 3/3 subtype lỗi khi retries=1. | đã sửa vào docs/v2 (2026-12-09) |
| C3 | S3 | 02 | §5 `outputSchema`, `error.code` | `outputSchema` thuộc tập con strict (kiểm lúc validate workflow); `schema` = output sai sau khi provider đã tự thử lại; schema bị vendor từ chối → `internal`, không thử lại; adapter Claude đặt `MAX_STRUCTURED_OUTPUT_RETRIES=2`. | Codex mất ~43 s/lượt với lỗi luôn lặp lại (`stream disconnected`); retry nội bộ Claude mặc định 5. | đã sửa vào docs/v2 (2026-12-09) |
| C4 | S3 | F06 | §4.1 `output_schema`, R7 | Áp cùng tập con strict và quy tắc thử lại cho step `agent`. | Cùng cơ chế SDK. | đã sửa vào docs/v2 (2026-12-09) |

## D. Hook guard (S2) — hiệu năng, contract

| # | Spike | Spec | Mục | Đề xuất | Bằng chứng | Trạng thái |
|---|---|---|---|---|---|---|
| D1 | S2 | 02 | §7.3 contract guard | Thêm `mode: persistent` (JSON-lines, mặc định; khởi động lúc mở session; lỗi → deny + khởi động lại); `run` là argv, không qua shell. | Spawn Node ×3: p50 372–1 201 ms; persistent đã ấm ×3: p95 ≤ 66 ms; lỗi quote qua cmd.exe. | đã sửa vào docs/v2 (2026-12-09) |
| D2 | S2 | 02 | §7.3 NFR | NFR 300 ms tính cho guard đã ấm; khởi động guard ≤ 1 s; UI cảnh báo guard dạng spawn. | Lần đầu 852 ms (khởi động). | đã sửa vào docs/v2 (2026-12-09) |
| D3 | S2 | 02 | §7.3 chuỗi kiểm tra | Rule deny truyền qua `settings` của SDK, **không** qua `managedSettings` (bị bỏ khi máy có managed settings của IT). Ghi rõ rule deny chạy trước hook với tool file; với Bash hook chạy trước. | Kịch bản C/C2/D (S2). Lưu ý xung đột với A1/S4 (dùng `managedSettings` cho `disableSkillShellExecution`): cần kiểm trên máy có MDM. | đã sửa vào docs/v2 (2026-12-09) |

## E. Quyết định (Jev — S10) — F14, 02 §5b

| # | Spike | Spec | Mục | Đề xuất | Bằng chứng | Trạng thái |
|---|---|---|---|---|---|---|
| E1 | S10 | F14 | R1, R3 | Không ghim model qua `GET /v1/models` (chỉ trả alias `jev-latest`, `jev-preview`); ghim tên đầy đủ lấy từ `response.model` (`jev-1.14.0`). | Gửi `jev-1.14` → 400; fixture `typesafe-models-200`, `typesafe-pinned-model-200`. | đã sửa vào docs/v2 (2026-12-09) |
| E2 | S10 | F14, 02 | F14 R8; 02 §5b DecisionError | Map lỗi: 401/403 → `auth`; 413 và 400 `max_tokens_exceeded` → `too_large`; 400/415/422 → `invalid`; 529/503 → `overloaded`; 5xx khác → `transient`. | Fixture lỗi ghi từ API thật + tài liệu lỗi TypeSafe. | đã sửa vào docs/v2 (2026-12-09) |
| E3 | S10 | F14 | R10 | Giới hạn state theo token (context mặc định ~32k); hạ trần 400 000 ký tự xuống ~100 000 hoặc tách Long-Context bằng ADR. | 170 000 ký tự qua, 180 000 → 400; JA ~2,1 ký tự/token. | đã sửa vào docs/v2 (2026-12-09) |
| E4 | S10 | 02 | §5b bước 5 | Thử lại + timeout 15 s nằm trong contract provider; Decider không thử lại thêm (tránh hai tầng). | `client.ts` + testkit. | đã sửa vào docs/v2 (2026-12-09) |
| E5 | S10, S9, S6 | 02 | §5, §5b | Kiểu `signal` trong contracts là `AbortSignalLike` (contracts không có lib DOM/@types/node). Đã gom một định nghĩa ở `contracts/src/common.ts`. | Ba spike định nghĩa riêng, trùng tên khi merge. | đã sửa vào docs/v2 (2026-12-09) |
| E6 | S10 | F14 | R19 | `usage.decision` ghi cả `outputTokens`. | 17 096 output token trong sổ gọi. | đã sửa vào docs/v2 (2026-12-09) |
| E7 | S10 | F14 | R6 (`same_finding`) | Câu hỏi đối xứng: trình bày hai finding theo thứ tự chuẩn. | Đổi A/B làm 6/64 quyết định đổi ở ngưỡng 0.85. | đã sửa vào docs/v2 (2026-12-09) |
| E8 | S10 | F14 | R4/R5 | So ngưỡng có dung sai (xác suất làm tròn 0,01; `1 − 0.8` ≠ 0.2 trong dấu phẩy động). | Test `resolveDecision`. | đã sửa vào docs/v2 (2026-12-09) |
| E9 | S10 | F14 | R13 | Giữ `scope_drift` chỉ hiển thị (injection trong diff lái được 2/4 ca). | `sd-026` p = 0.77, `sd-040` p = 0.49. | đã sửa vào docs/v2 (2026-12-09) |

Các mục S10 còn lại (11 mục đầy đủ) ở `docs/spikes/S10-jev.md` §6.

## F. Dữ liệu, audit, SQLite (S5, S7)

| # | Spike | Spec | Mục | Đề xuất | Bằng chứng | Trạng thái |
|---|---|---|---|---|---|---|
| F1 | S5 | 01 | §8 dòng DB | "better-sqlite3 13.x, prebuild N-API, không rebuild cho Electron; ADR-005". | Cùng `prebuilds/win32-x64.node` nạp được ở Node 22 (ABI 127) và utilityProcess Electron 45.6.1 (ABI 150). | đã sửa vào docs/v2 (2026-12-09) |
| F2 | S5 | 02 | §10.1 `memory_fts` | `tokenize="trigram remove_diacritics 1"` + chuẩn hoá `đ/Đ → d/D` ở cả index lẫn truy vấn. | "kiem tra" khớp 3 333; "dang nhap" khớp 0. | đã sửa vào docs/v2 (2026-12-09) |
| F3 | S5 | F15 | R7 | Ghi giới hạn trigram: từ khoá < 3 ký tự không khớp qua MATCH; fallback `LIKE` có `LIMIT` (hoặc cách khác). | `"認証"` qua MATCH 0 mục; `LIKE` 3 334 mục nhưng quét toàn bảng. | đã sửa vào docs/v2 (2026-12-09) |
| F4 | S7 | 02 | §10.1 `events` | Thêm cột `key_id`. | Không có thì không biết verify dòng nào bằng khoá nào sau khi xoay; test k1→k2→k3, `unknown_key`. | đã sửa vào docs/v2 (2026-12-09) |
| F5 | S7 | 02 | §10.2 | `hash = sha256(hash_prev ‖ canonical(row, gồm key_id))`, `mac = HMAC(key[key_id], hash)`; main giải mã khoá bằng `safeStorage` **async** rồi chuyển engine qua MessagePort; xoay bằng `key_rotated`. | `safeStorage` không có trong utilityProcess; API đồng bộ deprecated ở Electron 45. | đã sửa vào docs/v2 (2026-12-09) |
| F6 | S7 | 01 | §2 dòng Main | "Giải mã khoá HMAC và chuyển cho engine lúc khởi động" (thay "giữ khoá"). | Như F5. | đã sửa vào docs/v2 (2026-12-09) |
| F7 | S7 | 01 | §5.1 | Thêm `audit-keys.json`; `AIDEV_HOME` khác mặc định → `userData = <AIDEV_HOME>/electron`; cảnh báo chuyển `AIDEV_HOME` sang user/máy khác thì không kiểm được MAC dữ liệu cũ. | Đổi `userData` → mất 3/3 khoá; quay lại → `ok`. | đã sửa vào docs/v2 (2026-12-09) |
| F8 | S7 | F13 | R1 | Thêm event `key_rotated {fromKeyId, toKeyId, proof}` và `key_reset {lostKeyId, toKeyId, reason}`. | Prototype `rotateKey` / `resetKey`. | đã sửa vào docs/v2 (2026-12-09) |
| F9 | S7 | F13 | R4 | Kết quả verify thêm `macUnverified` và lý do `broken` chi tiết; `active_key_lost` → engine ngừng ghi event tới khi người dùng xác nhận tạo khoá mới. | Test "khoá active mất"; blob hỏng. | đã sửa vào docs/v2 (2026-12-09) |

## G. Process / git (S6)

| # | Spike | Spec | Mục | Đề xuất | Bằng chứng | Trạng thái |
|---|---|---|---|---|---|---|
| G1 | S6 | 02 | §6.2 | Output vượt 10 MB: kill cả cây, fail lý do `output_limit`. | Spec chưa nói vượt thì làm gì. | đã sửa vào docs/v2 (2026-12-09) |
| G2 | S6 | F10 | R2, R5, R1d | R2: `-c core.hooksPath=` trên mọi lệnh, không ghi vào config. R5: `git lfs push <sha>` **trước** push ref (ngược lại exit 0 nhưng không đẩy object); cách khôi phục `--object-id`. R1d: sparse trong worktree bật `extensions.worktreeConfig` ở config chung của repo người dùng. | `submodule-sparse.test.ts`, `slow/lfs.slow.ts` (S6). | đã sửa vào docs/v2 (2026-12-09) |

## H. Đóng gói, E2E, cache/nén/phiên Claude (S1, S8)

Các mục H4–H8 trả lời phần bổ sung F06 §4.3 (R12–R17) mà session duyệt spec yêu cầu ngày 2026-12-09; phần Codex của F06 §4.3 ở B1, B5, B6.

| # | Spike | Spec | Mục | Đề xuất | Bằng chứng | Trạng thái |
|---|---|---|---|---|---|---|
| H1 | S1 | 01, README | 01 §8.1; README §7 | Sửa ước lượng "~150 MB" theo số đo; thêm rủi ro kích thước do hai CLI native (cân nhắc ADR "tải CLI khi bật provider"). | NSIS 311,9 MiB; `claude.exe` 363 MB + Codex 439 MB chưa nén. | đã sửa vào docs/v2 (2026-12-09) |
| H2 | S1 | 01 | §6.4 | Thêm Electron fuses cho bản phát hành: tắt `runAsNode`, `NODE_OPTIONS`, inspect; bật kiểm toàn vẹn asar, chỉ nạp app từ asar. | Bản có fuse vẫn chạy đủ hai SDK (CLI là exe native, không cần `ELECTRON_RUN_AS_NODE`). | đã sửa vào docs/v2 (2026-12-09) |
| H3 | S8 | 02, 03 | 02 §17 tầng E2E; 03 §5 cổng E2E | E2E chạy trên biến thể đóng gói **bật lại fuse inspect** (Playwright cần), thêm smoke test cho bản phát hành thật. | Fuse inspect tắt → `_electron.launch` treo tới timeout 90 s; bật → pass 2,4 s. | đã sửa vào docs/v2 (2026-12-09) |
| H4 | S1 | F06 | R12 (dừng) | Dừng theo thứ tự `interrupt()` → sau ~3 s `close()`; không dùng `abortController` làm đường chính (vượt 5 s của 01 §3.3 / NFR-05). | `interrupt()` 0,92–1,20 s; `close()` 2,0 s; `abort()` 7,0–7,2 s (4 lần mỗi cách). | đã sửa vào docs/v2 (2026-12-09) |
| H5 | S1 | F06 | R12, AC-06-22 | Đếm vòng theo số lần gọi API; lỗi ném sau message `result` coi là cùng kết quả `max_turns`. `taskBudget` dùng được (haiku, sonnet). | `maxTurns: 3` → 3 lần gọi API, `error_max_turns`, nhưng `num_turns` = 4; iterator ném lỗi sau `result`. | đã sửa vào docs/v2 (2026-12-09) |
| H6 | S1 | F06 | R15, AC-06-25 | Ngưỡng `continue_session` tính `totalTokens` so với cửa sổ của model, không dùng `percentage` của `getContextUsage()`. | `maxTokens` đổi 1 000 000 → 400 000 trong một phiên. | đã sửa vào docs/v2 (2026-12-09) |
| H7 | S1 | F06 | R16, AC-06-26 | Chỉ dẫn giữ nội dung truyền qua `systemMessage` của hook `PreCompact` (không qua `additionalContext`); hook phải idempotent; event `agent_compacted` thêm `postTokens`, `durationMs`. | `systemMessage` vào được bản tóm tắt, `additionalContext` không; nén tự động gọi hook 3 lần/lần nén; `compact_boundary` có `trigger, pre_tokens, post_tokens, cumulative_dropped_tokens, duration_ms`. | đã sửa vào docs/v2 (2026-12-09) |
| H8 | S1 | F06 | R17, AC-06-27 | Dùng `CLAUDE_CONFIG_DIR=<AIDEV_HOME>/claude` (+ `CLAUDE_SECURESTORAGE_CONFIG_DIR` trỏ về thư mục đăng nhập của dev) thay `sessionStore`; tắt auto-memory (`CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`); chuẩn hoá `cwd` bằng `realpath.native`; dọn bằng `deleteSession(id, {dir})` rồi xoá thư mục rỗng. | `persistSession:false` vẫn tạo `memory/`; `sessionStore` vẫn ghi bản cục bộ và cấm `persistSession:false`; `cwd` 8.3 → SDK không tìm thấy phiên. Biến `CLAUDE_SECURESTORAGE_CONFIG_DIR` chưa có trong tài liệu SDK — rủi ro đổi. | đã sửa vào docs/v2 (2026-12-09) |
| H9 | S1 | F06 | R13 (cache, chỉ xác nhận) | Giữ R13 cấu hình (a): `systemPrompt` preset + `append` cố định + `excludeDynamicSections: true`, memory/feedback ở message đầu. | Bước 2 ở thư mục khác: (a) đọc cache 4 830 / ghi 1 955; (b) đọc 3 233 / ghi 3 748; chi phí bước 2 của (a) thấp hơn 24 %; trong bước 4 vòng tỉ lệ cache ≈ 0,80. | đã sửa vào docs/v2 (2026-12-09) |
