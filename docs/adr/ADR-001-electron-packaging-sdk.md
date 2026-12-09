# ADR-001 — Đóng gói Electron cùng Claude Agent SDK / Codex SDK: esbuild + vendor binary `asarUnpack`, engine `utilityProcess`
Trạng thái: accepted (Owner duyệt 2026-12-09)      Ngày: 2026-12-09

## Bối cảnh
- 01 §2: engine (kernel, adapter, provider) chạy trong `utilityProcess`, nói chuyện với main qua MessagePort; main không gọi SDK.
- 01 §8: đóng gói bằng electron-builder, target NSIS x64.
- 01 §9 S1: SDK phải chạy ở bản **đóng gói**, binary CLI nằm trong asar-unpacked.
- README §7 coi "Electron + SDK đóng gói" là rủi ro chính.
- Hai SDK không phải JS thuần, đều spawn CLI native:
  - `@anthropic-ai/claude-agent-sdk` 0.3.337 spawn `claude.exe` (Claude Code 2.1.337, 363 MB) từ gói tuỳ chọn `…-win32-x64`;
  - `@openai/codex-sdk` 0.174.0 spawn `codex.exe` (+ `rg.exe`, `codex-resources/*.exe`, tổng 439 MB) từ `@openai/codex-win32-x64`.
- Cả hai SDK tìm binary bằng `createRequire(import.meta.url)`.
- Spike S1 (`docs/spikes/S1-electron-sdk-packaging.md`) dựng app mẫu (Electron 45.6.1, electron-builder 26.18.0, esbuild 0.28.2). Mỗi SDK chạy 1 lượt thật ở bản đóng gói, đều thành công.

## Phương án

### A. Bundle JS bằng esbuild, chép binary vào `out/vendor` + `asarUnpack`, truyền đường dẫn tường minh (chọn)
**Ưu**
- Không đóng `node_modules`, nên tránh được việc electron-builder thu thập cây pnpm (symlink, phụ thuộc tuỳ chọn).
- `app.asar` chỉ 1,4 MB.
- Đường dẫn binary tất định. Cùng một hàm resolve cho dev (node_modules) và packaged (`<resources>/app.asar.unpacked/out/vendor`).
- Bỏ được phần thừa: `codex-resources/voice` ≈ 20 MB.
- Không cần native rebuild (`npmRebuild: false`).

**Nhược**
- Phải luôn truyền `pathToClaudeCodeExecutable` / `codexPathOverride`, vì khi bundle SDK không tự tìm được.
- Với Codex phải tự thêm `codex-path` vào PATH: SDK bỏ bước này khi có override, và `env` của SDK thay toàn bộ `process.env`.
- Engine phải là ESM (`engine.mjs`), vì Codex SDK gọi `createRequire(import.meta.url)` ở top-level.
- Bố cục thư mục vendor của Codex (`codex-package.json`, `bin/`, `codex-path/`, `codex-resources/`) là chi tiết nội bộ của gói. Nâng phiên bản phải kiểm lại (test E2E bắt được).

### B. Đóng `node_modules` (SDK ở `dependencies`) + `asarUnpack` gói nền tảng, để SDK tự tìm binary
**Ưu**
- Ít code resolve. SDK tự tìm binary (sau khi electron-builder unpack).

**Nhược**
- electron-builder phải gom cây pnpm có symlink và optional dependency theo nền tảng: dễ sót hoặc thừa (8 gói nền tảng Claude, 6 gói Codex).
- `createRequire` trỏ vào `app.asar`, nên spawn file trong asar thất bại nếu thiếu `asarUnpack` khớp chính xác tên gói.
- Gói lớn hơn, khó kiểm soát.

### C. `extraResources` (binary nằm ngoài `app.asar.unpacked`, ở `resources/vendor`)
**Ưu**
- Tương đương A về khả năng chạy, cấu hình đơn giản.

**Nhược**
- Lệch với mô tả 01 §9 ("binary CLI trong asar-unpacked").
- Không hưởng `asarUnpack` theo glob của `files`. Lợi ích so với A không đáng kể.

## Quyết định
Chọn **A**. Cấu hình mẫu: `spikes/s1-electron-packaging/electron-builder.yml`, `build.ts`, `src/binaries.ts`. Phase 1 dựng `apps/desktop` theo đúng cấu hình này.

**Cấu hình đóng gói**
- `files: [out/**, package.json]`, `asar: true`, `asarUnpack: [out/vendor/**]`, `npmRebuild: false`; SDK ở `devDependencies`.
- esbuild: `main.cjs` và `preload.cjs` (CJS, `external: electron`), `engine.mjs` (ESM, bundle cả hai SDK).
- Resolve binary trong engine:
  - packaged: `<process.resourcesPath>/app.asar.unpacked/out/vendor/{claude/claude.exe, codex/x86_64-pc-windows-msvc/bin/codex.exe}`;
  - dev: resolve qua package khai báo SDK (Phase 1: `provider-claude` / `provider-codex`).
  - Truyền `pathToClaudeCodeExecutable`, `codexPathOverride` và PATH (+ `codex-path`).
