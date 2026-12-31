# ADR-038 — Dời `guard` và `events` khỏi `kernel` thành hai gói nằm dưới lõi
Trạng thái: proposed (Owner duyệt khi gộp PR này)      Ngày: 2026-12-31

**Khi PR dời `events` được gộp:** thay hàng `kernel` (9 000 dòng) của [ADR-017](ADR-017-core-cap-9000.md).
**Bổ sung** ADR-013 §3 (hướng phụ thuộc) và §5 (không nới cổng khi dời code).

## Phần A. Quyết định cần Owner

| # | Quyết định | Đề xuất |
|---|---|---|
| A1 | Lõi được phép dựa vào hai gói mới, ngoài `contracts` | Đồng ý. Hai gói chỉ dựa vào `contracts`, không gọi ngược lên |
| A2 | Mức rủi ro của hai gói | **Mức 2**, như khi còn trong `kernel`. Không hạ |
| A3 | Trần số dòng | `guard` **1 200**, `event-log` **800**, `kernel` hạ từ 9 000 xuống **8 000**. Mức phải lên kế hoạch tách là 90 %, tức **7 200**: tách xong, cộng các PR đang chờ, chỉ dư **khoảng 40 dòng** trước mức đó, nên lần tách sau (phương án 2) phải lên kế hoạch ngay |
| A4 | Lúc làm | Sau demo, khi các PR đang chờ đã vào `int` |

Người dùng app không thấy gì khác: không đổi API, event, dữ liệu, màn hình; không có migration; không thêm thư viện.

## Bối cảnh
Luật của repo: gói đạt 90 % trần thì đưa vào kế hoạch, hết chỗ thì tách gói chứ không nâng trần.

