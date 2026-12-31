# T-18-01 — Đo Claude và Codex nhận ảnh: hướng dẫn từng dòng cho máy Windows

> **Chưa ai được chạy** tới khi Duet báo trên #748. Các lệnh có `--chay-that` tốn lượt thật của tài khoản. Chưa có số đo nào trong trang này.

## Cần biết trước

| Phần | Claude | Codex | Khi nào |
|---|---|---|---|
| Trước khi code phần gửi | 15 lượt | 18 lượt | Khi Duet báo |
| Sau khi code xong | 10 lượt | 0 | Cùng T-18-13 |
| **Tổng** | **25 lượt** | **18 lượt** | |

- Mỗi lượt là một câu hỏi ngắn, trả lời một dòng. Script không tự chạy lại lượt lỗi. Chạy lại một phần thì tốn lại đủ số lượt của phần đó.
- Ảnh do script tự vẽ, không có dữ liệu thật.
- Dùng **thư mục đăng nhập thử**, tách khỏi thư mục hằng ngày. Script từ chối chạy thật khi chưa đặt hai biến ở bước 3.
- **Không đăng** nội dung hai thư mục đăng nhập, tên tài khoản hay mã phiên lên GitHub.

## Phần A: chuẩn bị, 0 lượt
Dùng một cửa sổ PowerShell cho cả trang, vì các biến chỉ sống trong cửa sổ đó.

1. Vào thư mục gốc của repo, ở nhánh có file này.
2. Cài gói:
   ```powershell
   pnpm install --frozen-lockfile
   ```
3. Đặt thư mục thử, nằm ngoài repo:
   ```powershell
   $env:DO_ANH_DIR = "$env:TEMP\do-anh"
   $env:CLAUDE_CONFIG_DIR = "$env:TEMP\do-anh-claude"
   $env:CODEX_HOME = "$env:TEMP\do-anh-codex"
   New-Item -ItemType Directory -Force $env:DO_ANH_DIR, $env:CLAUDE_CONFIG_DIR, $env:CODEX_HOME | Out-Null
   ```
4. Tạo ba ảnh thử:
   ```powershell
   node docs/plans/phase3/t-18-01-do-anh.mjs chuan-bi
   ```
   Phải thấy "Đã tạo ba ảnh". Mở `anh-1920x1080.png` trong thư mục đó: góc trái trên có 8 chữ số đọc được.
5. Kiểm công cụ:
   ```powershell
   node docs/plans/phase3/t-18-01-do-anh.mjs kiem-tra
   ```
   In phiên bản, và hai dòng cuối là đường dẫn chạy Claude và Codex đi kèm app.
6. Dòng nào ghi "CHƯA ĐĂNG NHẬP" thì đăng nhập bằng đúng đường dẫn vừa in:
   - Claude: `& "<đường dẫn Claude>" auth login`
   - Codex: `node "<đường dẫn codex.js>" login`
7. Chạy lại bước 5. Cả hai phải ghi "đã đặt" và "đã đăng nhập". Chưa được thì dừng và báo Duet.
8. Xem trước lệnh, chưa tốn lượt nào:
   ```powershell
   node docs/plans/phase3/t-18-01-do-anh.mjs claude-truoc
   node docs/plans/phase3/t-18-01-do-anh.mjs codex-truoc
   ```
   Dòng cuối phải là **15 lượt Claude, 0 lượt Codex** và **0 lượt Claude, 18 lượt Codex**. Khác số thì dừng.

## Phần B: trước khi code, 15 lượt Claude và 18 lượt Codex
9. Ghi lại phần trăm hạn mức còn lại của hai tài khoản.
10. Claude, 15 lượt:
    ```powershell
    node docs/plans/phase3/t-18-01-do-anh.mjs claude-truoc --chay-that
    ```
11. Codex, 18 lượt:
    ```powershell
    node docs/plans/phase3/t-18-01-do-anh.mjs codex-truoc --chay-that
    ```
12. Tìm bản sao ảnh trong file phiên, 0 lượt:
    ```powershell
    node docs/plans/phase3/t-18-01-do-anh.mjs file-phien
    ```
13. Ghi lại phần trăm hạn mức lần nữa. **Giữ nguyên ba thư mục thử**, phần C dùng tiếp phiên ở đây.

Ba lượt liền lỗi, hay báo hết hạn mức: bấm `Ctrl+C`, không chạy lại, báo Duet.

## Phần C: sau khi code xong, 10 lượt Claude
Mở cửa sổ mới thì làm lại bước 3 trước.

14. Xem trước, phải là **10 lượt Claude**:
    ```powershell
    node docs/plans/phase3/t-18-01-do-anh.mjs claude-sau
    ```
15. Chạy:
    ```powershell
    node docs/plans/phase3/t-18-01-do-anh.mjs claude-sau --chay-that
    ```

## Điền kết quả
Số nằm ở `ket-qua.json` trong thư mục thử. `codes` là mã thật của từng ảnh; `runs` có câu trả lời và số token từng lượt. File này có mã phiên nên không đăng cả file. Mỗi ô lấy số **ở giữa** của ba lượt. Token vào của Claude là tổng `input_tokens`, `cache_creation_input_tokens` và `cache_read_input_tokens`; của Codex là `input_tokens`.

| Câu hỏi | Lấy ở bước | Kết quả | Khác dự kiến thì sửa gì |
|---|---|---|---|
| Ảnh 1000×1000, 1920×1080, 3840×2160 tốn thêm bao nhiêu token ở Claude | 2 trừ 1 | chưa đo | R10 |
| Như trên, ở Codex | 6 trừ 6 không ảnh | chưa đo | R10: có số thì mới hiện ước lượng |
| Đọc đúng mã ở từng cỡ ảnh không | 2, 6 | chưa đo | Cỡ ảnh ở R6 |
| Chạy tiếp mà không gửi lại ảnh thì còn nhớ mã không | 4, 7 | chưa đo | R16: không nhớ thì phải gửi lại mỗi lượt |
| Chạy tiếp có tính lại token của ảnh cũ không | 4, 7 | chưa đo | R10 |
| Codex chạy tiếp có nhận thêm ảnh mới không | 7 thêm ảnh khác | chưa đo | R13 |
| File phiên có chứa ảnh không, bao nhiêu file | 8 | chưa đo | R19 |
| Model Claude khác có đọc ảnh không (phần C) | 3 | chưa đo | R11 |
| Agent tự mở ảnh bằng Read thì tốn khác bao nhiêu (phần C) | 5 | chưa đo | Chỉ để tham khảo |
| Lệnh `/` đi kèm ảnh có chạy không, chữ đứng trước hay ảnh đứng trước (phần C) | 9 | chưa đo | Thứ tự khối ở R15 |
| Sau khi nén hội thoại còn nhớ ảnh không (phần C) | 10 | chưa đo | R16: thêm câu báo |

Gửi Duet bảng đã điền, phiên bản hai công cụ ở bước 5, và phần trăm hạn mức trước và sau.

## Dọn
Sau phần C, hoặc khi Duet nói không làm phần C: đăng xuất hai công cụ (`auth logout`, `logout`), rồi xoá đúng ba thư mục đã tạo ở bước 3.
