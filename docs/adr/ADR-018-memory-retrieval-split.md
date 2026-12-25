# ADR-018 — Tách phần truy xuất memory thành package `service-memory-retrieval`
Trạng thái: accepted (Owner duyệt 2026-12-24 trong chat Claude Duet: chọn phương án 1, trần 2 400 cho gói mới và giữ 3 000 cho `service-memory`, mức rủi ro 2, tách trước PR gom vào `main`)      Ngày: 2026-12-24

Bổ sung: ADR-013 §2 và bảng trần ADR-014 §4, mỗi chỗ một hàng cho package mới. Trần `service-memory` 3 000 của ADR-016 giữ nguyên.
Đây là bản tách mà ADR-016 §Quyết định 2 để dành. ADR này chỉ chốt quyết định, chưa chuyển code.

## Bối cảnh
- `service-memory` là **2 930 / 3 000** dòng, đo bằng `scripts/size-check.ts` trên `int/p2-2a` @ `802dde9c` ngày 2026-12-24. ADR-016
  dự kiến ~2 600 ở cuối Phase 2. Còn 70 dòng, đủ sửa lỗi nhỏ, không đủ cho phần Phase 3 của F15 (ghi vào, 5 điểm Jev, nguồn `wiki`, holdout).
- Plan F15 dự kiến ~1 620 dòng cho phần đã làm (1 720 trừ eval chưa làm). Số thật gấp khoảng **1,8 lần**, gồm cả việc thêm sau plan.
- T-15-15 (chạy eval) đã được Owner chốt đặt ngoài `service-memory` (2026-12-24), nên không thêm dòng vào gói này.
- Package đang chứa hai nhóm việc:
  - **truy xuất**: từ các mục đã đọc tới khối chèn vào prompt (index, chiến lược, nhãn "cần xác minh", `Packer`, `select`, thử truy xuất);
  - **kho và màn hình**: đọc các nguồn, lint, cấu hình, snapshot, đo lần đọc, các query của màn Memory.
- Nhóm truy xuất chỉ biết nguồn qua interface `MemorySource` của `contracts` (ADR-011), nên đã gần tách rời sẵn.

**Đã thử tách** trên một bản nháp của `802dde9c`, không đưa lên repo, để kiểm ranh giới ở §1–§2. Kết quả: typecheck của hai package và
`engine-host` đạt, dependency-cruiser không báo vi phạm hay vòng phụ thuộc. Test của memory, `engine-host/test/memory-*` và kiểm tĩnh INV-15 cho
kết quả từng test giống hệt trước khi tách (224 đạt; 36 đỏ ở cả hai bên, vì máy thử là Linux còn app chỉ hỗ trợ Windows). CI Windows
của từng PR chuyển sẽ kiểm nốt 36 test đó.

## Phương án đã cân nhắc
1. **Tách phần truy xuất, `service-memory` dùng gói mới** (chọn).
   - Ưu: tách gần đôi (1 280 và 1 649 dòng). Phase 3 cần tìm "3 mục gần giống" khi xử lý đề xuất (F15 R37), nên phía kho gọi index là đúng chiều.
   - Nhược: thêm một package. Vài hàm dùng chung (che secret, so glob) nằm ở gói truy xuất và `service-memory` import lại.
2. **Tách ngược chiều: gói truy xuất dùng `service-memory`.**
   - Ưu: hàm dùng chung ở lại chỗ cũ.
   - Nhược: Phase 3, phần ghi vào ở `service-memory` cần index ở gói kia, tạo thành vòng. Màn Memory và bộ đo lần đọc hiện đã dùng hàm của `Packer` (đoán ngôn ngữ, đếm token).
3. **Để nguyên, đặt phần ghi vào của Phase 3 ở package mới.**
   - Ưu: không phải chuyển code cũ.
   - Nhược: `service-memory` vẫn chỉ còn 70 dòng, trong khi `memory.relevant`, memory cho chat và nguồn `wiki` phải sửa chính phần đang có.