Số đo ở đầu chuyến gộp `6d52f975` của `int` (2026-12-31), đếm như `size-check`: `kernel` có **8 586** / 9 000 dòng. Bốn PR
đang chờ (#1097, #1104, #1114, #1117) cộng thêm khoảng 106. Trên `main` hiện là 7 951.

| Phần | Dòng | Dựa vào phần khác của lõi |
|---|---|---|
| `runner` | 4 320 | gần như tất cả |
| `session` | 1 486 | `runner`, `budget`, `scheduler`; `runner` gọi ngược lại |
| **`guard`**: quyết định agent được chạy tool nào, đọc được đường dẫn nào | **959** | một kiểu, ở một hàm đăng ký rỗng |
| **`events`**: ghi event, nối và kiểm chuỗi băm | **574** | không |
| phần còn lại | khoảng 1 250 | có |

## Phương án
1. **Dời `guard` và `events`** (chọn). Hai phần không gọi ngược vào lõi nên chỉ là dời file. `kernel` còn khoảng 7 060
   dòng, tính trên số đo ở trên.
2. **Dời phần commit và PR** (`git-gateway`, `git-provenance`, `pr-delivery`, `pr-block`, `git-port`, 444 dòng). Phải mở
   cổng mới giữa lõi và gói đó, trong khi F10 còn đang sửa đúng các file này. Để dành cho lần tách sau.
3. **Tách `session` khỏi `runner`.** Hai bên gọi vòng nhau, nên là viết lại chứ không phải dời.
4. **Nâng trần `kernel`.** Trái luật ADR-013 §4.

## Phần B. Chi tiết kỹ thuật

### B1. Hai gói

| Gói | Tên npm | Lấy từ | Được import |
|---|---|---|---|
| `packages/guard` | `@aidev/guard` | `packages/kernel/src/guard/` | `contracts` |
| `packages/event-log` | `@aidev/event-log` | `packages/kernel/src/events/` | `contracts` |

```
contracts ◀── guard ─────┐
    ▲                    ├── kernel (lõi) ◀── services/* ◀── engine-host
    └──────── event-log ─┘
```

- Không đặt trong `packages/services/`, vì lõi bị cấm import gói dịch vụ (`kernel-no-services`).
- `kernel` xuất lại **đúng các tên đang xuất**. `services`, `steps`, `adapters`, `providers`, `engine-host` vẫn lấy qua
  `@aidev/kernel`; chỉ `kernel` được import thẳng hai gói này.
- Bỏ `registerGuardHandlers`: hàm rỗng, và là chỗ duy nhất `guard` dựa vào lõi.
- Test riêng của từng phần đi theo gói. Test ghép với runner (`runner-guard*.test.ts`) ở lại `kernel`.
- `helpers/sqlite-db.ts` mà test của `events` dùng chuyển theo `event-log`, xuất qua entry `./testing`; `@aidev/kernel/testing`
  xuất lại, nên test nơi khác không đổi.

### B2. Cổng nào đang nhận ra code qua đường dẫn cũ
Dời file mà không sửa các chỗ này thì phần lớn cổng **không báo lỗi, chỉ thôi canh**. Riêng mức rủi ro thì code vẫn ra mức 2, chỉ
test bị hạ mức.

| Cổng | Phải sửa |
|---|---|
| Mức rủi ro (`scripts/risk-level/rules.ts`) | Thêm hai gói vào mức 2. Luật tên file có chữ `guard` vẫn bắt `packages/guard`, nhưng không luật nào bắt `packages/event-log`. Code của nó vẫn ra mức 2, vì đường dẫn chưa phân loại mặc định là 2; **test của nó thì tụt**: chỉ thêm test ra mức 0, chỉ sửa test ra mức 1, trong khi ở `kernel` cả hai là mức 2 |
| `CODEOWNERS` | Thêm hai dòng |
| Đồ test chỉ dùng trong test (`kernel-testing-only-in-tests`) | Đang chỉ canh `packages/kernel/test/`; thêm `packages/event-log/test/`, nếu không code thật của `kernel` import được `@aidev/event-log/testing` |
| Coverage 85 % | `vitest.config.ts` và `scripts/merged-check.ts` |
| Trần số dòng | `scripts/size-check.ts` |
| Cấm gọi mạng | ESLint và luật `no-http-outside-decision-jev` |
| INV-15, dependency-cruiser (`decider-only-ledger`) | Đang chỉ cấm trong `packages/kernel/`; phải cấm thêm phần quyết định của Jev import `guard` |
| INV-15, kiểm tĩnh (`scripts/decision-static.ts`) | Danh sách cho phép (`Emit`), luật cấm ép kiểu, và ca vi phạm đang ghi đường dẫn cũ |

Luật mới của dependency-cruiser:
- `guard-event-log-only-contracts`: hai gói chỉ import `contracts`, và không import nhau.
- `guard-event-log-via-kernel`: ngoài `kernel` và test của chính gói, không ai import thẳng hai gói.

### B3. Test chứng minh các cổng cũ vẫn chặn
Mỗi PR dời có test chạy trong CI, làm với **từng gói được dời**:
1. **Mức rủi ro:** thay đổi chỉ gồm **một file test** của gói, cả thêm mới lẫn sửa → mức **2**. Dùng file test vì code thì không có
   luật vẫn ra mức 2, nên không chứng minh được gì. Bỏ luật của `event-log` đi thì ca này phải đỏ.
2. **CODEOWNERS:** có dòng trỏ đúng thư mục của gói, thư mục đó có thật, và không còn dòng nào trỏ tới thư mục không tồn tại.
3. **INV-15:** thêm vào `kernel/decider` một import từ `guard`, theo cả hai đường (`@aidev/guard` và qua file khác của lõi) →
   cả kiểm tĩnh lẫn dependency-cruiser đều báo.
4. **Hướng phụ thuộc:** gói mới import `kernel`, hoặc `services` import thẳng gói mới → dependency-cruiser báo.
5. **Cấm mạng:** `fetch` hoặc `node:http` trong gói mới → báo.
6. **Đồ test:** code thật của `kernel` import `@aidev/event-log/testing` → dependency-cruiser báo; file test import thì không.
7. **API không đổi:** danh sách tên mà `@aidev/kernel` xuất giống trước khi dời, trừ `registerGuardHandlers`.

Ngoài ra số ca test trước và sau khi dời phải bằng nhau, cộng các ca mới ở trên; ghi hai số trong mô tả PR.

### B4. Các PR

| PR | Vào | Nội dung | Điều kiện bắt đầu |
|---|---|---|---|
| 1 | `main` | ADR này | |
| 2 | `int` | `packages/guard` và các cổng của nó | Owner duyệt PR 1; các PR đang chờ đã vào `int` |
| 3 | `int` | `packages/event-log` và các cổng của nó; hạ trần `kernel` xuống 8 000 | PR 2 đã vào `int` |

Tài liệu mô tả cấu trúc (01 §3, §3.1, §3.2; 03 §5, §11.2; trạng thái ADR-017) sửa **trong PR 2 và 3**, cùng lúc với code, để
tài liệu không nói về gói chưa có.

PR 2 chỉ dời file và sửa import, cổng, tài liệu. Thấy lỗi trong `guard` khi dời thì mở việc riêng, không sửa kèm.

## Hệ quả
- `kernel` còn khoảng 7 160 dòng khi đã cộng các PR đang chờ: cách trần 8 000 khoảng 840 dòng, nhưng cách mức cảnh báo 7 200 chỉ
  khoảng 40 dòng. Lần tách này chưa đủ để thôi nghĩ tới việc tách; phương án 2 (444 dòng) là bước kế tiếp.
- Phần an toàn `guard` có gói, trần và test riêng, dễ đọc lại hơn khi có thay đổi.
- Thêm hai gói phải cài và kiểm kiểu.
- Nhánh nào đang sửa `packages/kernel/src/guard` hoặc `events` lúc PR dời vào thì phải ghép lại; git nhận ra đổi chỗ file nên
  phần lớn tự ghép được.

## Quay lại
Mỗi PR dời là một commit gộp, không đụng dữ liệu, nên `git revert` là đủ.
