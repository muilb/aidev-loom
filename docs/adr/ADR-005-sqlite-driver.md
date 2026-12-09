# ADR-005 — Driver SQLite của engine: `better-sqlite3` 13.x (N-API prebuild)
Trạng thái: accepted (Owner duyệt 2026-12-09)      Ngày: 2026-12-09

## Bối cảnh
- Store của engine là SQLite WAL với `foreign_keys=ON` (01 §5, 02 §10).
- Mọi thay đổi trạng thái và event miền phải nằm chung một transaction **đồng bộ** (INV-03).
- `memory_fts` cần FTS5 với tokenizer trigram (F15 R9).
- Engine chạy ở hai nơi:
  - `utilityProcess` của Electron (01 §2);
  - Node thuần, cho `aidev-cli`, Vitest và CI.
- 01 §8 để mở hai lựa chọn: `better-sqlite3` ("cần rebuild cho Electron") và `node:sqlite`.
- Spike S5 (`docs/spikes/S5-sqlite.md`) đo cả hai trên:
  - Electron **45.6.1**, chứa Node 24.23.0, ABI 150;
  - Node 22.20.0.

## Phương án

### A. `better-sqlite3` 13.x
**Ưu**
- Gói npm mang sẵn prebuild **N-API** cho win32-x64. Cùng một file `.node` nạp được ở Node 22 và Electron 45: không cần `@electron/rebuild`, nâng Electron không phải build lại.
- Cùng SQLite 3.54.1 ở Electron, `aidev-cli` và Vitest, nên test chạy đúng engine SQLite của production.
- API chín: `transaction()` có savepoint lồng và `.immediate()`, cùng `pragma`, `iterate`, `safeIntegers`.
- FTS5, trigram, `remove_diacritics` có sẵn.

**Nhược**
- Là module native: +2,02 MB (`win32-x64.node`).
- Phải unpack khỏi asar, lọc 7 prebuild thừa và `deps/` (gói đầy đủ 27 MB), đặt `npmRebuild: false`, và để external khi bundle.
- Thêm một phụ thuộc có binary (chuỗi cung ứng), phụ thuộc nhịp phát hành prebuild của một maintainer.

### B. `node:sqlite` (có sẵn trong Node / Electron)
**Ưu**
- Không phụ thuộc ngoài, không có binary để đóng gói hay unpack.
- Tự lên phiên bản cùng Electron.
- Trong Electron 45 không còn cảnh báo, vì module là Release candidate (1.2) từ Node 24.15.

**Nhược**
- Trên Node 22.20 (toolchain hiện tại, `engines >= 22.18`) module vẫn experimental (1.1), in `ExperimentalWarning` mỗi lần nạp, và dùng **SQLite 3.50.4**. Như vậy test và `aidev-cli` chạy trên SQLite khác bản 3.54.1 trong app.
- API còn có thể đổi trước khi lên Stable.
- Không có helper transaction (phải tự viết BEGIN/COMMIT/ROLLBACK và savepoint lồng).

### C. Driver async (`sqlite3`, WASM)
Loại ngay:
- transaction async không giữ được INV-03 một cách đơn giản trong engine đồng bộ;
- WASM ghi file qua VFS chậm hơn và thiếu WAL thật.

Hiệu năng không phân định được A và B: cùng bậc, nhiễu lớn hơn chênh lệch. Số đo trung vị với 100k dòng:

| Phép đo | A | B |
|---|---|---|
| 1 transaction state+event, `synchronous=NORMAL` | 0,16–0,53 ms | 0,19–0,23 ms |
| 1 transaction state+event, `synchronous=FULL` | 1,5–6,3 ms | 1,5–3,0 ms |
| Đọc 100k dòng theo trang 500 | 94–123 ms | 119–132 ms |

## Quyết định
1. Dùng **`better-sqlite3`**, ghim chính xác **13.2.0**. Không dùng `@electron/rebuild`; nạp prebuild N-API có sẵn trong gói.
2. Kernel gọi DB qua một interface hẹp: `exec`, `prepare` → `run/get/all/iterate`, `tx(fn)` dạng `BEGIN IMMEDIATE`. Chỉ adapter store import `better-sqlite3`, để sau này đổi sang `node:sqlite` chỉ chạm adapter.
3. Mở DB với các PRAGMA sau:
   - `journal_mode=WAL`, `foreign_keys=ON`, `busy_timeout=5000`;
   - **`synchronous=FULL`** (Owner chốt 2026-12-09): giữ NFR-06 (tắt máy hay mất điện không mất session đã kết thúc). Chi phí đo được là 1,5–6 ms mỗi transaction, chấp nhận được vì event miền nhỏ và thưa (02 §10.2).
4. `memory_fts` dùng `tokenize="trigram remove_diacritics 1"`. Các giới hạn `đ` và token < 3 ký tự xem ghi chú S5 và đề xuất đổi spec F15.
5. Đóng gói (S1 xác nhận):
   - `asarUnpack: **/*.node`;
   - `files` chỉ giữ `better-sqlite3/{package.json,lib/**,prebuilds/win32-x64.node}`;
   - `npmRebuild: false`;
   - engine bundle để `better-sqlite3` ở dạng external.
6. Xem lại quyết định khi toolchain tối thiểu ≥ Node 24.15 **và** `node:sqlite` lên Stable (2). Khi đó lập ADR mới để supersede ADR này.

## Hệ quả
- **Được:**
  - một SQLite duy nhất ở mọi runtime;
  - không còn bước rebuild theo ABI Electron, vốn là rủi ro "native module" trong bảng rủi ro của README v2;
  - test Vitest của store chạy đúng driver production.
- **Mất:**
  - thêm 2 MB native và cấu hình đóng gói riêng (asar-unpacked, lọc file);
  - thêm một phụ thuộc có binary để theo dõi CVE / nhịp phát hành;
  - không tự hưởng bản SQLite mới khi nâng Electron, phải nâng `better-sqlite3`.
- **Ràng buộc mới:**
  - cấm import `better-sqlite3` ngoài adapter store (thêm quy tắc dependency-cruiser khi có package store);
  - CI phải chạy test store trên Windows x64 để bắt lỗi nạp prebuild.
