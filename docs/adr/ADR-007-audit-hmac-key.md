# ADR-007 — Khoá HMAC của audit: keyring mã hoá bằng safeStorage, chuyển cho engine, xoay khoá bằng `key_id`
Trạng thái: proposed (viết lại 2026-12-09: thêm mặc định cho 3 điểm còn mở, chờ Owner chốt)      Ngày: 2026-12-09

## Bối cảnh
- Bảng `events` có chuỗi hash + HMAC để phát hiện sửa log (01 §6.2 L5; 02 §10.2; F13 R3, R4; AC-13-01, AC-13-02). 01 §2 giao khoá HMAC cho main process qua `safeStorage`.
- Engine chạy trong utilityProcess và ghi `INSERT events` trong transaction SQLite **đồng bộ**, cùng với thay đổi trạng thái (INV-03, ADR-005).
- Spec chưa nói gì về các trường hợp sau:
  - xoay khoá;
  - khoá không giải mã được;
  - `safeStorage` không khả dụng;
  - `aidev-cli` headless.
- Spike S7 (`docs/spikes/S7-hmac-safestorage.md`) đo trên Electron 45.6.1 và cho thấy:
  - API đồng bộ của `safeStorage` đã deprecated;
  - blob `v10` phụ thuộc `<userData>/Local State`, nên đổi `userData` làm mất mọi khoá;
  - `safeStorage` không có trong utilityProcess.

## Phương án

### Nơi tính MAC
**A1. Engine giữ khoá trong bộ nhớ.** Main giải mã khoá và chuyển cho engine qua MessagePort lúc khởi động.
- Ưu: MAC được tính trong cùng transaction đồng bộ (INV-03), mỗi event tốn 13–19 µs, không cần round-trip.
- Nhược: khoá nằm trong bộ nhớ của engine, tức là thêm một process giữ khoá.

**A2. Main tính MAC.** Engine gửi `hash` qua IPC, main trả `mac`.
- Ưu: khoá chỉ nằm ở main.
- Nhược: transaction đồng bộ không chờ được IPC async. Phải ghi `mac` sau commit, nên có khoảng thời gian event chưa được ký, và crash giữa chừng để lại event không có MAC. Phá vỡ INV-03 cho cột `mac`.

### Lưu khoá
**B1. Tệp keyring `<AIDEV_HOME>/audit-keys.json`.** Mỗi khoá 32 byte ngẫu nhiên được mã hoá bằng `safeStorage.encryptStringAsync`.
- Ưu: giữ được nhiều khoá (để xoay khoá và verify chuỗi cũ), sao lưu cùng dữ liệu, không cần native.
- Nhược: phụ thuộc `Local State` của `userData` (OSCrypt). Mức A: cùng user thì giải mã được.

**B2. Windows Credential Manager** qua addon native (keytar hoặc tương đương).
- Ưu: không phụ thuộc `Local State`.
- Nhược: thêm module native (keytar đã ngừng phát triển), vẫn là DPAPI cùng user nên không tăng bảo mật ở mức A, và khó cho `aidev-cli`.

**B3. Khoá trong DB** (bảng `settings`), mã hoá bằng safeStorage.
- Ưu: một nơi lưu.
- Nhược: kẻ sửa DB cũng xoá hoặc thay được khoá. Lẫn dữ liệu được bảo vệ với khoá bảo vệ nó.

### Xoay khoá
**C1. `key_id` trong mỗi event, cộng event `key_rotated`.** Event `key_rotated` có `mac` ký bằng khoá cũ và `proof` = HMAC(khoá mới, domain ‖ from ‖ to ‖ hash_prev).
- Ưu: verify một lượt theo luồng qua mọi khoá. Khoá cũ bị lộ không nối tiếp được chuỗi (`key_mismatch`). Không phải tính lại MAC của dữ liệu cũ.
- Nhược: thêm một cột (đổi 02 §10.1) và giữ mọi khoá cũ vĩnh viễn.

