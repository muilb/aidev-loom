# Spike S7 — Khoá HMAC audit trong `safeStorage`; xoay khoá

Ngày: 2026-12-09 · Máy: Windows 10 Pro 22H2 x64 · Electron 45.6.1 (Node 24.23.0) · Code: `spikes/s7-safestorage/` (`@aidev/spike-s7`) · Quyết định: [ADR-007](../adr/ADR-007-audit-hmac-key.md)

## Câu hỏi
Spike S7 cần trả lời bốn câu:
- Bảng `events` dùng chuỗi hash + HMAC (01 §6.2 L5; 02 §10.2; F13 R3, R4). Khoá HMAC được giữ thế nào bằng `safeStorage` (DPAPI) trên Windows?
- Engine chạy trong utilityProcess. Khoá đi từ main sang engine bằng cách nào?
- Xoay khoá thế nào, và xác minh chuỗi qua nhiều khoá ra sao?
- Hệ thống xử lý thế nào khi `safeStorage` không khả dụng, hoặc khi dữ liệu DPAPI không giải mã được?

## Đã làm
- **Prototype hàm thuần** (`src/chain.ts`, `src/verify.ts`), không I/O:
  - `hash = sha256(hash_prev ‖ canonical({id, ts, session_id, type, actor, payload_json, key_id}))`, `mac = HMAC-SHA256(khoá[key_id], hash)`.
  - `key_id` nằm trong phần băm, nên không tráo khoá được.
  - **Xoay khoá:**
    - Event `key_rotated` có `key_id` = khoá cũ và `mac` ký bằng khoá **cũ**.
    - Payload `{fromKeyId, toKeyId, proof}`, với `proof = HMAC(khoá mới, "aidev.key_rotated.v1|from|to|hash_prev")`. Khoá cũ xác nhận khoá mới; khoá mới chứng minh mình có mặt và gắn với đúng vị trí trong chuỗi.
    - Từ event kế tiếp, chuỗi phải dùng khoá mới.
  - **Mất khoá:**
    - Event `key_reset` `{lostKeyId, toKeyId, reason}` ký bằng khoá **mới**.
    - Verify chỉ chấp nhận `key_reset` khi khoá đang hiệu lực thật sự không còn vật liệu (`key: null`).
  - **Verify theo luồng** (`createVerifier().push(lô)`, lô 500 dòng theo INV-11) qua nhiều khoá và có neo.
  - **Kết quả verify:**
    - `ok` (kèm `macUnverified`);
    - `broken`, với lý do `chain_broken | hash_mismatch | mac_mismatch | unknown_key | key_mismatch | rotation_invalid | anchor_mismatch`;
    - `truncated`.
- **Keyring** (`src/keystore.ts`):
  - Tệp `<AIDEV_HOME>/audit-keys.json`, mỗi khoá là `{id, createdAt, retiredAt?, blob}`. `blob` là base64 của `safeStorage.encryptStringAsync(hex(khoá 32 byte ngẫu nhiên))`.
  - Ghi nguyên tử (tmp + rename).
  - Không bao giờ ghi đè một tệp không đọc được.
  - Khi `shouldReEncrypt` → mã hoá lại blob.
- **Electron thật** (`src/electron/main.ts`, `engine.ts`):
  - Main gọi `isAsyncEncryptionAvailable`, mở hoặc tạo keyring, rồi fork utilityProcess.
  - Main tạo `MessageChannelMain`, chuyển `port2` cho engine và gửi keyring dạng hex qua cổng đó.
  - Engine ghi 2 000 event cho mỗi khoá, xoay qua các khoá, rồi verify theo lô có neo.
  - Bảy kịch bản: tạo mới, mở lại, xoay hai lần, blob hỏng, `userData` khác, quay lại `userData` cũ. Lệnh chạy: `pnpm --filter @aidev/spike-s7 run measure` / `measure:rotate`.
- **Vitest** (`spikes/s7-safestorage/test/`, chạy trong `pnpm test`): 20 test. Phủ AC-13-01, AC-13-02, xoá dòng giữa chuỗi, xoay k1→k2→k3, proof giả, khoá cũ ký sau khi đã xoay, khoá lạ, mất khoá + `key_reset`, verify theo lô 10 000 event, keyring (không chứa khoá rõ, đổi user, không khả dụng, `shouldReEncrypt`, blob hỏng).

## Số đo (Electron 45.6.1, main + utilityProcess)

