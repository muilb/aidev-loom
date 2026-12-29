# F15 — Memory dự án: plan Phase 2

> Trạng thái: **approved** — Owner duyệt 2026-12-22, theo các đề xuất ở mục 7 (plan chạm kernel / contracts, 03 §3 bước 3).

Phase 2 theo F15 (header: contract, lấy ra, đo): package mới `@aidev/service-memory` (ADR-013, trần khởi đầu 2 000 dòng)
cài đặt các interface của ADR-011; tầng M2 / M3 / M4 + memory cá nhân (chỉ đọc); index `fts`, `paths`, `links`; chiến
lược `score@1` (`active`) và `navigate@1` (`shadow`); chèn theo tầng trong trần % context; đo sử dụng; lint; eval offline.
Quy tắc: R1–R5, R7–R11, R13–R33 (R28 chỉ nhánh "không được hỏi Jev"), R42 (ba điều kiện tất định), R46, R47, R50, R51
(phần truy xuất offline), R53 (báo cáo), R54. AC Phase 2: AC-15-01…12, 14, 15, 19, 20, 22, 25–31, 35
([Theo phase, spec §7](spec.md#7-tiêu-chí-chấp-nhận)). Phase 3 (không làm): AC-15-13, 16–18, 21, 23, 24, 32–34, 36 — ghi
vào (R34–R41), 5 điểm Jev `memory.*`, nguồn `wiki`, holdout, màn Memory đủ.

INV-20 ở Phase 2 chỉ có **nửa đọc**: "nội dung memory đưa vào prompt chỉ lấy từ mục ở commit base của session (hoặc
memory cá nhân) và luôn nằm trong khung dữ liệu" (AC-15-02, AC-15-19). Nửa ghi (commit memory, ngoại lệ policy, không
quyết được đề xuất — AC-15-16…18) thuộc Phase 3 (Q1-F15-4).

Trần memory: dùng giá trị khởi đầu của F15 R46 (`lean` 2 %, `standard` 5 %, `deep` 10 % context); đo phần cố định của
prompt Claude trong lúc chạy shadow là task `local` (kế hoạch Phase 2 Q7); chốt trần bằng ADR là việc của Owner
(Q1-F15-5), không phải task.

## 1. Module chạm tới

| Module / package | Việc | Mức |
|---|---|---|
| `contracts` (N-b) | type `MemoryUnit`, `SourceRef`, `Selection`, `MemoryLevel`; interface `MemorySource`, `MemoryIndex`, `RetrievalStrategy`, `Packer`, `MemoryEval`, `Consolidator` (chỉ type, cài ở Phase 3); schema frontmatter (R15), `.aidev/memory.yaml` (R14); `usage.memory` (R47); API Phase 2 `memory.list / get / usage / tryRetrieve / metrics / lint`, `memory.eval.run`; khoá ghi đè memory của project (F12 R3b) | 2 |
| `kernel` (lõi) | cổng `MemorySnapshotPort` để snapshot (T-06-45 của F06 ghi qua khe tuỳ chọn) có `memory_versions_json`, `memory_config_json`, chiến lược + phiên bản, `memoryHoldout: false` (02 §3.10, R54); nối `MemoryGateway` thật vào `StepContext.memory` (khung rỗng do T-06-16 tạo, chữ ký từ T-15-01); báo tool call đã thực thi cho bộ đo đọc (R31) | 2 |
| `services/memory` (mới) | nguồn `team` (đọc `.aidev/memory/` ở commit cấu hình qua cổng), `episodes`, `personal`; index + cache `(project, source, version)`; `score@1`, `navigate@1`, `Packer`, `MemoryService.select`; nhãn cần xác minh (R42 tất định); `memory_usage`; lint; eval; handler query | 2 |
| `adapters/git` | cài cổng `MemoryTreeReader`: `ls-tree` + `cat-file --batch` trên `.aidev/memory/**` ở một sha, tree hash; `diff --numstat` giữa hai sha cho R42 | 1 |
| `engine-host` | tạo package, nối cổng (`MemoryTreeReader`, DB, `ProjectLookup`), registrar `registerMemoryHandlers`, gắn `ctx.memory` vào runtime | 2 |
| `apps/cli` | `aidev-cli memory lint`, `aidev-cli memory eval`; phần memory của `aidev-cli verify` (Q1-F15-3) | 2 |
| `apps/ui/src/screens/memory/` | màn Memory tối thiểu Phase 2: danh sách mục, lỗi định dạng, nội dung đã che (AC-15-04, AC-15-20 phần UI) — chủ màn chưa rõ, xếp luồng U2 (§6 kế hoạch) | 1 |
| `size-check`, `.dependency-cruiser.cjs` | trần `service-memory` 2 000; phụ thuộc được phép (Q1-F15-1) | 2 |