4. **Nâng trần lần nữa (ví dụ 5 000).** Rẻ nhất, nhưng là lần nâng thứ hai trong hai ngày và không tách được hai nhóm việc. Không chọn.
5. **Chuyển phần truy xuất sang `engine-host`.** Không có trần dòng, nhưng đưa logic chọn memory vào nơi chỉ để nối dây (ADR-016 đã loại). Không chọn.
6. **Đưa hàm dùng chung sang `contracts`.** `contracts` dùng chung với UI; không đưa bộ so glob của engine vào đó chỉ để bớt một cạnh phụ thuộc. Không chọn.

## Quyết định
Chọn **phương án 1**.

### 1. Ranh giới
Package mới: `packages/services/memory-retrieval`, tên npm `@aidev/service-memory-retrieval`.

| Package | Giữ gì (file hiện nay dưới `packages/services/memory/src`) | Dòng khi thử tách |
|---|---|---|
| `service-memory-retrieval` (mới) | index (`index-store`, `index-view`, `indexes`, `search-text`); chiến lược (`score`, `navigate`, `shadow`, `context`); `verify` (R42); `packer`; `select`; `try-retrieve`; hàm dùng chung `glob`, `text` | 1 649 |
| `service-memory` | nguồn (`team-source`, `entry`, `episodes`, `personal`); `lint`, `lint-query`; `snapshot`, `config-query`; `browse`, `usage-query`, `public`; `reads`; đăng ký mọi handler `memory.*` | 1 280 |

Bốn khai báo nhỏ đi theo bên dùng chúng để không có vòng: `RepoFiles` (từ `lint`), `EPISODE_TAGS` (từ `episodes`), kiểu
`MemorySnapshotConfig` (từ `snapshot`), hai hàm `fail` và `publicId` (từ `public`).

Hành vi không đổi: cùng bảng, cùng API, cùng khối từng byte (F15 R27, R54). Gói truy xuất ghi `memory_units`, `memory_fts`, `memory_links` và
dòng `memory_usage` `kind: injected`; `service-memory` ghi dòng `kind: read`. Phần ghi vào của Phase 3 (R34–R41) thuộc `service-memory`.

### 2. API công khai và hướng phụ thuộc

```
contracts ◀── service-memory-retrieval ◀── service-memory ◀── engine-host
                        ▲                                          │
                        └──────────────────────────────────────────┘
```

- `service-memory-retrieval` chỉ phụ thuộc **`@aidev/contracts`**: không lõi, không package dịch vụ khác, không npm. Nguồn, DB, git, chỗ lưu khối
  đều truyền vào qua tham số như hiện nay.
- `service-memory` được import thêm `service-memory-retrieval` (sửa Q1-F15-1: trước đây không package dịch vụ nào).
- Ngoài `service-memory` và `engine-host`, không package nào import gói mới. T-15-15 nếu đặt ở `apps/cli` thì đi qua `engine-host`, vì `apps/cli` chỉ được import
  `engine-host` và `contracts`.
- API công khai chỉ qua `src/index.ts`, chỉ export tên có nơi dùng:

| Cho | Export |
|---|---|
| `engine-host` (bước agent) | `createMemoryGateway`, `createMemoryIndexes`, `createVerifyMarker`; kiểu `MemoryBlockStore`, `StoredBlock`, `VerifyGit`, `ChangeQuery`, `ChangedSince` |
| `service-memory` (query, lint, nguồn) | `createMemoryIndexes`, `createVerifyMarker`, `tryRetrieve`; `EPISODE_TAGS`, `MemorySnapshotConfig`, `RepoFiles`, `fail`, `publicId`; bộ so glob; hàm che và cắt chữ của `text`; `foldText`, `norm`, `langOf`, `estimateMemoryTokens`; kiểu `MemoryIndexDb`, `VerifyGit`, `VerifyMarker`, `VerifyMarks` |
| Test của `engine-host` (ngoài các tên trên) | `INDEX_LIMITS`, `requestFiles`; kiểu `MemoryView` |
| Eval (T-15-15) | `createMemoryIndexes`, `strategy`, `retrieveVerified`, `packMemory`, `estimateMemoryTokens`; task đó chốt lại danh sách |

`service-memory` không export lại API của gói mới: nơi dùng import thẳng từ gói sở hữu.

