# ADR-014 — Trần lõi `kernel` 6 000 dòng (cố định) và 4 package dịch vụ mới cho Phase 2
Trạng thái: accepted (Owner duyệt 2026-12-15 trong chat Claude Duet: trần lõi 6 000, vẫn làm phương án 2 gồm trần cố định không theo phase và 4 package dịch vụ mới, trần package dịch vụ ở §4); §1 và hàng `kernel` của bảng §4 superseded by [ADR-015](ADR-015-core-cap-7000-bundle.md) (Owner duyệt 2026-12-21 trong chat Claude Code); hàng `service-memory` của bảng §4 superseded by [ADR-016](ADR-016-memory-cap-3000.md) (khi Owner merge)      Ngày: 2026-12-15

Thay thế (supersedes): ADR-013 §4 (bảng trần và đoạn "Phase 2 trong lõi"). Bổ sung ADR-013 §2 (bốn hàng package mới, cạnh
`service-project` → `service-config`). ADR-013 vẫn `accepted` cho phần còn lại; theo 03 §4.2, nội dung ADR-013 không bị sửa (chỉ dòng trạng thái ghi phần bị thay).

Nguồn: ADR-013 §2, §4; 01 §3.2; [kế hoạch Phase 2](../plans/phase2/README.md) §5, §6; plan G3 nhóm UI (PR #147) và nhóm
engine (PR #148), mục "Số dòng dự kiến thêm vào lõi `kernel`" của từng feature.

## Bối cảnh
ADR-013 §4 đặt trần lõi `@aidev/kernel` **4 000** dòng và bắt mỗi plan Phase 2 chạm lõi ghi số dòng dự kiến; nếu tổng
vượt 4 000 thì quyết định tách tiếp hoặc ADR nâng trần ở bước plan (Q1 của ADR-013).

"Lõi" là cả package `@aidev/kernel`: tổng số dòng của mọi file `.ts/.tsx` trong `packages/kernel/src`, không tính test,
đếm bằng `measure()` của `scripts/size-check.ts`. Giới hạn từng file (400 dòng) và từng hàm (80 dòng) do ESLint kiểm riêng.
Mỗi package dịch vụ có trần tổng riêng, đếm cùng cách.

Phiên điều phối cộng số dòng dự kiến của hai PR plan G3 (suy luận từ plan, chưa có code):

| Nguồn | Thêm vào lõi |
|---|---|
| Lõi sau PR tách (ADR-013 §1) | ~3 452 |
| PR #148: F02 90, F03 110, F06 800, F08 90, F09 420, F10 230, F14 355 (phương án B của Q1-F14-1), F15 50 | ~2 145 |
| PR #147: F12 ~185, F13 35 (phương án B), F04 ≤ 30, F01 20 | ~270 |
| Trừ phần trùng (cổng `session.create` F02 / F08 / F12, trần budget F02 / F12, shadow F12, snapshot F08 / F12 trong F06) | ~ −105 |
| **Tổng lõi nếu giữ plan như viết** | **~5 750** |

Package dịch vụ cũng vượt trần ADR-013 §4: `service-project` ~1 660 / 1 200 (F08 250, F10 150, F12 600),
`service-workflow-catalog` ~890 / 600 (F02 120, plugin snapshot F06 ~300, F05 250), `service-agents` ~710 / 700,
`service-views` ~950 / 1 000 (F03 300, F09 60, F13 280).

Phiên điều phối đưa Owner ba phương án: (1) nâng trần lõi lên 6 000, giữ plan như viết; (2) tách thêm 4 package dịch
vụ, trần lõi 5 500; (3) giữ 4 000, dời cả guard ra khỏi lõi và lùi AC sang Phase 3 (vẫn ~4 350).

## Quyết định
Owner (Lê Bá Mùi) trả lời trong chat Claude Duet ngày 2026-12-15: "vậy tăng trần lõi lên 6000 đi", rồi sửa lại: "trần lõi
lên 6k, nhưng vẫn làm 2 đó". Tức là **trần lõi 6 000** và **vẫn tách 4 package dịch vụ của phương án 2**. Trần các package dịch vụ ở §4: Owner trả lời "Duyệt" cùng ngày.

### 1. Trần lõi `@aidev/kernel`: 6 000, cố định
- Trần lõi là **6 000** dòng. Trần này **không gắn với phase**: không tự hết hạn ở cuối Phase 2 như trần 6 000 "chỉ cho
  Phase 1" của ADR-012. Nâng tiếp vẫn cần ADR (ADR-013 §4).
- Cảnh báo 90 % của `size-check` (ADR-013 §4) bật ở **5 400** dòng.
- Thay đoạn "Phase 2 trong lõi" của ADR-013 §4: mỗi plan chạm lõi vẫn ghi số dòng dự kiến, phiên điều phối vẫn giữ tổng
  dự kiến (số `pnpm size` trên `main` cộng các plan đã duyệt chưa merge). Nếu tổng vượt **5 400** (mức cảnh báo), plan đó
  phải đề xuất tách tiếp hoặc ADR nâng trần, quyết ở bước plan. Trần 6 000 là giới hạn cứng của `size-check`.
- Bảng trần ADR-013 §4 thay bằng bảng §4 của ADR này. ADR-013 §1, §3, §5 và các bước chuyển giữ nguyên; bảng §2 của
  ADR-013 có thêm bốn hàng ở §2 dưới đây.

### 2. Bốn package dịch vụ mới (mức rủi ro 2)
Đặt dưới `packages/services/<tên>`, tên npm `@aidev/service-<tên>`, cùng quy ước với ADR-013 §2: xuất
`register<Module>Handlers(router)` và factory; `engine-host` nối với lõi qua port. Cả bốn ở **mức 2**: quy tắc
`^packages/services/(?!views/)` của `scripts/risk-level/rules.ts` (có từ PR tách #151) áp sẵn, `CODEOWNERS` thêm từng
package.

| Package | Nội dung (từ plan) | Lõi giữ lại | Phụ thuộc được phép (ngoài `contracts`, `kernel`) |
|---|---|---|---|
| `@aidev/service-decisions` | F14: dựng state (che, ước token, cắt, xáo, hash), bảng điểm built-in + `scope_drift`, điều phối 02 §5b (bật / shadow / ngân sách / memo / gọi / resolve / `on_uncertain`), handler `decisions.list` / `decisions.status` / `decision.test`, lõi eval | Phương án C của Q1-F14-1: registry decision provider, cổng `DecisionGateway`, lời gọi ghi `decisions` + event + state trong transaction, đếm `budget.decisions` (~120) | — (Q1-F14-1). `decisions.list` ở đây, không ở `service-views` (Q1-F14-2) |
| `@aidev/service-audit` | F13 R4 xác minh chuỗi (`audit.verify`), R6 xuất JSONL kèm transcript đã che secret, R9 giữ và dọn dữ liệu; bộ chạy job | Ghi event `audit_exported`, `data_cleanup` qua port (~35, phương án B của plan F13). `events/verify.ts` ở lại lõi | `service-views`, `service-settings`, `service-diagnostics` (plan F13) |
| `@aidev/service-review` | F09 (phương án b của Q-F09-1): bảng `approvals`, kiểm theo loại, hết hạn, `finding.dismiss` / `reopen`; F06: vòng đời finding 02 §10.3 | Cổng `HumanGateway` + một hàm áp quyết định (ghi state + event + phần ghi do dịch vụ đưa vào trong **một** transaction, INV-03, INV-18), ~180 | — |
| `@aidev/service-config` | Đọc `.aidev/` ở commit cấu hình: ràng buộc nhóm `project.yaml`, `guards.yaml`, vai trò tuỳ chỉnh (F12 R2c), `checks.yaml` / `policy.yaml` + kiểm major + hợp policy (F08), tin cậy lệnh INV-21 và tin cậy lại sau fetch (F08, F10, F12 R2b), plugin snapshot (F06 Q3-F06-3) | Snapshot đã áp (`teamConfigSha`, vai trò) như plan F12 | `service-settings` (guard và vai trò cấp app). Đọc git qua port do `engine-host` nối (`services-no-upper` cấm `adapters`) |

Tên port theo PR #148 (gợi ý, plan có thể đổi): `service-decisions` cài `DecisionGateway`, lõi giữ
`DecisionProviderRegistry` và `DecisionLedger`; `service-review` cài `ReviewPort`, `FindingsPort`, lõi giữ `applyHuman` +
`ReviewWrite`; `service-config` cài `PluginSnapshotPort` và đọc git qua `ConfigGitPort`. Khung của cả bốn package
(`package.json`, `tsconfig.json`, trần trong `size-check`, `CODEOWNERS`, `services-dag`) do một task sớm của luồng N-b tạo
trong một PR (T-06-44, plan F06); các task sau chỉ thêm code.

Hệ quả cho package có sẵn: `service-project` phụ thuộc thêm `service-config` (cổng tạo session dùng tin cậy và ràng buộc
nhóm). `service-workflow-catalog` không phụ thuộc `service-config`; nguồn workflow `project` và plugin snapshot đi qua
port như plan F02 / F05 đã viết. Cột "Phụ thuộc được phép" và cạnh `service-project` → `service-config` là danh sách
cạnh `services-dag` (ADR-013 §3) cho bốn package mới; T-06-44 cài đúng các cạnh này. Cột "Nội dung" ghi phần việc, không
phải danh sách file; task cụ thể nằm ở `tasks.md` của hai PR plan (#147, #148).

### 3. Tổng lõi dự kiến sau phương án 2

| | Dòng |
|---|---|
| Tổng nếu giữ plan như viết | ~5 750 |
| F14 phương án C thay B (sang `service-decisions`) | ~ −235 |
| F09 phương án b (sang `service-review`) | ~ −240 |
| Vòng đời finding F06 (sang `service-review`) | ~ −160 |
| **Lõi cuối Phase 2 (dự kiến)** | **~5 100** (≈ 85 % trần 6 000) |

Còn khoảng **900** dòng cho Phase 3 trước trần (khoảng 300 trước mức cảnh báo 5 400). Review PR #148 đã cảnh báo: với
phương án 1 đơn thuần (lõi ~5 750), lõi gần đầy ngay đầu Phase 3 và phải tách thêm lần nữa. Phương án 2 giảm rủi ro đó
nhưng không xoá: plan Phase 3 chạm lõi vẫn phải ghi số dòng dự kiến, và nếu tổng vượt 5 400 thì quyết định ở bước plan.
Đòn bẩy dự phòng: dời `events/verify.ts` (116 dòng) sang `service-audit` (plan F13).

### 4. Trần package dịch vụ
Owner duyệt bảng này ngày 2026-12-15 (trả lời "Duyệt" trong chat Claude Duet). Cách đặt: chọn số tròn sao cho cuối Phase 2
mỗi package dùng khoảng 65–75 % trần, còn chỗ cho Phase 3 dưới mức cảnh báo 90 %. Số dự kiến
là suy luận từ plan, chưa có code. Phần F12 chia theo PR #147 sau khi chuyển task (service-config ~420: T-12-15, T-12-16,
T-12-17, phần đọc `requires` của T-12-44; service-project ~180); phần engine theo PR #148 sau khi chuyển task.

| Package | Trần ADR-013 | Dự kiến cuối Phase 2 | Trần mới | Ghi chú |
|---|---|---|---|---|
| `kernel` (lõi) | 4 000 | ~5 100 | **6 000** | §1 |
| `service-project` | 1 200 | ~1 040 (661 + F08 self-test ~50 + F10 ~150 + F12 ~180) | **1 600** | Giữ 1 200 thì ở mức ~87 %, sát ngưỡng cảnh báo ngay cuối Phase 2 |
| `service-views` | 1 000 | ~950 | **1 400** | F03 ~300, F09 ~60, F13 read model ~280 |
| `service-agents` | 700 | ~710 | **1 000** | F12 ~290, F06 ~120 |
| `service-workflow-catalog` | 600 | ~670 (221 + F02 ~120 + F06 ~80 + F05 ~250) | **1 000** | Plan F05 nói Phase 3 (editor, validate, lưu) cần thêm |
| `service-diagnostics` | 600 | ~373 | 600 | Giữ |
| `service-settings` | 500 | ~370 | 500 | Giữ (~74 %) |
| `service-memory` | 2 000 | ~1 720 | 2 000 | Giữ theo plan F15 (đề xuất lại bằng ADR khi plan Phase 3); đã ~86 %, gần cảnh báo |
| `service-decisions` (mới) | — | ~615 (380 + 235 điều phối) | **900** | Plan F14 đề xuất 800 cho phương án B |
| `service-audit` (mới) | — | ~740 | **1 000** | Theo plan F13 |
| `service-review` (mới) | — | ~420 (approval ~240, finding ~160, port) | **600** | |
| `service-config` (mới) | — | ~840 (F12 ~420, F08 ~200, plugin snapshot ~220) | **1 200** | |

Quy tắc của ADR-013 §4 giữ nguyên: thư mục dưới `packages/services/` không có trong bảng → fail; package mới thêm trần
trong cùng PR tạo nó (trần theo bảng này); không nâng trần nào khi chưa có ADR.

## Phương án đã cân nhắc
1. **Chỉ nâng trần lõi lên 6 000, giữ plan như viết.** Ít sửa nhất; lõi ~5 750 (96 %) ngay cuối Phase 2, vượt mức
   cảnh báo, phải tách tiếp đầu Phase 3. Không chọn riêng lẻ.
2. **Tách 4 package, trần lõi 5 500 cố định** (đề xuất của phiên điều phối). Lõi ~5 100. Owner giữ phần tách nhưng chọn
   trần 6 000 để có thêm chỗ.
3. **Giữ 4 000.** Phải dời guard (code bảo mật đã có) khỏi lõi và lùi AC sang Phase 3, vẫn ~4 350. Không chọn.

Chọn: **6 000 cố định + tách 4 package** (Owner, 2026-12-15).

## Hệ quả
- Lõi có chỗ cho toàn bộ phần lõi của Phase 2 mà không phải dời guard hay lùi AC; phần cài đặt không cần transaction của
  lõi ra package dịch vụ, mỗi package có chủ và trần riêng.
- Repo thêm 4 package (tổng 11 package dịch vụ, gồm `service-memory`), thêm `package.json` / `tsconfig.json`, quy tắc
  `services-dag` và `CODEOWNERS` cho từng package. Cả bốn khung tạo trong một PR của luồng N-b (T-06-44).
- Hai PR plan G3 (#147, #148) sửa khoảng 20 task theo vị trí mới (phương án C của F14, b của F09, B của F13, plugin
  snapshot và đọc `.aidev/` sang `service-config`).
- 02 ghi Decider và vòng đời finding theo vị trí mới (§5b, §3.7, §10.3): lõi giữ cổng và phần ghi trong transaction, phần
  tính ở `service-decisions` / `service-review`.
- Code: `scripts/size-check.ts` (`PACKAGE_LOC_BUDGETS`, thông báo trỏ ADR-014) và `scripts/test/gates.test.ts` sửa trong
  một PR code riêng (03 §7: không trộn code với sửa spec), merge ngay sau PR của ADR này.
- Sau khi PR tách (#151) cùng PR tài liệu bước 7 (#146) merge, PR của ADR này cập nhật: `README.md` (dòng `pnpm size`);
  01 §3 (cây package), §3.1 (cạnh phụ thuộc của bốn package mới), §3.2 (bảng trần); kế hoạch Phase 2 (dòng trần lõi,
  bảng package, §6: Decider / approval không còn trọn trong lõi, hàng N-b thêm `packages/services/*`, `size-check`,
  `.dependency-cruiser.cjs`, `CODEOWNERS` cho T-06-44). Dòng trạng thái của ADR-013 ghi §4 superseded by ADR-014, như ADR-012 đã ghi khi bị ADR-013 thay; nội dung ADR-013 không sửa (03 §4.2).