**C2. Ký lại toàn bộ chuỗi bằng khoá mới.**
- Ưu: chỉ cần một khoá.
- Nhược: chạy O(n) lần ghi mỗi lần xoay, mâu thuẫn trigger chặn UPDATE trên `events`, và nếu bị gián đoạn giữa chừng thì chuỗi hỏng.

## Quyết định
1. **A1 + B1 + C1.**
2. **Khởi động.** `<AIDEV_HOME>` ở đây dùng mặc định `userData`. Nếu `AIDEV_HOME` được đặt khác thì `app.setPath('userData', <AIDEV_HOME>/electron)` **trước** `ready`, để `Local State` đi cùng dữ liệu. Các bước:
   - Main gọi `isAsyncEncryptionAvailable()`, rồi `loadOrCreate(<AIDEV_HOME>)`.
   - Main fork engine, tạo `MessageChannelMain` và gửi keyring `{activeKeyId, keys:[{id, keyHex|null}]}` qua port.
   - Engine giữ keyring trong bộ nhớ. Không ghi khoá ra đĩa, log hay event.
3. **Định dạng event.**
   - `events` thêm cột `key_id`.
   - `hash = sha256(hash_prev ‖ canonical({id, ts, session_id, type, actor, payload_json, key_id}))`.
   - `mac = HMAC-SHA256(key[key_id], hash)`, ghi dạng hex.
   - Chuỗi bắt đầu từ `hash_prev = 0…0`.
4. **Xoay khoá chỉ khi người dùng bấm** (lệnh "Xoay khoá audit" trong cài đặt), không xoay định kỳ ở v1 — *mặc định đề xuất, chờ Owner chốt*. Lý do: ở mức A khoá nằm cùng user với agent (xem Hệ quả), nên xoay định kỳ không giảm rủi ro đáng kể mà thêm một luồng chạy ngầm phải test. Định dạng C1 vẫn cho phép thêm lịch xoay sau mà không đổi dữ liệu. Các bước:
   - main `addKey`: ghi tệp nguyên tử, khoá cũ được đánh `retiredAt`;
   - main gửi khoá mới cho engine;
   - engine ghi `key_rotated {fromKeyId, toKeyId, proof}` trong một transaction;
   - từ event sau, chuỗi dùng khoá mới.
   
   Crash giữa bước 1 và bước 2 chỉ để lại một khoá thừa. Verify theo chuỗi, không theo `activeKeyId`.
5. **Verify** theo lô 500 dòng (INV-11) qua mọi khoá trong keyring và theo neo.
   - Kết quả là `ok` (kèm `macUnverified`), `broken` (kèm lý do) hoặc `truncated`.
   - `key_rotated` hợp lệ khi `proof` đúng với khoá mới.
   - `key_reset` chỉ hợp lệ khi khoá đang hiệu lực không còn vật liệu.
6. **Lỗi khoá:**
   - **`unavailable`** (`isAsyncEncryptionAvailable()` false): không bao giờ lưu khoá rõ. Engine không ghi event, nghĩa là không chạy session. UI báo lỗi.
   - **`active_key_lost`** (blob hỏng, mất `Local State`, đổi user hoặc máy):
     - không ghi đè tệp;
     - engine không ghi event cho tới khi người dùng xác nhận "Tạo khoá mới";
     - sau xác nhận: `addKey` + event `key_reset {lostKeyId, toKeyId, reason}` ký bằng khoá mới;
     - đoạn cũ chỉ còn kiểm được hash (`macUnverified`). Đoạn đó vẫn được MAC của `key_reset` bảo vệ gián tiếp.
   - **`degraded`** (khoá cũ hỏng, khoá active còn): chạy bình thường. Verify báo số event không kiểm được MAC.
