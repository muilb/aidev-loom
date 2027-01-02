# aidev-loom

Repo của **aidev v2** (sản phẩm và package vẫn tên aidev, scope `@aidev/*`). Ứng dụng desktop Electron, chỉ Windows 10/11 x64.

Spec (SDD) nằm ở `docs/v2/` (xem cuối file). Repo đang ở **Phase 1 — Walking skeleton**: kế hoạch và tiến độ ở
[`docs/plans/phase1/README.md`](docs/plans/phase1/README.md), bảng task ở `docs/v2/features/*/tasks.md`.

## Bố cục (01 §3)

```
packages/
  contracts/  kernel/  steps/  engine-host/
  services/   settings  project  agents  workflow-catalog  diagnostics  views   (ADR-013)
              decisions  audit  review  config   (ADR-014)
              memory   (ADR-013, F15)
  providers/  provider-claude  provider-codex  provider-fake  provider-testkit
              decision-jev  decision-fake  decision-testkit
  adapters/   git  process  isolation  store
apps/         desktop  ui  cli
workflows/    workflow built-in (YAML)
docs/         v2/ (spec)  plans/  adr/  spikes/  glossary.md  spec-change-proposals.md
spikes/       code spike Phase 0 (không phải code sản phẩm, xem spikes/README.md)
scripts/      cổng CI: size-check, i18n-check, trace-check, secret-scan, risk-level/
```

Package nội bộ xuất thẳng mã nguồn TS (`exports: ./src/index.ts`); import tương đối ghi đuôi `.ts`
(`allowImportingTsExtensions` + `rewriteRelativeImportExtensions`, `erasableSyntaxOnly`) nên script chạy được bằng
`node file.ts` (Node ≥ 22.18). Đóng gói app sẽ bundle (S1).

## Cổng (03 §5)

| Lệnh | Cổng |
|---|---|
| `pnpm typecheck` | `tsc --noEmit` strict, từng package + scripts |
| `pnpm lint` | ESLint; `max-lines` 400/file, 300/step, 250/component; 80/hàm (01 §3.2) |
| `pnpm deps` | dependency-cruiser, quy tắc 01 §3.1 (`.dependency-cruiser.cjs`) |
| `pnpm size` | LOC lõi `kernel` ≤ 8 000 (ADR-038) và từng package dịch vụ ≤ trần ADR-014 (01 §3.2), bundle renderer: code ≤ 2 176 KiB, chữ tiếng Việt ≤ 184 KiB, chữ tiếng Nhật ≤ 240 KiB (ADR-048), phần nạp lúc mở app ≤ 1,5 MiB (ADR-039), chỉ số sức khỏe |
| `pnpm test:merge`, `pnpm test:merged` | Chỉ CI dùng: gộp báo cáo hai phần test, kiểm đủ file (03 §5.1) |
| `pnpm test:coverage` | Vitest; coverage `kernel` và `packages/services/*` ≥ 85 % dòng |
| `pnpm test --project perf` | Riêng các ca đo thời gian (`*.perf.test.ts`); `pnpm test` tự chạy chúng sau cùng, từng file một |
| `pnpm i18n` | `apps/ui/src/locales/{vi,ja}.json` đủ khoá |
| `pnpm trace` | `trace-check --phase 2`: strict cho AC / INV tới hết Phase 2 (03 §2, T-16-15, T-06-42); spec ở `docs/v2` hoặc `AIDEV_SPEC_DIR` |
| `pnpm trace:feature` | `trace-check --feature F17`: đủ test hoặc biên bản thử tay (`docs/v2/manual-tests.md`) cho mọi AC của tính năng đã đóng (03 §2) |
| `pnpm secrets` / `pnpm audit:prod` | quét secret / `pnpm audit --prod --audit-level high` |
| `pnpm risk-level -- --base <ref>` | mức rủi ro PR 0/1/2 (03 §11.2) |
| `pnpm gates` | chạy tất cả (trừ audit) |

CI: `.github/workflows/ci.yml` (runner `windows-latest`).

## Trạng thái Phase 1 (2026-12-15)

Mọi task trong `docs/v2/features/*/tasks.md` đã merge (T-16-15 ở PR #127, CI chạy `trace-check --phase 1`).
`docs/glossary.md` đã duyệt (Owner, 2026-12-15, PR #136). Còn lại trước khi thoát Phase 1: demo trên Windows với Claude
thật theo [checklist demo](docs/plans/phase1/demo-checklist.md), rồi buổi review phase. Tiêu chí thoát được kiểm bằng E2E
`apps/desktop/e2e/phase1-exit.e2e.ts` (T-16-14). Kế hoạch Phase 2 (đã duyệt 2026-12-15):
[`docs/plans/phase2/README.md`](docs/plans/phase2/README.md).

## Phase 0 (đã xong)

| Spike | Ghi chú | ADR |
|---|---|---|
| S1 đóng gói SDK trong utilityProcess (+ đo F06 §4.3) | `docs/spikes/S1-electron-sdk-packaging.md` | ADR-001 (accepted) |
| S2 hook PreToolUse trên Windows | `docs/spikes/S2-pretooluse-windows.md` | ADR-002 (accepted) |
| S3 structured output reviewer | `docs/spikes/S3-structured-output.md` | ADR-003 (accepted) |
| S4 slash command / skill của repo | `docs/spikes/S4-slash-commands-skills.md` | ADR-004 (accepted) |
| S5 SQLite | `docs/spikes/S5-sqlite.md` | ADR-005 (accepted) |
| S6 process + git trên Windows | `docs/spikes/S6-windows-process-git.md` | ADR-006 (accepted) |
| S7 khoá HMAC + safeStorage | `docs/spikes/S7-hmac-safestorage.md` | ADR-007 (accepted) |
| S8 Playwright Electron trong CI | `docs/spikes/S8-playwright-electron-ci.md` | ADR-008 (accepted) |
| S9 provider registry + contract | `docs/spikes/S9-provider-registry.md` | ADR-009 (accepted) |
| S10 Jev | `docs/spikes/S10-jev.md` | ADR-010 (accepted) |

Đề xuất đổi spec: `docs/spec-change-proposals.md`. Approver shadow: `.approver/`, `scripts/approver/`,
`.github/workflows/approver-shadow.yml`, `docs/approvals.log.md`. CI xanh trên GitHub (`windows-latest`, 2026-12-09): `ci` (mọi cổng) và `e2e` (Playwright trên bản đóng gói) —
repo https://github.com/muilb/aidev-loom. Tiêu chí thoát Phase 0 (README §5 của spec) đã đạt.

Spec v2 nằm trong repo này: `docs/v2` (chuyển từ repo `aidev` ngày 2026-12-09). Nội dung `docs/v2` chỉ phiên spec sửa,
Owner duyệt; `trace-check` đọc spec ở đây và fail nếu thiếu thư mục.