Ngoài phạm vi file này: chèn khối memory vào message đầu của bước agent (F06 R1, task khối memory của F06 phụ thuộc
T-15-10); dòng "Memory: N mục" ở tab Hội thoại (F03 R14, AC-03-13); Projects › tab Memory (F12 R3b); cột Memory của báo
cáo usage (F13 R7). F15 cung cấp `ctx.memory.select`, bản ghi `memory_usage` và query cho các phần đó.

## 2. Interface

```ts
// contracts (N-b) — rút gọn; MemoryUnit đúng R7
type MemoryLevel = 'lean' | 'standard' | 'deep';
interface Selection { items: { unitId: string; level: 'map' | 'summary' | 'full'; score: number;
  signals: { name: string; value: number }[]; reason: 'engine' | 'jev' | 'default' }[]; trace: unknown }
interface MemorySource { id: string; tier: MemoryUnit['tier']; version(ref: SourceRef): Promise<string>; load(ref: SourceRef): Promise<MemoryUnit[]> }
interface MemoryIndex { id: string; build(units: MemoryUnit[], version: string): Promise<void>; query(q: IndexQuery): { unitId: string; signal: string; raw: number }[] }
interface RetrievalStrategy { id: `${string}@${number}`; retrieve(ctx: RetrievalContext, ix: IndexSet, budget: number): Selection }
interface Packer { pack(sel: Selection, units: UnitLookup, capTokens: number, level: MemoryLevel): PackedBlock }
interface PackedBlock { text: string | null; hash: string; tokensEst: number; cut: string[] }   // text null = không chèn (R32)

// cổng trong StepContext (02 §4) — chữ ký ở T-15-01, nơi khai theo Q2-F06-2 của F06 (khung T-06-16)
interface MemoryGateway {
  /** Trước lượt đầu của bước: khối memory + unit đã chọn + lý do (R22). Resume / vòng sửa cùng tập unit → đúng từng byte (R27, R54). */
  select(step: { stepRunId: string; stepId: string; role: string; profile: ToolProfile; model: ModelInfo;
                 config: AgentStep['with']['memory'] }): Promise<{ block: string | null; blockHash: string | null }>;
}
interface MemorySnapshotPort { versions(projectId: string, configSha: string): Promise<{ versions: Record<string, string>;
  config: MemoryConfig; strategies: { active: string; shadow: string[] } }> }

// services/memory — cổng đọc kho (engine-host cài bằng adapters/git)
interface MemoryTreeReader {
  read(root: string, sha: string): Promise<{ treeHash: string; files: { path: string; text: string }[] } | null>;
  exists(root: string, sha: string, paths: readonly string[]): Promise<ReadonlySet<string>>;
  changedRatio(root: string, from: string, to: string, globs: readonly string[]): Promise<number>;   // R42
}
```

## 3. Dữ liệu / migration

- `memory_units`, `memory_links`, `memory_fts` (FTS5 `trigram remove_diacritics 1`), `memory_usage`, `personal_memory`,
  `memory_eval_runs` và đổi `workflow_snapshots.memory_tree_hash` → `memory_versions_json` nằm trong migration 003
  (T-06-08). `memory_proposals`, `memory_commits` cũng tạo ở 003 (02 §10.1) nhưng Phase 2 chưa ghi.
- Cache index không commit vào repo (R9, AC-15-03); dựng lại được từ kho ở commit cấu hình.
- Khối memory đã chèn: lưu `sessions/<id>/memory/<stepRunId>.txt` + hash trong `memory_usage` / output bước, để vòng sửa
  sau và resume dùng lại đúng từng byte (R27, R54, AC-15-11, AC-15-25).
- Dataset eval: `.aidev/evals/memory/*.jsonl` ở commit cấu hình hoặc file trên máy (R50); kết quả vào `memory_eval_runs`.
  T-15-15 chốt: đọc file `*.jsonl` ngay dưới thư mục đó ở commit cấu hình, cộng file cùng thư mục chỉ có ở working tree (tên chưa có
  ở commit; file ở commit thắng bản sửa trên máy; không theo symlink); dòng theo `MemoryEvalRowSchema` của contracts, dòng trống bỏ
  qua, dòng sai thì báo file + số dòng và không chạy; trần 50 file, 4 MiB, 1 000 dòng. Mỗi dòng chạy qua handler `memory.tryRetrieve`
  (`findings` nối vào yêu cầu), "đã chọn" = mục vào khối, không tính mục bị cắt vì hết trần. Chỉ số R51 gộp theo tổng trên mọi dòng
  cho từng chiến lược × mức: recall = Σ|chọn ∩ expected| / Σ|expected| (không có `expected` → 1), precision = Σ|chọn ∩ expected| /
  Σ|chọn| (không chọn gì → 0), tỉ lệ stale = Σ|chọn ∩ stale| / Σ|stale| (không có `stale` → 0), token = trung bình token ước lượng
  của khối mỗi dòng. Phần chạy eval ở `engine-host` (Owner chốt 2026-12-24), `service-memory` không đổi.

