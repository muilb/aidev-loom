# ADR-048 — Gói giao diện: trần riêng cho code và cho chữ của từng ngôn ngữ
Trạng thái: **đề nghị** (proposed). Owner chưa chọn cách này; accepted khi Owner đồng ý và merge PR      Ngày: 2027-01-01

Nếu được chọn, ADR này thay thế (supersedes) **trần "Tổng" 2,5 MiB** ở quyết định 1 của [ADR-039](ADR-039-two-bundle-budgets.md). Trần nạp lúc mở app 1,5 MiB và các quyết định khác của ADR-039 giữ nguyên.

## Bối cảnh
- Sau đợt sáu và đợt bảy, gói giao diện dùng 2 614 944 B trên trần 2 621 440 B, còn **6 496 B**. Một màn mới là chạm trần.
- Trần đang có cộng code với chữ của mọi ngôn ngữ. Người dùng chỉ nạp một ngôn ngữ, mà mỗi câu mới tính hai lần, và ngôn ngữ thứ ba sẽ lấy hết chỗ của code.

## Số đo
JS + CSS trong `apps/ui/dist`, đo bằng `scripts/size-check.ts`. "Code" là tổng trừ các tệp chữ.

| Bản | Code | Chữ tiếng Việt | Chữ tiếng Nhật | Tổng |
|---|---|---|---|---|
| `main` `b3a9cedc` | khoảng 1 559 300 B | khoảng 109 100 B | khoảng 142 500 B | 1 810 975 B |
| `int` `5d956c31` | 2 185 229 B | 177 503 B | 233 293 B | 2 596 025 B |
| sau đợt sáu, `ba0be200` | 2 197 229 B | 179 386 B | 235 807 B | 2 612 422 B |
| sau đợt bảy, `ddc5ac4b` | 2 198 359 B | 179 961 B | 236 624 B | 2 614 944 B |

Ở `main`, chữ còn nằm chung tệp với code nên hai cột chữ là số tính lại từ tệp ngôn ngữ bằng cách tách của `int`. Cách tính này lệch dưới 200 B ở ba bản kia.

**Phần lớn mức tăng là code, không phải chữ.** Từ `453ae062` (số đo cuối của ADR-039, 2026-12-31) tới `int` `5d956c31`, tổng tăng 185 137 B: code khoảng 134 300 B, chữ của cả hai ngôn ngữ khoảng 50 900 B.

## Phương án
| Cách | Được gì, mất gì |
|---|---|
| **Trần riêng cho code và từng ngôn ngữ** (đề nghị) | Biết ngay phần nào phình ra; thêm ngôn ngữ không lấy chỗ của code. Chỉ tách thôi thì **không có thêm chỗ nào**: muốn làm tiếp vẫn phải nới, và phần nới được nói rõ ở dưới |
| Giữ một trần, nâng con số | Ít việc hơn, cùng số byte thêm thì cùng chỗ trống. Vẫn không biết phần nào tăng, và ngôn ngữ thứ ba lại phải xin nâng |
| Giữ một trần, không nâng | Mỗi màn mới phải cắt được chừng đó ở chỗ khác. Lần cắt gần nhất (T-16-75) được 8 032 B |
| Giữ một trần, làm gọn chữ lúc đóng gói | Bớt 135 tới 228 KB, nhưng người dùng không được gì: lúc mở app vẫn dựng lại chữ, và chữ trong bản đóng gói khó tìm hơn |

## Quyết định (đề nghị)
1. Ba trần thay cho trần tổng:

   | Trần | Con số | Đang dùng (`ddc5ac4b`) | Còn trống |
   |---|---|---|---|
   | Code: mọi JS + CSS trừ tệp chữ | 2 228 224 B (2 176 KiB) | 2 198 359 B | 29 865 B (1,3 %) |
   | Chữ tiếng Việt | 188 416 B (184 KiB) | 179 961 B | 8 455 B (4,5 %) |
   | Chữ tiếng Nhật | 245 760 B (240 KiB) | 236 624 B | 9 136 B (3,7 %) |
   | *Cộng ba trần* | *2 662 400 B* | *2 614 944 B* | *47 456 B* |

2. **Cộng ba trần cao hơn trần cũ 40 960 B (40 KiB, 1,6 %).** Đây là nới thật. Nếu giữ tổng như cũ thì chỉ có 6 496 B để chia cho ba phần.
3. Con số chọn theo mức tăng của đợt sáu, đợt lớn hơn trong hai đợt gần nhất (code 12 000 B, tiếng Việt 1 883 B, tiếng Nhật 2 514 B), làm tròn tới 8 KiB. Chỗ trống đủ cho khoảng hai đợt rưỡi về code, khoảng bốn đợt về chữ. Chỗ trống của phần này không dùng được cho phần khác.
4. Cây khoá của chữ (khoảng 41 KB) dùng chung cho mọi ngôn ngữ nên tính vào code.
5. Ngôn ngữ có trong bản build mà chưa khai trần thì cổng đỏ. Khai trần mà bản build không có ngôn ngữ đó cũng đỏ. Ngôn ngữ mới thêm trần trong cùng PR, và tổng tăng đúng bằng trần đó.
6. Bản build không có manifest thì mọi byte tính là code, không tính rộng hơn.
7. Chạm trần nào cũng tìm phần cắt được trước. Nâng tiếp cần ADR mới có số đo.

## Hệ quả
- Nhịp như ngày 2027-01-01 thì trần code lại đầy sau vài đợt. Cách này không thay cho việc cắt bớt.
- Dung lượng cài đặt tăng tối đa 40 KiB so với trần cũ. Thời gian mở app không đổi, vì trần của phần đó giữ nguyên.
- Cùng PR: `scripts/size-check.ts`, `scripts/lib/opening-size.ts`, `scripts/test/gates.test.ts`, ghi chú đầu `apps/ui/vite.config.ts`, 01 §3.2, 02 NFR-10, 03 §5, `README.md`.
- Nếu Owner chọn cách khác thì đóng PR này, không phải gỡ gì: không PR nào dựa vào nó.
