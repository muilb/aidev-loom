# Spike S5 — SQLite trong Electron: `better-sqlite3` hay `node:sqlite`

Ngày: 2026-12-09 · Máy: Windows 10 Pro 22H2 x64 · Code: `spikes/s5-sqlite/` (`@aidev/spike-s5`) · Quyết định: [ADR-005](../adr/ADR-005-sqlite-driver.md)

## Câu hỏi
Theo 01 §8 và §9, engine chạy trong `utilityProcess` cần SQLite WAL, đồng thời phải chạy headless trong Node thuần (`aidev-cli`, Vitest). Spike chọn driver giữa
`better-sqlite3`, vốn được ghi là "cần rebuild cho Electron", và `node:sqlite`.

## Đã làm
- Ghim **Electron 45.6.1**. Bản này chứa **Node 24.23.0**, ABI `modules` 150, N-API 10, Chromium 156, SQLite của `node:sqlite` là 3.54.1.
  - Bản 45.6.2 ra ngày 2026-12-08 nên bị `minimumReleaseAge` của pnpm chặn. Spike không thêm ngoại lệ vào `pnpm-workspace.yaml`.
- Dùng `better-sqlite3` **13.2.0**, ghim chính xác.
- Viết một kịch bản đo chung (`src/bench.ts`, `src/fts.ts`) và chạy nó trong hai môi trường:
  - Node thuần 22.20.0: `pnpm --filter @aidev/spike-s5 run measure:node`;
  - utilityProcess của Electron: `measure:electron`. `main` fork `src/electron/engine.ts`, nhận báo cáo qua `parentPort`.

  Cả hai lệnh không nằm trong `pnpm test`.
- Các bước trong kịch bản:
  - mở DB với `journal_mode=WAL`, `foreign_keys=ON`, `busy_timeout`;
  - tạo một phần schema `sessions` + `events` (02 §10.1), có trigger chặn UPDATE/DELETE trên `events`;
  - kiểm tra FK có được ép hay không;
  - 2 000 transaction `UPDATE sessions` + `INSERT events` (INV-03), đo với `synchronous=NORMAL` và `FULL`;
  - ném lỗi giữa transaction và kiểm tra cả hai dòng cùng rollback (AC-13-07);
  - insert khối 10k / 100k dòng, quét toàn bảng, đọc trang theo cursor với `LIMIT 500` (INV-11);
  - FTS5 `memory_fts`: nạp 10k mục Việt/Nhật/Anh với `tokenize="trigram remove_diacritics 1"`, chạy truy vấn MATCH + `bm25`.
- Đường dẫn DB: `%TEMP%\aidev s5 thử nghiệm 日本語\…`. `%TEMP%` của máy đo chứa sẵn tên 8.3 (`LB_MUI~1.BRY`), nên phép thử phủ cả khoảng trắng, Unicode và tên 8.3 (NFR-08).
- Mỗi cấu hình chạy 3 lượt, đảo thứ tự driver giữa các lượt, rồi lấy trung vị.

## Số đo (trung vị 3 lượt, 100k dòng; ms trừ khi ghi khác)

| Chỉ số | Node 22.20 · better-sqlite3 | Node 22.20 · node:sqlite | Electron utility · better-sqlite3 | Electron utility · node:sqlite |
|---|---:|---:|---:|---:|
| Phiên bản SQLite | 3.54.1 | **3.50.4** | 3.54.1 | 3.54.1 |
| Nạp driver (import) | 22 | 0,6 | 15 | 0,4 |
| Mở DB mới + schema | 22,5 | 13,7 | 50,6 | 59,9 |
| Mở lại DB có sẵn | 2,4 | 1,8 | 1,4 | 1,7 |
| 1 transaction state+event, `synchronous=NORMAL` | 0,16 | 0,19 | 0,53 | 0,23 |
| 1 transaction state+event, `synchronous=FULL` | 1,5 | 1,5 | 6,3 | 3,0 |
| Insert 100k dòng trong 1 transaction | 1 567 | 856 | 2 325 | 1 148 |
| Quét toàn bảng 100k dòng | 140 | 330 | 128 | 149 |
| Đọc 100k dòng theo trang 500 (205 trang) | 123 | 132 | 94 | 119 |
| FTS: nạp 10k mục / truy vấn trung bình | 378 / 8,1 | 322 / 6,5 | 677 / 5,6 | 416 / 5,9 |