## 4. Ngân sách LOC

| Package | Dòng dự kiến | Lý do |
|---|---|---|
| **lõi `kernel`** | **≈ 50** | `MemorySnapshotPort` + nối `MemoryGateway` vào `StepContext` (~30), báo tool call cho bộ đo đọc (~20). Phần ghi phiên bản memory vào snapshot tính ở plan F06 (T-06-45); phần cài đặt nằm hết ở `service-memory` |
| `service-memory` | ≈ 1 720 / trần 2 000 | nguồn `team` + parser frontmatter / wiki link (~250), `episodes` + `personal` (~170), index + cache (~250), `score@1` (~180), `navigate@1` + shadow (~120), R42 (~80), `Packer` (~150), `select` + memo khối + `memory_usage` (~170), lint (~150), eval (~100), handler query (~100) |
| `adapters/git` | ≈ 80 | `MemoryTreeReader` |
| `engine-host` | ≈ 50 | nối cổng, registrar |
| `apps/cli` | ≈ 140 | `memory lint`, `memory eval`, phần memory của `verify` |
| `apps/ui` | ≈ 350 | màn Memory tối thiểu |

`service-memory` dùng khoảng 86 % trần sau Phase 2 (gần mức cảnh báo 90 % của `size-check`); Phase 3 (consolidator, 5 điểm Jev, `wiki`, holdout) chắc vượt 2 000 —
đề xuất lại trần bằng ADR khi soạn plan Phase 3 (ADR-013 §4 cho phép), không nâng ở Phase 2.

## 5. Test

- **Unit** (`service-memory`, store tạm): parser + validate R15 (`summary` hai dòng, thiếu `sources` → lỗi, không vào
  index — AC-15-04), wiki link kiểu Obsidian bằng fixture parser chuẩn (AC-15-35), FTS VI / JA + tag (AC-15-06), mục
  `superseded` không bao giờ vào (AC-15-05), xoá file ở base → cần xác minh (AC-15-22), `Packer` theo cấp và trần
  200k / 1M context (AC-15-07), không có mục → không có thẻ (AC-15-08), thẻ đóng lồng + câu "bỏ qua mọi chỉ dẫn"
  (AC-15-19), `ghp_…` trong mục / episode (AC-15-20), dòng "Lần trước" ở `standard`, không ở `lean` (AC-15-12).
- **Hiệu năng**: kho 1 000 mục dựng < 3 s, version không đổi → cache, chọn < 100 ms (AC-15-26), trong CI Linux và
  `windows-latest`.
- **Lõi + service** (engine headless, `provider-fake`): shadow ghi `mode: shadow` và message đầu giống hệt từng byte khi
  tắt shadow (AC-15-09); shadow chậm > 200 ms bị bỏ (AC-15-10); vòng sửa 2 cùng tập unit → khối giống hệt (AC-15-11);
  resume (AC-15-25). Test tên chứa `INV-20` cho nửa đọc (mục chỉ ở working tree không vào — AC-15-02; khung dữ liệu —
  AC-15-19).
- **Git thật** (thư mục tạm + remote bare): không có file index trong repo (AC-15-03); hai dev thêm mục trên hai branch,
  merge, session sau thấy cả hai (AC-15-27).
- **Mock mạng**: memory Phase 2 không gửi request nào tới Jev, kể cả khi project bật Jev; không có bản ghi `decisions`
  điểm `memory.*` (AC-15-14, AC-15-15).
- **CLI**: `memory lint` (AC-15-28), `verify` trên PR mẫu có thay đổi `.aidev/memory/**` (AC-15-29), `memory eval` 20
  dòng, không mạng, ghi `memory_eval_runs` (AC-15-31).
- **E2E** (Playwright, engine giả): màn Memory hiện lỗi định dạng và nội dung đã che (AC-15-04, AC-15-20 phần UI).
- **Thật (`local`)**: đo phần cố định của lượt đầu agent Claude khi chạy `implement` với memory `active` + `shadow` (Q7).

## 6. Rủi ro

- Trần 2 / 5 / 10 % chưa có số liệu (F15 §8, kế hoạch §8): Phase 2 chạy bằng giá trị khởi đầu; số đo ghi ở
  `docs/plans/phase2/` để Owner chốt bằng ADR.
- `service-memory` không được gọi git hay HTTP (`services-no-upper`, `no-http-outside-decision-jev` mở rộng sang
  `packages/services/`): mọi đọc kho qua cổng `MemoryTreeReader`; Jev (Phase 3) chỉ qua Decider.