### 3. Trần dòng

| Package | Hiện tại (thử tách) | Thêm ở Phase 3 (ước lượng) | Dự kiến cuối Phase 3 | Trần | Mức cảnh báo 90 % |
|---|---|---|---|---|---|
| `service-memory-retrieval` | 1 649 | ~310 | ~1 960 | **2 400** | 2 160 |
| `service-memory` | 1 280 | ~1 600 | ~2 880 | **3 000** (giữ ADR-016) | 2 700 |

Cách tính phần Phase 3: ước lượng thô theo từng việc, rồi nhân 1,8 như tỉ lệ thật / plan ở Bối cảnh. Chưa có plan Phase 3 nên đây là suy luận.
- Truy xuất ~170 × 1,8: `memory.relevant` (R28) 80, memory cho chat (R33) 30, `memory.still_valid` (R42) 30, đơn vị `wiki` và holdout lúc chọn 30.
- Kho ~890 × 1,8: hai consolidator (R34–R36) 180, xử lý đề xuất (R37) 180, duyệt, commit và PR memory (R38–R41) 170, nguồn `wiki` (R6) 120, memory
  cá nhân (R59) 50, đề xuất / chỉ số / dataset (R50, R51, R56) 170, holdout lúc tạo session (R52) 20.

Lý do:
- 2 400 cho gói truy xuất vì ~1 960 chỉ dùng ~82 %. Trần 2 000 thì gần chạm ngay; 2 200 thì sát mức cảnh báo 1 980.
- `service-memory` giữ 3 000 dù hiện chỉ còn 1 280 vì phần lớn Phase 3 nằm ở đây. Dự kiến ~2 880 **đã vượt mức cảnh báo 2 700**, nên theo
  ADR-016 §2, plan Phase 3 phải quyết có đưa phần ghi vào thành package riêng không.
- Nếu Owner muốn chặt hơn: hạ `service-memory` xuống 2 000. Khi đó phần ghi vào chắc chắn phải có package riêng (thêm một ADR) ngay đầu Phase 3.

### 4. Mức rủi ro và các cổng kiểm
- **Mức 2**, như `service-memory`. Gói này quyết định chữ nào vào prompt của agent, che secret (INV-12), đóng khung dữ liệu (INV-20) và ghi DB, nên không
  đủ điều kiện mức 1 của `service-views` (ADR-013 §2). `scripts/risk-level/rules.ts` tự xếp mức 2 theo đường dẫn, không phải sửa.
- **INV-15** (ai được đọc bảng `decisions`): danh sách cho phép trong `scripts/decision-static.ts` ghi theo từng file và không có file memory nào. Phép quét
  chạy trên mọi `packages/**/src`, nên gói mới tự bị cấm đọc bảng này. Phase 3 thêm nơi hỏi Jev thì sửa danh sách đó trong chính PR ấy.
- **INV-20**: ngoại lệ của policy bám theo đường dẫn kho `.aidev/memory/**` trong repo của người dùng, không theo đường dẫn code, nên không đổi. Nửa đọc: nguồn
  `team` ở commit base thuộc `service-memory`, khung dữ liệu thuộc `Packer` ở gói mới; các test tên `INV-20` ở `engine-host` và `apps/cli` giữ nguyên.
- Phải sửa tay ở PR tạo gói: `PACKAGE_LOC_BUDGETS` và `scripts/test/gates.test.ts`; `SERVICE_DEPS` cùng một luật mới "gói truy xuất chỉ import `contracts`"
  trong `.dependency-cruiser.cjs`; `CODEOWNERS`; `scripts/test/risk-level.test.ts`; `pnpm-lock.yaml`. Coverage đã áp cho `packages/services/*`.

### 5. Các bước chuyển
Mỗi bước một PR mức 2, không đổi hành vi, không sửa logic kèm theo, CI xanh sau từng bước. Dùng `git mv` để giữ lịch sử; test đi cùng file của nó.

1. **Tạo gói và chuyển hàm dùng chung**: `glob`, `text`, `search-text`, `context`, bốn khai báo ở §1 (trừ `MemorySnapshotConfig`), bộ đếm token và `langOf`
   tách từ `packer` ra file `tokens.ts`; các cổng ở §4. `service-memory` import từ gói mới.
