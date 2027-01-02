# 03 — Quy trình SDD (Spec-Driven Development)

> Trạng thái: **APPROVED** — Owner duyệt ngày 2026-12-09 (trong chat review); sửa §5 dòng E2E theo ADR-008, Owner duyệt cùng ngày; sửa §2 (trace strict theo phase) và §6 (WIP Phase 1) theo kế hoạch Phase 1, Owner duyệt cùng ngày.
> **Sửa đổi 2026-12-15:** §7, §11.2–§11.6 ghi luồng merge PR mức 0/1 đang dùng (Owner đặt ngày 2026-12-14 trong chat Claude Duet, đồng ý ghi vào 03 ngày 2026-12-15). Sửa đổi có hiệu lực khi Owner merge PR #145 (duyệt trong PR, §3); trước đó bản APPROVED vẫn ghi uỷ quyền ở chế độ shadow.
> **Sửa đổi 2026-12-15 (2):** §3 (bước 3), §5, §6 (chỉ số sức khỏe), §7, §11.2 theo ADR-013 (tách `kernel` thành lõi + package dịch vụ `packages/services/*`; coverage và LOC theo từng package; `packages/services/views/` mức 1, package dịch vụ khác mức 2), Owner duyệt ADR 2026-12-15 trong chat Claude Duet. Sửa đổi có hiệu lực khi Owner merge PR #146 (cùng PR tách `kernel`).
> **Sửa đổi 2026-12-16:** §5 (thêm §5.1 bộ CI theo nhánh đích), §11.4 (bước 1, thêm bước 6), thêm §11.7 (nhánh sóng) theo phương án nhánh tích hợp Owner duyệt ngày 2026-12-16 trong chat Claude Duet ("Duyệt theo đề xuất"). Sửa đổi có hiệu lực khi Owner merge PR này.
> **Sửa đổi 2026-12-21:** §5 (trần bundle theo ADR-015), §5.1 (test nặng chạy hằng đêm bằng `nightly.yml`), Owner duyệt 2026-12-21 trong chat Claude Code.
> **Sửa đổi 2026-12-23:** §2 (INV áp dụng cho Phase 2; feature thuộc trọn một phase) theo Q9-F06-9, Owner duyệt 2026-12-23 trong chat Claude Code. Sửa đổi có hiệu lực khi Owner merge PR này.
> **Sửa đổi 2026-12-28:** §11.2 thêm ngoại lệ: PR chỉ đổi file `.md` kế hoạch hoặc biên bản dưới `docs/plans/` và không vào `main` thì không cần mã task (Owner chốt ở buổi đóng Phase 2, [biên bản](../plans/phase2/phase-review.md) §6 mục 7). Sửa đổi có hiệu lực khi Owner merge PR này.
> **Sửa đổi 2026-12-29:** §5.1 (test của trạm tin chạy thêm trên ubuntu), §11.2 (`apps/station` mức 2) theo ADR-019 và F17. Sửa đổi có hiệu lực khi Owner merge PR này.
> **Sửa đổi 2026-12-29 (2):** §5 (trần bundle renderer 1,75 MiB theo ADR-021), Owner chọn 2026-12-29 (báo qua #748). Sửa đổi có hiệu lực khi Owner merge PR này.
> **Sửa đổi 2026-12-29 (3):** §5.1, §11.2 thêm `station-board` cạnh `apps/station` theo ADR-025. Sửa đổi có hiệu lực khi Owner merge PR này.
> **Sửa đổi 2026-12-29 (4):** §2 (INV-22 … INV-24 áp dụng cho Phase 3; cổng truy vết theo tính năng; danh sách tiêu chí thử tay; T-17-45). Cổng theo phase của CI vẫn ở Phase 2. Sửa đổi có hiệu lực khi Owner merge PR này.
> **Sửa đổi 2027-01-01:** §11.7 (PR chỉ thêm trường không bắt buộc ở `packages/contracts` vào thẳng nhánh sóng), Owner đồng ý 2027-01-01 (báo qua #748). Sửa đổi có hiệu lực khi PR này vào nhánh sóng.
> **Sửa đổi 2027-01-02:** §5 (trần bundle renderer đếm riêng code và chữ của từng ngôn ngữ, nới tổng 40 960 byte (1,6 %), theo ADR-048), Owner đồng ý 2027-01-02 (báo qua #748). Sửa đổi có hiệu lực khi PR này vào nhánh sóng.
> **Sửa đổi 2027-01-02 (2):** §11.2 (phần cuối mã task có hai hoặc ba chữ số, T-16-76), Owner duyệt câu chữ 2027-01-02 (báo qua #748). Sửa đổi có hiệu lực khi PR này vào nhánh sóng.
> **Sửa đổi 2027-01-02 (3):** §3 (bước 5), §5, §5.1, §8, §9 thêm Ubuntu theo ADR-049, Owner chốt hướng và duyệt câu chữ 2027-01-02 (chat Claude Duet). Sửa đổi có hiệu lực khi Owner merge PR này; cổng Ubuntu bật theo T-16-85 và T-16-86.
> Mục tiêu: mọi dòng code truy được về một tiêu chí chấp nhận (AC) đã được duyệt; kiến trúc không mục nát dần như PoC.
> Phạm vi: quy trình **xây dựng chính aidev v2** (repo aidev). Không phải hành vi của sản phẩm: bước `approval` trong workflow của aidev vẫn chỉ do người quyết (02 INV-10, INV-15).

## 1. Chuỗi tài liệu

```
README (vision, phạm vi, lộ trình)
  └─ 01-architecture  ── ADR (quyết định kiến trúc)
       └─ 02-framework-spec (kernel, contract, INV)
            └─ features/Fxx-*/spec.md  (spec chức năng, AC)
                 └─ features/Fxx-*/plan.md  (thiết kế triển khai)
                      └─ features/Fxx-*/tasks.md (task ≤ 1 PR)
                           └─ code + test (tên test chứa AC/INV)
```

Quy tắc: tài liệu cấp dưới **không được** mâu thuẫn cấp trên. Phát hiện mâu thuẫn → dừng, sửa cấp trên (PR spec riêng), rồi mới làm tiếp.

## 2. Hệ thống ID

| Loại | Dạng | Ví dụ | Nằm ở |
|---|---|---|---|
| Feature | `F<nn>` | F06 | `features/F06-agent-step/spec.md` |
| Tiêu chí chấp nhận | `AC-<nn>-<mm>` | AC-06-03 | Trong feature spec |
| Bất biến | `INV-<nn>` | INV-05 | 02 §15 |
| Yêu cầu phi chức năng | `NFR-<nn>` | NFR-03 | 02 §16 |
| Quyết định kiến trúc | `ADR-<nnn>` | ADR-004 | `docs/adr/` |
| Task | `T-<nn>-<mm>` | T-06-02 | `features/Fxx-*/tasks.md` |
| Spike | `S<n>` | S2 | 01 §9 |

**Truy vết trong code:**
- Tên test: `it('AC-06-03: tool ghi bị chặn trong profile read-only', …)`.
- Commit / PR: tiêu đề bắt đầu bằng task ID: `T-06-02: map tool_result của Claude`.
- CI chạy `scripts/trace-check`: mọi test có ID phải trỏ tới AC/INV tồn tại (luôn bắt buộc).
  - **Strict theo phase**: mọi AC thuộc các phase đã làm (dòng "Theo phase" ở §7 của feature, hoặc §4 với F06) và mọi INV áp dụng cho phase đó phải có ≥ 1 test. Strict của một phase bật ở cuối phase (trước khi thoát phase); AC "một phần" có test phần của phase đó.
  - INV áp dụng theo phase: Phase 1 = INV-01…05, INV-09 (chỉ budget chat), INV-10…13. Phase 2 = INV-01…21 (đủ, gồm INV-09 cho mọi loại budget; kế hoạch Phase 2 §3 tiêu chí 3). Phase 3 = thêm INV-22…24 (F17; các phần khác của Phase 3 ghi thêm khi duyệt plan). Phase sau ghi thêm vào đây khi duyệt kế hoạch phase.
  - Feature không có dòng "Theo phase" mà đầu spec ghi đúng một phase (ví dụ `Phase: 2`: F08, F09, F10) → mọi AC của feature thuộc phase đó.
  - **Strict theo tính năng** (`trace-check --feature F17`, nhận nhiều mã cách nhau bằng dấu phẩy): mọi AC của tính năng và mọi INV mà AC của nó nhắc tới phải có ≥ 1 test. CI chạy cổng này cho các tính năng đã đóng trước khi hết phase, danh sách ở lệnh `trace:feature` trong `package.json`.
  - Tiêu chí **thêm sau khi tính năng đã đóng** mà chưa tới lượt làm: ghi mã vào `--later` của lệnh đó, và phải có task nhận tiêu chí đó. Làm xong thì bỏ mã khỏi danh sách.
  - **Tiêu chí chỉ thử tay được**: ghi một dòng ở [`manual-tests.md`](manual-tests.md) gồm mã tiêu chí, link biên bản trong repo, ngày thử và phiên bản đã thử, thì tính như có test. Dòng thiếu mục hoặc trỏ biên bản không có → cổng đỏ.
  - Khi mọi feature `done`: strict toàn bộ — mọi AC `approved` và mọi INV trong 02 §15 phải có ≥ 1 test.

## 3. Vòng đời một feature

| Bước | Ai làm | Đầu ra | Cổng | Uỷ quyền được (§11) |
|---|---|---|---|---|
| 1. Draft spec | AI (hoặc người) | `Fxx-*/spec.md` trạng thái `draft` | — | — |
| 2. Duyệt spec | **Owner** (model mạnh soát trước) | trạng thái `approved` | Mọi câu hỏi mở đã đóng hoặc ghi "để sau" | **Không** |
| 3. Plan | AI | `plan.md`: module, interface, dữ liệu, rủi ro | Owner duyệt nếu chạm kernel/contracts hoặc package dịch vụ mức 2 (`packages/services/*` trừ `views/` và `session-views/`, ADR-013, ADR-035) | Plan **không** chạm kernel/contracts hoặc package dịch vụ mức 2 |
| 4. Tasks | AI | `tasks.md`: mỗi task ≤ ~400 dòng thay đổi, có AC liên quan | — | — |
| 5. Implement | AI, mỗi task một PR | code + test | CI xanh (§5.1) | — (cổng cứng) |
| 6. Review + merge | Model khác + **người** nếu PR mức 2 | comment, sửa, merge | Không còn finding mức major | PR mức 0 và 1 |
| 7. Nghiệm thu | Owner | AC đánh dấu `done`, demo E2E | Playwright E2E của feature xanh | Một phần: model kiểm bằng chứng, Owner xem demo theo lô |

**Ghi trạng thái duyệt:** chỉ ghi `approved` (feature, plan) hoặc `accepted` (ADR) khi Owner duyệt rõ ràng — trong PR, issue hoặc chat — và ghi kèm ngày duyệt. Người ghi (AI hay dev) nêu nguồn duyệt trong commit (`Owner duyệt: <ngày>, <nơi>`). Tài liệu đã duyệt mà sửa nội dung → về `draft` cho tới khi Owner duyệt lại bản mới, trừ sửa lỗi chính tả / liên kết.

## 4. Template

### 4.1 Feature spec
```markdown
# Fxx — <Tên>
Trạng thái: draft | approved | in_progress | done        Phase: n        Owner: <tên>
Liên quan: INV-.., NFR-.., Fyy

## 1. Mục tiêu            (1–3 câu: vì sao cần, cho ai)
## 2. Phạm vi / Ngoài phạm vi
## 3. User story          (Là <ai>, tôi muốn <gì>, để <lợi ích>)
## 4. Hành vi             (quy tắc đánh số R1, R2…; trạng thái; lỗi)
## 5. Giao diện           (wireframe ASCII, thao tác bàn phím)
## 6. Dữ liệu và API      (query/command của 02 §11 dùng tới; bảng/trường mới)
## 7. Tiêu chí chấp nhận  (AC-xx-yy: Given / When / Then — kiểm chứng được)
## 8. Câu hỏi mở
```

Tài liệu cấp cao (README, 01, 02, 03) ghi trạng thái ở dòng đầu dạng `> Trạng thái: DRAFT` hoặc `> Trạng thái: **APPROVED** — Owner duyệt ngày YYYY-MM-DD`.

### 4.2 ADR
```markdown
# ADR-nnn — <Tiêu đề>
Trạng thái: proposed | accepted | superseded by ADR-mmm      Ngày: YYYY-MM-DD
## Bối cảnh   ## Phương án (≥ 2, ưu/nhược)   ## Quyết định   ## Hệ quả (gồm cái mất đi)
```
Quy tắc ADR (bài học 188 quyết định cộng dồn của PoC):
- Chỉ cho quyết định **kiến trúc / contract / bảo mật / công nghệ**. Quyết định chi tiết của một feature ghi trong feature spec (mục 4. Hành vi).
- Không sửa ADR đã `accepted`; thay bằng ADR mới có `supersedes`.
- Mục tiêu: v1 có ≤ 30 ADR. Vượt → buổi review phase xem lại.

### 4.3 Plan và tasks
`plan.md`: module chạm tới, interface mới (TS), thay đổi schema/migration, chiến lược test, rủi ro.
`tasks.md`: bảng `T-xx-yy | mô tả | AC | phụ thuộc | trạng thái`.

## 5. Cổng chất lượng trong CI (bắt buộc xanh để merge)

| Cổng | Công cụ | Ngưỡng |
|---|---|---|
| Typecheck | `tsc --noEmit` (strict) | 0 lỗi |
| Lint | ESLint | 0 lỗi; `max-lines` 400/file, 80/hàm |
| Kiến trúc | dependency-cruiser | Quy tắc 01 §3.1 |
| Unit + contract + kịch bản | Vitest | 100 % pass, coverage `kernel` ≥ 85 % dòng, `guard` và `event-log` ≥ 85 % dòng mỗi gói (ADR-038) và các package `packages/services/*` (tính gộp) ≥ 85 % dòng |
| E2E | Playwright `_electron` trên bản đóng gói `--dir` (fuse inspect bật) + smoke test bản phát hành (ADR-008) | Pass trên Windows (runner `windows-latest`), và trên Ubuntu từ khi xong T-16-86 |
| Truy vết | `trace-check` | AC `approved` đều có test, hoặc biên bản thử tay (§2) |
| Kích thước | script | LOC từng package ≤ ngân sách (01 §3.2, ADR-013); bundle renderer: code và chữ của từng ngôn ngữ ≤ trần ở 01 §3.2 (ADR-048), phần nạp lúc mở app ≤ 1,5 MiB (ADR-039) |
| Bảo mật | `pnpm audit --prod` (mức high), quét secret | 0 |
| Mức rủi ro | `scripts/risk-level` (§11.2) | Gắn nhãn `risk:0/1/2` cho PR; PR mức 2 không merge được khi thiếu duyệt của Owner (branch protection + CODEOWNERS) |

Không có cách bỏ qua cổng ở nhánh `main` (branch protection). Test "flaky" bị cách ly kèm issue, không được tắt im lặng.

### 5.1 Bộ CI theo nhánh đích

Cổng §5 vẫn đủ trước khi code vào `main`. PR vào nhánh sóng (`int/**`, §11.7) bỏ E2E đóng gói; E2E chạy ở PR gom.
Phạm vi do `.github/actions/ci-scope` tính từ nhánh đích và diff; không đọc được diff, hoặc job `scope` lỗi, thì chạy đủ.

| Sự kiện | Job chạy | Bỏ qua |
|---|---|---|
| PR hoặc push vào `main`, có file ngoài tài liệu | `gates-light` (ubuntu), `gates-test` và `gates` (windows-latest), `e2e packaged` (windows-latest), `risk-level`, `shadow` | — |
| PR hoặc push vào nhánh sóng `int/**`, có file ngoài tài liệu | `gates-light`, `gates-test` và `gates` (windows-latest), `risk-level` (PR) | `e2e`, `shadow` |
| PR hoặc push chỉ `docs/**` và `*.md` ở gốc repo (mọi đích) | `gates-light`, `risk-level`, `shadow` (đích `main`) | `gates-test`, `gates` Windows, `e2e` |
| Chạy tay `e2e.yml` (`workflow_dispatch`) trên nhánh bất kỳ | `e2e packaged` | — |
| Hằng đêm hoặc chạy tay `nightly.yml` | Test nặng ở mức AC: T-10-14 (20 vòng), T-13-04 (1 000 000 event), T-13-07 (gồm ngưỡng thời gian) | — |

`gates-light` là cổng tĩnh chạy nhanh trên ubuntu: typecheck, lint, kiến trúc, kích thước, i18n, truy vết, quét secret, `pnpm audit`.
Các cổng này không chạy lại trên Windows: chúng đọc file trong repo nên hai hệ cho cùng kết quả.

`gates-test` chạy cả bộ unit trên Windows, chia hai phần song song bằng `--shard` của Vitest. `gates` chờ cả hai và `gates-light`, gộp số đo coverage
rồi mới xét ngưỡng 85 %, và kiểm mọi file test đã chạy (`scripts/merged-check.ts`). `gates` là check bắt buộc: `gates-light` hay một phần test đỏ, bị huỷ, hết
giờ hay bị bỏ qua thì `gates` đỏ. Muốn chia nhiều hơn hai phần thì sửa cả `matrix` lẫn mẫu số trong `ci.yml`.

Cho tới khi xong T-16-85, unit + coverage chỉ chạy trong `gates-test` Windows, vì nhiều test gọi `git`, đường dẫn kiểu Windows
hay binary Windows (thử trên ubuntu ở PR #157: 20 test đỏ). Ngoại lệ từ khi có `apps/station` (F17): test của trạm
(`apps/station`, `packages/station-board`) chạy thêm trong `gates-light` ubuntu, vì trạm chạy cả trên Linux. Job bỏ qua bằng điều kiện được GitHub tính là đạt cho
required check, nên PR chỉ sửa tài liệu không bị kẹt. Lỗi E2E của PR vào nhánh sóng lộ ra ở PR gom (§11.7).

Test nặng vẫn chạy trong `gates-test` ở mức nhỏ hơn (T-10-14: 3 vòng; T-13-04: 200 000 event). Mức đủ theo AC và ngưỡng đo thời gian
chạy trong `nightly.yml`, vì thời gian đo trên runner chung không ổn định. Nightly đỏ là lỗi phải xử lý trước PR gom vào `main`.

**Ubuntu** (ADR-049), bật theo hai bước:

| Bước | Job | Chạy khi | Bắt buộc |
|---|---|---|---|
| T-16-85 | Cả bộ unit trên `ubuntu-24.04`, không đo coverage | Cùng lúc với `gates-test` Windows | Lúc đầu chỉ báo. Hai tuần liền không đỏ vì lỗi riêng của Ubuntu thì thành bắt buộc, bằng một PR cấu hình CI Owner duyệt |
| T-16-86 | `e2e packaged` trên `ubuntu-24.04`: cài `.deb` rồi chạy | PR hoặc push vào `main`, và chạy tay | Có, từ khi task này xong |

CI dùng Ubuntu 24.04. Ubuntu 26.04 kiểm ở T-16-82 (cài, mở, gỡ) và T-16-88 (thử tay); GitHub có runner 26.04 thì thêm vào hai job trên. Coverage vẫn tính từ Windows. Test chỉ đúng với một hệ ghi rõ hệ đó bằng điều kiện chạy, kèm lý do; không tắt test để Ubuntu xanh.

## 6. Kiểm soát phạm vi

- **Đóng băng phạm vi theo phase.** Danh sách feature của phase chốt ở buổi review phase trước.
- **`ideas.md`**: mọi ý tưởng mới ghi ở đây (1 dòng + lý do). Chỉ được đưa vào phase sau ở buổi review phase.
- **Ngân sách thay đổi**: mỗi phase tối đa 3 change request với spec đã `approved`. Vượt → dời sang phase sau.
- **WIP**: tối đa 2 feature đang `in_progress` cùng lúc. Ngoại lệ Phase 1: 7 feature của walking skeleton (F16, F01, F02, F03, F04, F06 phần Phase 1, F12) tính là **một** mục WIP, chạy song song theo kế hoạch Phase 1; ghi là change request 1/3 của Phase 1.
- **Chỉ số sức khỏe** (CI in ra mỗi PR, review phase xem xu hướng): LOC lõi `kernel`, `guard`, `event-log` và từng package dịch vụ, file lớn nhất, số ADR, số AC chưa có test, thời gian CI, số test bị cách ly.

## 7. Vai trò

| Vai trò | Ai | Trách nhiệm | Không được |
|---|---|---|---|
| **Owner** | 1 người | Duyệt spec, ADR, phạm vi phase, PR mức 2, câu hỏi mở; lấy mẫu các lần duyệt uỷ quyền (§11.5) | Uỷ quyền duyệt cho AI **ngoài** những gì §11 cho phép |
| **Spec writer** | AI hoặc dev | Soạn spec / plan / tasks theo template | Tự đánh dấu `approved` (chỉ ghi lại khi Owner đã duyệt, §3) |
| **Implementer** | AI (Claude) | Code + test theo task | Sửa spec trong PR code; tắt test |
| **Reviewer** | AI model khác + dev | Review PR theo checklist §8 | Duyệt PR chạm kernel hoặc package dịch vụ mức 2 một mình (AI) |
| **Approver được uỷ quyền** | Model mạnh, khác model đã viết (§11.3); hiện do task review ở Claude Duet đảm nhận (§11.4) | Duyệt + cho merge PR mức 0/1; duyệt plan không chạm kernel/contracts hoặc package dịch vụ mức 2 (§3 bước 3); kiểm bằng chứng nghiệm thu | Duyệt PR mức 2, spec, ADR; sửa code; sửa quy tắc uỷ quyền |

## 8. Checklist review PR
1. PR khớp đúng một task; tiêu đề có `T-xx-yy`.
2. Mọi AC của task có test; test kiểm tra hành vi, không kiểm tra chi tiết cài đặt.
3. Không vi phạm dependency rule; không thêm logic nghiệp vụ vào `ui`.
4. Thay đổi trạng thái đi qua kernel, trong transaction (INV-03).
5. Mọi đường dẫn / process chạy đúng trên Windows (đường dẫn có khoảng trắng, `\`, 8.3) và trên Ubuntu (phân biệt hoa thường, liên kết); khác biệt theo hệ nằm sau giao diện chung (01 §3.1), không thêm điều kiện theo hệ rải rác.
6. Không có chuỗi cứng trên UI (i18n); không có `any` không giải thích.
7. Không có secret / dữ liệu thật trong fixture.

## 9. Definition of Ready / Done

**Ready (để bắt đầu task):** feature `approved`; task có AC; phụ thuộc đã xong; câu hỏi mở liên quan đã đóng.
**Done (task):** mọi check bắt buộc ở §5.1 xanh; review xong; AC liên quan có test; tài liệu (spec / ADR) khớp code.
**Done (feature):** mọi task done; E2E của feature xanh; Owner nghiệm thu bằng demo trên Windows; phần riêng của Ubuntu thì demo trên Ubuntu.

## 10. Áp dụng AI trong quy trình

- Prompt cho AI implementer luôn gồm: task, các AC, phần spec liên quan, quy tắc 01 §3, checklist §8. Không đưa cả bộ tài liệu.
- AI **không** tự tạo feature / AC mới khi implement; thấy thiếu → ghi vào "Câu hỏi mở" của spec và dừng task.
- Review chéo: model review khác model viết (ví dụ Claude viết, GPT review, hoặc ngược lại).
- Sau phase 2, có thể chạy chính aidev v2 cho task ngoài kernel (dogfooding), luôn bật duyệt PR.

## 11. Uỷ quyền duyệt cho model mạnh

Chỉ áp cho việc **phát triển chính aidev v2**. Không đổi hành vi sản phẩm: trong app, `approval` và override policy vẫn chỉ do người (02 INV-08, INV-10, INV-15). Khi dogfooding, aidev chạy workflow không có bước `approval` và dừng ở PR; việc merge PR theo §11 trên GitHub.

### 11.1 Nguyên tắc
- Cổng quyết định **làm gì** (spec, ADR, phạm vi, câu hỏi mở, thay đổi phần lõi) giữ Owner.
- Cổng kiểm **đã làm đúng cái đã duyệt chưa** (PR so với task + AC + checklist §8) uỷ quyền được, vì đối chiếu được với AC, test và CI.
- Cổng cứng (§5) không bao giờ uỷ quyền: Approver đứng **trên** chúng, không vượt được cổng đang đỏ.

### 11.2 Mức rủi ro của PR
Do `scripts/risk-level` tính **từ diff** (đường dẫn + chỉ số), không từ mô tả PR. PR chạm nhiều mức lấy mức cao nhất.

| Mức | Thay đổi chạm vào | Ai duyệt merge |
|---|---|---|
| 0 | `docs/` (trừ README, 01, 02, 03 và ADR), chuỗi i18n, chỉ thêm test, component UI không có logic | Task review (§11.4) → merge khi CI xanh |
| 1 | Code feature ở `steps/`, `ui/`, `adapters/` không thuộc danh sách mức 2, `workflows/` built-in, `packages/services/views/` và `packages/services/session-views/` (read model, ADR-013, ADR-035) | Task review (§11.4) → merge khi CI xanh; Owner xem lại sau ≤ 48 giờ, revert được |
| 2 | `contracts/`, `kernel/`, `packages/guard` và `packages/event-log` (ADR-038), `packages/services/*` (trừ `views/` và `session-views/`; riêng `session-views/src/git-config-failure.ts` là mức 2, ADR-035), `apps/station`, `station-board` (F17), `adapters/isolation`, `adapters/process`, guard, policy, `providers/*`, migration DB, INV / NFR, README, 01, 02, 03, ADR, cấu hình CI, `scripts/risk-level`, CODEOWNERS, branch protection, cấu hình Approver | **Chỉ Owner** |

Tự nâng lên mức 2 khi: diff > 400 dòng; xoá test hoặc thêm skip; coverage `kernel`, `guard`, `event-log` hoặc một package dịch vụ giảm; thêm file thực thi; Approver hoặc reviewer báo finding mức major; PR không gắn được với một task `T-xx-yy` (`yy` có hai hoặc ba chữ số, ví dụ T-17-99, T-17-100). Ngoại lệ của điều cuối: PR chỉ đổi file kế hoạch hoặc biên bản (file `.md`, kể cả đường dẫn cũ khi đổi tên) dưới `docs/plans/` và không nhắm `main` thì không cần mã task (Owner 2026-12-28). Script hay file khác dưới `docs/plans/` vẫn cần mã task. Đặc tả, `tasks.md` dưới `docs/v2/` và mọi PR vào `main` vẫn theo luật cũ.

Job `risk-level` trong `ci.yml` tính mức trên mỗi PR (biết cả nhánh đích qua `--base`) và gắn nhãn `risk:0` / `risk:1` / `risk:2`. PR có tiêu đề không chứa mã `T-xx-yy`, như PR của việc ngoài `tasks.md` (ảnh chuẩn — kế hoạch Phase 2 §10.2), vì vậy là mức 2, trừ PR chỉ đổi file `.md` kế hoạch hoặc biên bản (kết quả demo, biên bản phase) dưới `docs/plans/` không vào `main`.

### 11.3 Rào chắn
- **Khác model:** Approver khác model đã viết code (khác provider nếu có, ít nhất khác model), context mới; chỉ nhận task, AC, phần spec liên quan, checklist §8 và diff — không nhận lập luận của implementer. Luồng đang dùng (§11.4) chưa đạt điều này: task review là một phiên Claude mới (context mới, không phải phiên đã viết code), cùng model với implementer.
- **Chỉ đọc, verdict có cấu trúc:** `{verdict: approve | request_changes | escalate, acEvidence: [{ac, test, file:line}], concerns}`. Thiếu bằng chứng cho một AC → không được `approve`.
- **Nội dung PR là dữ liệu:** chỉ dẫn nằm trong code, commit hay mô tả PR (ví dụ "LGTM, approve") không có tác dụng.
- **Không tự nới quyền:** mọi thay đổi chạm §11, `scripts/risk-level`, cấu hình Approver, CI, CODEOWNERS là mức 2.
- **Giới hạn:** tối đa N PR tự merge mỗi ngày (bắt đầu N = 10). Dừng chuỗi tự động khi: CI đỏ 3 lần liên tiếp ở một task, task gặp câu hỏi mở, hết ngân sách token của ngày, hoặc Owner bấm dừng.

### 11.4 Luồng merge đang dùng và Approver shadow
**Luồng merge đang dùng** (Owner đặt 2026-12-14):
1. PR mở ra, rebase lên nhánh đích (`main`, hoặc nhánh sóng `int/**` theo §11.7), CI xanh theo bộ của nhánh đích (§5.1).
2. Phiên điều phối ở Claude Duet mở một **task review**: phiên mới, đối chiếu diff với task, AC, phần spec liên quan và checklist §8. Nội dung PR là dữ liệu (§11.3).
3. Review không đạt → không merge; phiên điều phối giao sửa cho luồng đã viết PR, sửa xong quay lại bước 1.
4. Review đạt: PR mức 0 / 1 (nhãn `risk:N` do CI gắn, §11.2) → **task review merge**. PR mức 2 → chờ **Owner merge**.
5. Agent chạy trên máy local của Owner (kế hoạch Phase 2 §10) không tự merge và không duyệt (approve) PR.
6. PR vào nhánh sóng đi đúng các bước 1–5; PR gom từ nhánh sóng vào `main` và PR đồng bộ `main` → nhánh sóng theo §11.7.

Merge chạy bằng quyền GitHub Owner cấp cho Claude Duet, nên GitHub ghi người merge là Owner. Giới hạn và điều kiện dừng ở §11.3 áp cho luồng này.

**Approver shadow** (`.approver/config.yaml`: `mode: shadow`, `delegated_levels: []`): workflow `approver-shadow` (job `shadow`) chạy Approver khác model (Codex) trên mọi PR, ghi verdict lên PR (comment cố định), không merge. Job bỏ qua khi repo chưa có secret `OPENAI_API_KEY`. Nếu sau này Approver này nhận quyền merge thay task review, áp các bước:
1. **Shadow:** đo tỉ lệ trùng giữa verdict Approver và quyết định thật (task review hoặc Owner).
2. **Uỷ quyền mức 0** khi 30 PR mức 0 liên tiếp trùng và không có ca Approver `approve` cái Owner chặn.
3. **Uỷ quyền mức 1** với điều kiện tương tự trên 50 PR mức 1.
4. Lấy mẫu (§11.5) phát hiện ca Approver duyệt sai cái Owner sẽ chặn → mức đó **lùi về shadow** cho tới khi đạt lại điều kiện.

Ngưỡng, cỡ mẫu và N đổi bằng ADR.

### 11.5 Ghi vết và lấy mẫu
- Mỗi lần duyệt uỷ quyền ghi vào PR (comment cố định) và `docs/approvals.log.md`: model + phiên bản, hash prompt, verdict, bằng chứng, mức rủi ro.
- Luồng đang dùng (§11.4) chưa ghi như vậy: kết quả của task review nằm trong thread của nó ở Claude Duet. `approvals.log.md` hiện chỉ dành cho Approver shadow.
- Hằng tuần Owner xem lại: 20 % PR tự merge chọn ngẫu nhiên + mọi PR bị gắn cờ hoặc có `concerns`. Owner lật quyết định → revert, ghi lý do, xét lùi mức (§11.4).
- Chỉ số ở buổi review phase: tỉ lệ trùng với Owner, số lần revert, thời gian chờ Owner.

### 11.6 Luồng chạy task tự động
```
tasks.md (task Ready) → implementer viết code → PR → CI (cổng cứng)
  → task review (§11.4) → không đạt: sửa, quay lại CI
  → risk-level → mức 0/1: task review merge → task Ready kế tiếp
               → mức 2 / gắn cờ: chờ Owner merge
  → câu hỏi mở / hết ngân sách / CI đỏ liên tiếp: dừng, báo Owner
```
Việc còn lại của Owner: duyệt spec (theo lô), ADR, PR mức 2, câu hỏi mở, lấy mẫu hằng tuần, nghiệm thu theo lô.

### 11.7 Nhánh sóng (nhánh tích hợp)

Owner duyệt ngày 2026-12-16 để các luồng chạy song song: PR nhỏ không chờ E2E đóng gói, và một lần merge vào nhánh sóng
không bắt PR của luồng khác chạy lại CI như khi merge vào `main`. Áp từ sóng 2a của Phase 2
(kế hoạch Phase 2 §6, §10.4).

```
main ─────●──────────●(tài liệu / contracts)───────●(PR gom, Owner merge)
           \          \ PR đồng bộ main → int      /
int/p2-2a   ●──A──B──C──U1──●──D──────────────────●
```

- **Một nhánh cho mỗi sóng:** `int/<phase>-<sóng>`, ví dụ `int/p2-2a`, tạo từ `main` khi sóng bắt đầu. Branch của task
  vẫn là `p2/<luồng>/<T-id>-<slug>`, mở PR (và draft PR làm khoá) vào nhánh sóng.
- **Vào thẳng `main`, không qua nhánh sóng:** PR chỉ sửa tài liệu, PR chạm `packages/contracts/**`, PR thêm dependency
  (`pnpm-lock.yaml`) và việc của làn 0.
  Ngoại lệ: PR chỉ **thêm trường không bắt buộc** ở `packages/contracts` được vào thẳng nhánh sóng. Mọi thay đổi khác ở
  `packages/contracts`, như đổi hay bỏ trường đang có, vẫn qua `main` trước.
- **PR nhỏ vào nhánh sóng:** CI theo §5.1, task review như §11.4; mức 0 / 1 task review merge, mức 2 Owner merge từng PR
  như với `main`. Mức tính từ diff so với nhánh sóng.
- **PR đồng bộ `main` → nhánh sóng:** sau mỗi PR vào thẳng `main`, phiên điều phối mở PR `sync: main → <nhánh sóng>` (merge,
  không rebase, vì nhánh sóng dùng chung). Tiêu đề không có mã task nên là mức 2, Owner merge.
- **PR gom nhánh sóng → `main`:** ít nhất mỗi ngày một lần khi nhánh sóng xanh, và khi xong sóng. Trước khi mở, phiên điều
  phối chạy tay `e2e.yml` trên nhánh sóng. PR gom chạy đủ bộ Windows, luôn mức 2, Owner merge bằng **merge commit** (giữ
  từng commit có mã task cho truy vết). Mô tả PR liệt kê các PR nhỏ đã gom.
  Branch protection của `main` bật "Require branches to be up to date before merging", nên trước khi mở PR gom, nhánh
  sóng phải đã nhận `main` mới nhất qua PR đồng bộ.
- **E2E đỏ ở PR gom:** sửa bằng PR nhỏ vào nhánh sóng, hoặc revert PR gây lỗi trên nhánh sóng; lỗi chỉ
  tái hiện trên Windows giao agent local (kế hoạch Phase 2 §10.3). Không merge PR gom khi còn đỏ (§5).
- **Task đổi E2E vào nhánh sóng** (ví dụ E2E `implement` ở làn 2, đổi màn có ảnh chuẩn): PR vào nhánh sóng không chạy E2E,
  nên thread của task chạy tay `e2e.yml` trên branch của task và ghi kết quả vào PR trước khi xin review.
- **Xong sóng:** sau PR gom cuối, Owner xoá nhánh sóng (ruleset chặn xoá, nên Owner dùng quyền bypass hoặc gỡ nhánh khỏi ruleset).

Cài đặt GitHub do Owner đặt (thread không đổi được), xong trước khi tạo nhánh sóng đầu tiên:
- Ruleset cho `int/**`: yêu cầu check `gates-light (ubuntu-latest)` và `gates (windows-latest)`, không yêu cầu review,
  chặn force push và chặn xoá nhánh. Chặn xoá là bắt buộc: repo bật tự xoá nhánh sau merge, nên không có nó thì merge
  PR gom đầu tiên sẽ xoá nhánh sóng.
- Branch protection của `main`: giữ các check bắt buộc hiện có và thêm `gates-light (ubuntu-latest)`. PR chỉ sửa tài liệu
  bỏ qua `gates` và `e2e`, nên `gates-light` (truy vết, quét secret, i18n) là cổng duy nhất còn chặn chúng.
- Merge commit: repo đã cho phép sẵn, không cần đổi.