7. **Chỉ dùng API async của `safeStorage`.** Khi `decryptStringAsync` trả `shouldReEncrypt: true` thì mã hoá lại blob.
8. **`aidev-cli` headless** (không có `safeStorage`): dùng `AIDEV_HOME` riêng với khoá lấy từ biến môi trường `AIDEV_AUDIT_KEY_HEX`, **chỉ cho test và CI** — *mặc định đề xuất, chờ Owner chốt*.
   - CLI từ chối chạy nếu `AIDEV_HOME` trỏ vào thư mục dữ liệu của app desktop (có `audit-keys.json`). CLI không mở keyring của app desktop.
   - Thiếu biến thì CLI không ghi event (giống `unavailable`). Giá trị biến không bao giờ vào log hay transcript; biến không có trong allowlist env của process con (02 §5).
   - `aidev-cli verify` (01 §6.5) không dùng DB nên không bị ảnh hưởng.
9. **Neo `logs/audit-anchors.log` chưa ký ở v1** — *mặc định đề xuất, chờ Owner chốt*.
   - Neo vẫn được ghi như 02 §10.2 và dùng để phát hiện cắt đuôi (AC-13-02) khi kẻ cắt đuôi không sửa cả neo.
   - Ở mức A, process cùng user lấy được khoá HMAC (xem Hệ quả), nên ký neo bằng khoá đó không chặn được kẻ đã có khoá; nó chỉ chặn kẻ sửa tệp neo mà không lấy khoá.
   - Nếu cần thì thêm khi làm F13: dòng neo thêm `mac = HMAC(key[activeKeyId], dòng)`, verify chấp nhận dòng cũ không có `mac` (tương thích ngược).
10. **Migration đầu tiên của bảng `events` có sẵn cột `key_id`**, kể cả khi Phase 1 chưa ghi MAC, để không phải đổi schema bảng chỉ-thêm về sau.

## Hệ quả
- **Được:**
  - MAC được tính trong cùng transaction (INV-03);
  - xoay khoá không phải ghi lại dữ liệu cũ;
  - phát hiện được: sửa nội dung (`hash_mismatch`), tính lại hash khi không có khoá (`mac_mismatch`, AC-13-01), xoá giữa chuỗi, cắt đuôi (AC-13-02, nhờ neo), khoá cũ lộ bị dùng lại (`key_mismatch`), xoay giả (`rotation_invalid`);
  - chi phí: ~15 µs mỗi event khi ghi, ~12 µs mỗi event khi verify.
- **Mất:**
  - khoá nằm trong bộ nhớ của **hai** process (main lúc khởi động và engine);
  - **mức A chỉ phát hiện, không ngăn**: process cùng user (kể cả agent qua Bash) đọc được `Local State` + `audit-keys.json` và gọi DPAPI để lấy khoá, rồi giả mạo chuỗi (01 §6.3, đã xác nhận);
  - sao lưu hay di chuyển `AIDEV_HOME` sang user/máy khác làm mất khả năng kiểm MAC của dữ liệu cũ;
  - keyring chỉ tăng, không xoá được khoá cũ nếu còn muốn verify chuỗi cũ;
  - thêm cột `key_id` và hai loại event.
- **Spec cần đổi** (xem mục "Đề xuất đổi spec" của ghi chú S7):
  - 02 §10.1 và §10.2: `key_id`, công thức, cách chuyển khoá;
  - 01 §2: vai trò main;
  - 01 §5.1: `audit-keys.json`, `userData`;
  - F13 R1: `key_rotated`, `key_reset`;
  - F13 R4: `macUnverified`, hành vi khi `active_key_lost`.
- **Chờ Owner chốt** (đã có mặc định đề xuất): quyết định 4 (chỉ xoay khi người dùng bấm), 8 (`AIDEV_AUDIT_KEY_HEX` chỉ cho test/CI), 9 (v1 chưa ký neo).
- **Còn mở:** chưa thử user Windows thứ hai thật.