2. **Chuyển index và chiến lược**: `index-store`, `index-view`, `indexes`, `score`, `navigate`, `shadow`, `verify`. `engine-host` đổi import.
3. **Chuyển phần chọn và đóng khối**: `packer`, `select` (kèm `MemorySnapshotConfig`), `try-retrieve`. Bỏ export cũ ở `service-memory`; đo lại `pnpm size` và ghi số
   vào mô tả PR.

Chưa có dữ liệu nào phải chuyển: tên bảng, khoá cache và `FORMAT` của index giữ nguyên.

### 6. Thời điểm
Làm **trên `int/p2-2a`, trước PR gom vào `main`**, do một làn làm liền ba bước, khi không có PR nào khác đang sửa `packages/services/memory`.
- `main` chưa có `service-memory`, nên code vào `main` một lần ở đúng chỗ cuối cùng, không phải mở thêm ba PR mức 2 vào `main`.
- Lỗi memory thấy khi chạy thật ở cuối Phase 2 sẽ không vướng 70 dòng còn lại.
- T-15-15 chỉ dùng API công khai nên xong trước hay sau đều được; chỉ tránh chạy cùng lúc với bước 2, 3.

Nếu lúc đó PR gom đã sẵn sàng thì không giữ nó lại: làm ba bước ngay sau khi gom, và chậm nhất là trước task code đầu tiên của F15 Phase 3.

## Ngoài phạm vi: bộ đếm token thấp hơn thật
T-15-19 đo với Claude thật: bộ đếm của `Packer` thấp hơn token thật khoảng 1,6–1,7 lần với tiếng Việt; tiếng Anh và tiếng Nhật chưa đo
(`docs/plans/phase2/t-15-19-do-chi-phi-implement.md` trên `int/p2-2a`). Khối tiếng Việt đầy trần `standard` (10 000 ước lượng) vì vậy có thể tốn 16 000–17 000 token.
- Sửa hệ số làm đổi mục nào được chèn, tức là đổi hành vi, nên **không** làm trong ba bước chuyển. Việc này thuộc ADR chốt trần memory 2 / 5 / 10 % (Q1-F15-5):
  hệ số và trần phải chọn cùng nhau, sau khi đo thêm tiếng Anh và tiếng Nhật.
- ADR này chỉ giúp một điểm: sau bước 1, bộ đếm nằm ở một file (`tokens.ts`) dùng chung cho khối chèn, số lần đọc và eval, nên sau này sửa một chỗ.
- Cho tới lúc đó, số token trong báo cáo eval (T-15-15) là ước lượng thấp: so hai chiến lược trên cùng kho thì được, không dùng để chọn trần.

## Hệ quả
- `service-memory` từ ~98 % xuống ~43 % trần; gói truy xuất ~69 %. Tổng trần cho memory tăng từ 3 000 lên 5 400.
- Phần truy xuất sửa và test được mà không kéo theo nguồn, lint hay màn hình; thêm chiến lược mới chỉ chạm một gói.
- Cái mất đi: thêm package dịch vụ thứ 12, ba PR mức 2 không thêm tính năng, và các nhánh đang mở chạm `packages/services/memory` phải đồng bộ lại sau mỗi bước.
- Hàm che secret `text.ts` nằm ở gói truy xuất trong khi các nguồn cũng dùng: sửa hàm này phải chạy test của cả hai gói.
- 01 §3, §3.1, §3.2 ghi gói mới (cùng PR với ADR này). Khi ADR accepted, thêm ba task cho §5 vào `tasks.md` của F15 trên `int/p2-2a`.

## Owner đã chốt (2026-12-24)
- **Trần dòng:** gói truy xuất 2 400, giữ `service-memory` 3 000.
- **Mức rủi ro:** gói mới ở mức 2.
- **Thời điểm:** trước PR gom vào `main`.

Ba bước của §5 đã xong trên `int/p2-2a` ngày 2026-12-25 (#598, #600, #606): `service-memory` 1 280 / 3 000 dòng, gói truy xuất 1 653 / 2 400.