| Chỉ số | Giá trị |
|---|---|
| `isAsyncEncryptionAvailable()` sau `ready` | `true`, 0,46 ms |
| `encryptStringAsync` / `decryptStringAsync` (trung bình 200 lần, khoá 64 ký tự hex) | 0,006 ms / 0,005 ms |
| Blob | 95 byte, tiền tố `v10` (OSCrypt AES-256-GCM: 3 + 12 nonce + 64 + 16 tag) |
| Mở keyring 1–3 khoá / tạo mới | 0,6–1,1 ms / 2 ms |
| Xoay khoá (`addKey` + mở lại) | 11–19 ms |
| Engine: ghi 1 event (hash + HMAC, chưa có SQLite) | 13–19 µs |
| Engine: verify 1 event (hash + HMAC, theo lô 500) | 10–15 µs (≈ 1–1,5 s CPU cho 100k event) |
| Từ fork utilityProcess tới khi nhận kết quả (2 000–6 000 event) | 350–480 ms |
| `safeStorage` có trong utilityProcess không | **không** (chỉ có ở main), khớp 01 §2 |

| Kịch bản | Kết quả |
|---|---|
| Tạo → mở lại → xoay 2 lần | `ok`; chuỗi 6 002 event qua 3 khoá verify `ok` |
| Sửa 1 byte trong blob của khoá active | `active_key_lost`; tệp không bị ghi đè |
| Cùng `<AIDEV_HOME>`, cùng user Windows, **`userData` khác** (không có `Local State` cũ) | `active_key_lost`, mất **3/3** khoá |
| Quay lại `userData` cũ | `ok`, cả 3 khoá đọc được |
| Blob tạo bằng API đồng bộ, đọc bằng API async | đọc được, `shouldReEncrypt: false` |

## Phát hiện chính
1. **API đồng bộ đã deprecated trong Electron 45.** `isEncryptionAvailable`, `encryptString` và `decryptString` in cảnh báo deprecated. Phải dùng `isAsyncEncryptionAvailable`, `encryptStringAsync` và `decryptStringAsync` (trả về `{result, shouldReEncrypt}`).
2. **Trên Windows, `safeStorage` không chỉ là DPAPI.**
   - Blob có tiền tố `v10`: OSCrypt AES-GCM, với khoá chủ nằm trong `<userData>/Local State`, và chính khoá chủ đó mới được bảo vệ bằng DPAPI.
   - Vì vậy keyring phụ thuộc **hai** nơi: `<AIDEV_HOME>/audit-keys.json` và `<userData>/Local State`.
   - Hệ quả: đổi `AIDEV_HOME` tách khỏi `userData`, xoá hoặc reset `userData`, chép `AIDEV_HOME` sang máy khác hay sang user khác đều làm **mất mọi khoá**.
3. **Engine phải giữ khoá trong bộ nhớ.**
   - MAC phải tính trong cùng transaction SQLite đồng bộ với `INSERT events` (INV-03, ADR-005). Gọi IPC async sang main giữa transaction là không làm được.
   - Do đó "main giữ khoá" (01 §2) nghĩa là main giải mã khoá rồi chuyển cho engine qua MessagePort lúc khởi động. Engine giữ khoá trong bộ nhớ, không ghi khoá ra đĩa hay log.
4. **Khoá cũ bị lộ không nối tiếp được chuỗi sau khi đã xoay.** Event mới ký bằng khoá cũ bị verify báo `key_mismatch`.
5. **Đoạn chuỗi ký bằng khoá đã mất vẫn được bảo vệ gián tiếp.** Sửa đoạn đó rồi tính lại hash thì `hash_prev` của event `key_reset` thay đổi, và MAC của `key_reset` (ký bằng khoá mới) báo `mac_mismatch`. Chỉ phần đuôi chưa có event nào ký sau đó là không được bảo vệ, và neo bù cho phần này.
6. **Rủi ro còn lại ở mức A được xác nhận** (01 §6.3):
   - Mọi process chạy dưới cùng user Windows, kể cả agent qua Bash/PowerShell, đều đọc được `Local State` + `audit-keys.json` và gọi được DPAPI. Từ đó chúng lấy được khoá HMAC và giả mạo được chuỗi.
   - L5 chỉ **phát hiện** sửa đổi do process không có khoá. Nó không chống được kẻ tấn công cùng user.
   - Danh sách nhạy cảm `<AIDEV_HOME>/**` (02 §7.3) chỉ chặn tool file của Claude.