- **Với 10k dòng:**
  - transaction: 0,2 ms (NORMAL) và 2,6–2,9 ms (FULL);
  - insert khối: 97–129 ms;
  - đọc theo trang: 8–17 ms.
- **Độ nhiễu:** số đo trên Windows dao động mạnh giữa các lượt, có thể do Defender quét `%TEMP%`. Ví dụ insert 100k của better-sqlite3 trong Electron từng đo được 835 ms ở một lượt lẻ.
- **Kết luận về hiệu năng:** hai driver cùng bậc và đều dư xa nhu cầu (NFR-01: 10 000 event < 500 ms). Hiệu năng **không** quyết định lựa chọn.
- **Khởi động utilityProcess:** tới sự kiện `spawn` mất 50–90 ms.

### Tính năng: cả hai driver đều đạt ở cả hai runtime

- WAL, FK được ép, trigger append-only chạy đúng.
- Rollback giữ nguyên cả state lẫn event.
- Đường dẫn có khoảng trắng, Unicode và tên 8.3 mở được.
- `PRAGMA compile_options` có `ENABLE_FTS5`. Tokenizer `trigram` và tuỳ chọn `remove_diacritics` dùng được (SQLite ≥ 3.45).

### FTS5 trigram với tiếng Việt / tiếng Nhật (ảnh hưởng F15 R9)

| Truy vấn MATCH | Số mục khớp | Ghi chú |
|---|---:|---|
| `"kiểm tra đăng nhập"` | 3 333 | đúng |
| `"KIỂM TRA ĐĂNG NHẬP"` | 3 333 | không phân biệt hoa thường, cả chữ có dấu |
| `"kiem tra"` (gõ không dấu) | 3 333 | nhờ `remove_diacritics 1` |
| `"dang nhap"` (gõ không dấu) | **0** | `đ` là chữ riêng, không phải dấu: `remove_diacritics` không gộp `đ`→`d` |
| `"認証処理"` (4 ký tự) | 3 334 | đúng |
| `"認証"` (2 ký tự) | **0** | trigram cần ≥ 3 ký tự. `LIKE '%認証%'` khớp 3 334 nhưng quét toàn bảng |

### Rebuild native và đóng gói
- **`better-sqlite3` 13.x đã chuyển sang N-API (`node-addon-api`):**
  - prebuild của 8 nền tảng nằm sẵn trong gói npm (`prebuilds/win32-x64.node`, 2,02 MB);
  - gói không có script cài, `gypfile: false`;
  - cùng một file `.node` nạp được ở Node 22 (ABI 127) lẫn Electron 45 (ABI 150) mà không rebuild;
  - **không cần `@electron/rebuild`**. Ghi chú "cần rebuild cho Electron" ở 01 §8 đã lỗi thời.
- **Đóng gói** (S1 xác nhận trên bản đóng gói):
  - chỉ cần `lib/` (29 KB), `package.json` và `prebuilds/win32-x64.node`;
  - phải loại `deps/` (9,9 MB mã nguồn SQLite) và 7 prebuild của nền tảng khác (14,4 MB) qua `files` của electron-builder;
  - để `.node` trong `asarUnpack`;
  - đặt `npmRebuild: false` để electron-builder không cố build lại;
  - nếu bundle engine bằng esbuild: để `better-sqlite3` ở dạng external, hoặc truyền `nativeBinding` trỏ tới file `.node` đã unpack.