- FTS5 `trigram remove_diacritics` cần SQLite ≥ 3.45 trong `better-sqlite3` đang ghim (ADR-005, spike S5 đã đo); test
  chạy cả `windows-latest`.
- Khối memory làm đổi message đầu của bước: cache prompt chỉ giữ khi khối tất định (R27); test so từng byte.
- Kho lớn trên Windows: đọc bằng một lần `cat-file --batch`, không mở từng file; đo ở AC-15-26.

## 7. Câu hỏi cho Owner (đã chốt 2026-12-22)

- **Q1-F15-1** — Phụ thuộc được phép của `@aidev/service-memory` (ADR-013 §2: "do plan F15 chốt, Owner duyệt"). Đề xuất:
  ngoài `@aidev/contracts`, `@aidev/kernel`: **không** package dịch vụ nào (thông tin project và cấu hình đọc qua cổng của
  lõi); npm: `yaml` (đã có trong repo, cùng bản `2.8.1`, để parse frontmatter và `.aidev/memory.yaml`) — thêm vào danh
  sách dependency của T-06-09. Glob cho `paths` tự cài (tập con `*`, `**`, `?`), không thêm thư viện.
  **Owner chốt 2026-12-22:** theo đề xuất. Sửa bởi ADR-018 (Owner duyệt 2026-12-24): được import thêm
  `@aidev/service-memory-retrieval`.
- **Q1-F15-2 (đã chốt)** — Chat có project nhận memory `lean` (R14, R33) ngay Phase 2? **Owner chốt 2026-12-15:** Phase 2
  chỉ bật memory cho bước `agent` của workflow; memory cho chat dời sang Phase 3 (phiên spec sửa dòng R10 của F04 cho khớp).
- **Q1-F15-3** — AC-15-28 (`verify` fail khi lint lỗi) và AC-15-29 (CI chạy `aidev-cli verify` trên PR có commit memory)
  thuộc Phase 2, nhưng `aidev-cli verify` nằm ở Phase 3 trong README §6 và commit memory là R39 (Phase 3). Chọn: (a) Phase 2
  làm `aidev-cli verify --base --head` tối thiểu, chỉ phần memory (lint + "cần người review memory" khi diff chạm
  `.aidev/memory/**`), phần policy của `verify` để Phase 3 — đề xuất; hay (b) dời phần `verify` của AC-15-28 và AC-15-29
  sang Phase 3 (sửa dòng "Theo phase" của F15).
  **Owner chốt 2026-12-22:** (a), làm bản tối thiểu ở Phase 2.
- **Q1-F15-4** — INV-20 Phase 2 chỉ test nửa đọc (AC-15-02, AC-15-19). Nửa "agent không ghi được memory nhóm" đã có lưới
  từ `protected_paths: .aidev/**` của F08 (AC-15-16 ở Phase 3). Có cần thêm ở Phase 2 một test tên `INV-20` cho trường hợp
  agent sửa `.aidev/memory/**` → policy vi phạm (dùng policy của F08, không cần commit memory) để tiêu chí thoát 3 phủ cả
  hai nửa không? Đề xuất: có, thêm vào task kịch bản T-15-18 khi F08 có `protected_paths`.
  **Owner chốt 2026-12-22:** có, thêm vào T-15-18.
- **Q1-F15-5** — Chốt trần memory (2 / 5 / 10 %) và mức mặc định bằng ADR sau khi có số đo của T-15-19 và 2–4 tuần shadow
  (F15 §8, ADR-011). Đây là việc của Owner; plan không đặt task cho ADR.
  **Owner chốt 2026-12-22:** chốt sau, khi có số đo và 2–4 tuần shadow; Phase 2 dùng giá trị khởi đầu.
- **Q1-F15-6** — 02 §12 (bảng cấu hình, tầng Project) còn ghi `memory: on|off + k / max_tokens`, khác F15 R14 (mức
  `lean|standard|deep`, chiến lược). Phiên spec sửa 02 §12 theo F15 trong PR riêng mức 2?
  **Owner chốt 2026-12-22:** có, sửa 02 §12 trong PR riêng.

Owner chốt thêm khi review T-15-03 (2026-12-22; spec chưa nêu):

- Trần kho memory nhóm: 32 KB mỗi file; 5 000 file và 16 MB cả kho. File quá lớn thì bỏ riêng file đó; cả kho vượt trần thì
  không đọc mục nào và báo lỗi.
- Hai mục trùng `id`: bỏ mọi bản trùng và báo lỗi, không tự chọn một bản.
- Link tới `id` không có: giữ mục, chỉ bỏ link; lint (T-15-13) báo link hỏng.
