# aidev-loom

Repo của **aidev v2** (sản phẩm và package vẫn tên aidev, scope `@aidev/*`). Ứng dụng desktop Electron, chỉ Windows 10/11 x64.

Spec (SDD) nằm ở `docs/v2/` của repo PoC `aidev` (chưa chuyển sang đây). Repo này đang ở **Phase 0 — Chuẩn bị**: chưa có code feature.

## Bố cục (01 §3)

```
packages/
  contracts/  kernel/  steps/  engine-host/
  providers/  provider-claude  provider-codex  provider-fake  provider-testkit
              decision-jev  decision-fake  decision-testkit
  adapters/   git  process  isolation
apps/         desktop  ui  cli
workflows/    workflow built-in (YAML)
docs/         adr/  spikes/  spec-change-proposals.md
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
| `pnpm size` | LOC `kernel` ≤ 4 000, bundle renderer ≤ 1 MB, chỉ số sức khỏe |
| `pnpm test:coverage` | Vitest; coverage `kernel` ≥ 85 % dòng |
| `pnpm i18n` | `apps/ui/src/locales/{vi,ja}.json` đủ khoá |
| `pnpm trace` | `trace-check` (Phase 0: chỉ báo thiếu; `--strict` từ Phase 1; spec qua `AIDEV_SPEC_DIR`) |
| `pnpm secrets` / `pnpm audit:prod` | quét secret / `pnpm audit --prod --audit-level high` |
| `pnpm risk-level -- --base <ref>` | mức rủi ro PR 0/1/2 (03 §11.2) |
| `pnpm gates` | chạy tất cả (trừ audit) |

CI: `.github/workflows/ci.yml` (runner `windows-latest`).