- `electronFuses` cho bản phát hành:
  - `runAsNode: false` (không cần `ELECTRON_RUN_AS_NODE`: cả hai CLI là exe native);
  - `enableNodeOptionsEnvironmentVariable: false`, `enableNodeCliInspectArguments: false`;
  - `enableEmbeddedAsarIntegrityValidation: true`, `onlyLoadAppFromAsar: true`, `enableCookieEncryption: true`.
  - Bản E2E bật lại fuse inspect (ADR-008).
- Không cần Node riêng. Engine truyền `CLAUDE_CODE_GIT_BASH_PATH` từ git mà `adapters/git` tìm được, cho tất định.
- Ký mã (khi có chứng chỉ): loại `out/vendor/**` khỏi bước ký của electron-builder, vì binary đã có chữ ký Authenticode của Anthropic, PBC và OpenAI OpCo, LLC.

**Chính sách gọi Claude Agent SDK** (theo đo F06 §4.3, cho `provider-claude`)
- System prompt: `{ type: 'preset', preset: 'claude_code', append: <cố định theo vai trò + profile>, excludeDynamicSections: true }` (giữ `snapshot` mặc định).
  - Memory / feedback đặt ở message đầu.
  - Tool cố định theo profile.
  - Đo được: lần gọi đầu của bước 2 ở worktree khác đọc cache 4 830 token so với 3 233 khi memory nằm trong `append`; chi phí bước −24 %.
- Usage: lấy từ `result.modelUsage[model]` (`cacheReadInputTokens`, `cacheCreationInputTokens`, `costUSD`, `contextWindow`) và `total_cost_usd`. Tỉ lệ cache theo F06 R14.
- Lượt:
  - `maxTurns` → `result.subtype === 'error_max_turns'`, sau đó iterator ném lỗi; coi là một kết quả.
  - Số vòng đếm theo message assistant (`num_turns` = `maxTurns` + 1).
  - `taskBudget` (alpha) dùng được (haiku, sonnet), kernel vẫn ép budget cứng.
- Dừng: `interrupt()` (≈ 1 s), quá ~3 s thì `close()` (≈ 2 s). `abortController.abort()` mất ≈ 7 s, chỉ là đường cuối.
- Nén:
  - ghi `compact_boundary.compact_metadata` (`trigger`, `pre_tokens`, `post_tokens`, `duration_ms`, …);
  - hook `PreCompact` trả `{ systemMessage: <chỉ dẫn giữ> }`, hook idempotent;
  - ngưỡng `continue_session` tính bằng `getContextUsage().totalTokens` so với cửa sổ model trong cấu hình, không dùng `percentage`.
- File phiên:
  - chạy CLI với `CLAUDE_CONFIG_DIR=<AIDEV_HOME>/claude` + `CLAUDE_SECURESTORAGE_CONFIG_DIR=<thư mục đăng nhập Claude của dev>` + `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`;
  - `persistSession: false` cho bước không tiếp tục;
  - `cwd` chuẩn hoá `realpath.native`;
  - dọn bằng `deleteSession(id, { dir })` chỉ với `sdkSessionId` aidev ghi.
  - Không dùng `sessionStore` (alpha, vẫn ghi bản cục bộ, cấm `persistSession: false`).

**Quyết định bổ sung của Owner (2026-12-09)**
- Phase 1 chỉ đóng gói `claude.exe`. `out/vendor/codex/**` và `codexPathOverride` vào gói từ Phase 2, khi có `provider-codex`.
  Cấu hình Codex ở trên giữ làm mẫu cho Phase 2.
- "Tải CLI khi bật provider" (để giảm kích thước bản cài) là một ADR riêng, làm sau. ADR này không quyết điểm đó.

## Hệ quả
- Bản đóng gói chạy được cả hai provider trong `utilityProcess`. Engine khởi động (`fork` → `ready`) 0,45 – 0,9 s.
- **Mất đi — kích thước:**
  - bản cài lớn: bản cài NSIS 311,9 MiB; hai CLI native ≈ 803 MB chưa nén, `win-unpacked` 1,16 GB;
  - lần chạy đầu chậm vì Defender quét (17 s so với 3,3 s).
  - Cần sửa 01 §8.1, và cân nhắc ADR "tải CLI khi bật provider".
- Nâng SDK phải kiểm lại:
  - bố cục vendor Codex;
  - các hành vi chưa có trong tài liệu: `systemMessage` của `PreCompact`, `CLAUDE_SECURESTORAGE_CONFIG_DIR`, `num_turns`.
  - Test hợp đồng ở `provider-testkit` và E2E (ADR-008) phải phủ những điểm này.
- Phụ thuộc vào việc SDK spawn binary native: nếu SDK quay lại `cli.js`, sẽ cần `process.execPath` + `ELECTRON_RUN_AS_NODE`, tức phải bật lại fuse `runAsNode`.
- Các điểm khác F06 §4.3 / 01 §6.4 / §8.1 nằm ở mục "Đề xuất đổi spec" của ghi chú S1.