- **`node:sqlite`:** không thêm byte nào và không có gì phải unpack.
- Để so sánh, `electron.exe` 45.6.1 nặng 250 MB và thư mục `dist` 358 MB.

### Cảnh báo experimental của `node:sqlite`
- **Node 22.20:** in `ExperimentalWarning: SQLite is an experimental feature…` ở mỗi lần nạp (stability 1.1).
- **Electron 45.6.1 (Node 24.23):** không có cảnh báo. Theo tài liệu Node, module là *Release candidate* (1.2) từ v24.15.0.
- **Hệ quả:** Vitest và `aidev-cli` chạy trên Node 22 vẫn thấy cảnh báo và dùng SQLite 3.50.4, khác bản 3.54.1 trong app.

## Kết luận
Chọn **`better-sqlite3` 13.x**, ghim chính xác, gọi qua một interface DB hẹp trong kernel. Chi tiết ở ADR-005. Lý do chính:
1. Cùng một binary và cùng SQLite 3.54.1 ở mọi nơi engine chạy (Electron, `aidev-cli`, Vitest/CI Node 22). Với `node:sqlite`, test chạy trên một SQLite khác bản production và còn dính cảnh báo experimental.
2. Vấn đề cũ là rebuild theo ABI Electron. N-API prebuild đã xoá vấn đề này: nâng Electron không cần build lại.
3. API chín hơn: `transaction()` có savepoint lồng và `.immediate()`, `pragma`, `iterate`, `safeIntegers`. `node:sqlite` phải tự viết transaction.

## Việc còn mở
- S1: kiểm tra `better-sqlite3` trong bản **đóng gói** NSIS (asar-unpacked, lọc prebuild, `npmRebuild: false`, bundle external).
- Chọn `synchronous`: ADR-005 đề xuất `FULL` cho đúng NFR-06; cần Owner xác nhận chi phí 1,5–6 ms mỗi transaction.
- Xem lại ADR khi toolchain tối thiểu ≥ Node 24.15 và `node:sqlite` lên Stable (2). Khi đó đổi driver chỉ chạm adapter.
- Chưa đo kịch bản nhiều kết nối (UI đọc trong lúc engine ghi): chỉ engine mở DB (01 §2), nên ưu tiên thấp.

## Đề xuất đổi spec

| Spec | Mục | Đề xuất | Bằng chứng |
|---|---|---|---|
| 01-architecture | §8, dòng DB | Thay "`better-sqlite3` (cần rebuild cho Electron) hoặc `node:sqlite` *(spike S5)*" bằng "`better-sqlite3` 13.x: prebuild N-API, không rebuild; ADR-005". | Mục "Rebuild native và đóng gói": cùng `prebuilds/win32-x64.node` chạy ở Node 22 (ABI 127) và utilityProcess Electron 45.6.1 (ABI 150). |
| 02-framework-spec | §10.1, dòng `memory_fts` | Đổi `tokenize='trigram'` thành `tokenize="trigram remove_diacritics 1"`. Ghi thêm: chuẩn hoá `đ/Đ → d/D` ở cả cột index lẫn truy vấn. | Bảng FTS ở trên: `"kiem tra"` khớp, còn `"dang nhap"` không khớp `"đăng nhập"`. |
| F15-project-memory | R7 | Ghi rõ giới hạn của trigram: từ khoá < 3 ký tự (phổ biến trong tiếng Nhật: 認証, 設定) không khớp qua MATCH. Đề xuất bổ sung một trong hai cách: (a) fallback `LIKE` có `LIMIT`, chỉ cho token < 3 ký tự; (b) ghép token 2 ký tự với ngữ cảnh. Ghi thêm việc chuẩn hoá `đ`, như dòng trên. | Bảng FTS ở trên: `"認証"` → 0 mục; `LIKE '%認証%'` → 3 334 mục nhưng quét toàn bảng. |