## Kết luận
- Áp dụng thiết kế ở ADR-007:
  - keyring tệp, mã hoá bằng `safeStorage` async ở main;
  - chuyển keyring cho engine qua MessagePort lúc khởi động;
  - thêm cột `key_id`;
  - dùng event `key_rotated` (ký kép theo nghĩa: mac bằng khoá cũ + proof bằng khoá mới) và `key_reset`;
  - verify theo lô qua nhiều khoá.
- Đặt `userData` = `<AIDEV_HOME>/electron` để `Local State` đi cùng dữ liệu.
- Không bao giờ rơi về lưu khoá rõ.

## Việc còn mở / đang chờ
- **Chưa thử user Windows khác / máy khác thật.** Máy đo không có tài khoản thứ hai. Kịch bản `userData` khác cho cùng kết quả (`active_key_lost`), và theo thiết kế DPAPI, user khác cũng phải ra như vậy. Cần kiểm tra lại khi có máy CI hoặc user thứ hai.
- **`aidev-cli` headless không có `safeStorage`** (Node thuần, hoặc `ELECTRON_RUN_AS_NODE`). Chờ Owner chọn:
  - (a) CLI dùng `AIDEV_HOME` riêng với khoá lấy từ biến môi trường (chỉ cho test/CI);
  - (b) CLI dùng một addon DPAPI riêng.
  
  ADR-007 đề xuất (a). `aidev-cli verify` không cần DB nên không bị ảnh hưởng.
- Màn F13 cần hiển thị trạng thái `active_key_lost` / `degraded` và hộp thoại "Tạo khoá mới" (ghi `key_reset`). Việc này thuộc Phase 2, không làm ở Phase 0.
- Neo (`logs/audit-anchors.log`) chưa được ký. Đề xuất ký neo bằng HMAC của khoá active; quyết định khi làm F13.
- Chưa đo verify trên SQLite thật với 100k event. Ước lượng: ≈ 1–1,5 s CPU cộng thời gian đọc trang (~100 ms, theo S5).

## Đề xuất đổi spec

| Spec | Mục | Đề xuất | Bằng chứng |
|---|---|---|---|
| 02-framework-spec | §10.1 bảng `events` | Thêm cột `key_id TEXT NOT NULL`: `events(id PK, ts, session_id FK?, type, actor, payload_json, key_id, hash_prev, hash, mac)`. | Không có `key_id` thì không biết verify dòng nào bằng khoá nào sau khi xoay. Test `xoay khoá k1 → k2 → k3` và `key_id lạ → unknown_key`. |
| 02-framework-spec | §10.2 | Sửa công thức: `hash = sha256(hash_prev ‖ canonical(row gồm key_id))`, `mac = HMAC-SHA256(key[key_id], hash)`. Nói rõ: main giải mã khoá bằng `safeStorage` (API async) và chuyển cho engine qua MessagePort lúc khởi động; engine giữ khoá trong bộ nhớ để tính MAC trong transaction. Xoay khoá qua event `key_rotated` (mac bằng khoá cũ + `proof` bằng khoá mới). | Phát hiện 3; `safeStorageInUtility: false`; số đo MessagePort. |
| 01-architecture | §2, bảng process, dòng Main | Đổi "giữ khóa HMAC (safeStorage)" thành "giải mã khoá HMAC từ safeStorage, chuyển cho engine lúc khởi động". | Phát hiện 3. |
| 01-architecture | §5.1 | Thêm `audit-keys.json` (keyring đã mã hoá) vào cây `<AIDEV_HOME>`. Khi `AIDEV_HOME` khác mặc định thì đặt `userData` = `<AIDEV_HOME>/electron`. Ghi rõ: sao lưu hay di chuyển `AIDEV_HOME` sang user/máy khác thì mất khoá HMAC; chuỗi hash vẫn kiểm được, MAC thì không. | Kịch bản `userData` khác → mất 3/3 khoá; quay lại → `ok`. |
| F13-audit-history | R1 | Thêm vào danh sách event đóng: `key_rotated` `{fromKeyId, toKeyId, proof}` và `key_reset` `{lostKeyId, toKeyId, reason}`. | Prototype `rotateKey` / `resetKey`. |
| F13-audit-history | R4 | Kết quả verify thêm trường `macUnverified` (số event ký bằng khoá đã mất) và các lý do `broken` chi tiết (`mac_mismatch`, `key_mismatch`, `rotation_invalid`, …). Thêm hành vi khi mở app gặp `active_key_lost`: engine không ghi event cho tới khi người dùng xác nhận tạo khoá mới (`key_reset`); không ghi đè tệp khoá cũ. | Test `khoá active mất…`; kịch bản `corrupt`. |
