# T-15-19 — đo phần cố định và một vòng sửa của `implement` với Claude thật (Windows)

Ra Soat đo ngày 2026-12-24 trên máy Windows 10 của Owner. Đầu vào cho ADR chốt trần memory (Q1-F15-5, R46). Không commit
transcript, log hay state thật.

**Task chưa xong:** hai phần của T-15-19 chưa đo được, xem "Chưa đo được".

## Cách chạy

- App: bản đóng gói (`pnpm pack:dir`) từ `int/p2-2a` @ `434035bd`, `AIDEV_HOME` riêng cho mỗi lần chạy, đăng nhập claude.ai.
- Repo thử: `src/math.js` có `add`, một file test, remote bare trên máy. Yêu cầu: thêm `multiply(a, b)` và assert cho nó.
- Workflow built-in `implement`, không bật "Duyệt plan trước khi code". Model cả hai bước: `claude / opus`.
- Để có đúng một vòng sửa: check `unit` đòi thêm file `docs/ham/<tên hàm>.md`; script check nằm ngoài repo nên agent không biết
  trước. Lần 1 trượt, lần 2 đạt, ở cả hai lần chạy A và B.
- Chạy bằng script điều khiển cửa sổ app. Script tự gọi `project.trust` cho repo tạm do chính nó tạo, là thao tác vốn dành cho
  người (INV-10). Script không duyệt thay đổi: session dừng ở bước `approve` rồi bị huỷ, nên không có số của `policy` và `pr`.

Mỗi cấu hình một lần chạy, A và B chạy cùng lúc. Số token đủ để thấy độ lớn, không đủ để so A với B.

## Phần cố định: lần gọi API đầu tiên của mỗi bước

Gồm preset `claude_code`, định nghĩa tool, prompt của bước và yêu cầu ngắn ở trên. Bước `code` còn gồm plan của bước trước.

| Lần chạy | plan (`read-only`) | code (`workspace-write`), lần 1 | code, lần 2 (có lỗi của check) |
|---|---|---|---|
| Thử trước (không có vòng sửa) | 5 358 | 13 139 | – |
| A | 5 358 | 13 039 | 13 311 |
| B | 5 360 | 12 791 | 13 063 |

- Bước `code` bắt đầu ở khoảng 13 000 token, bước `plan` ở khoảng 5 360.
- Lần sửa có lần gọi đầu lớn hơn 272 token so với lần 1, ở cả A và B: đó là phần lỗi của check được đưa vào.

## Chi phí theo lượt (`agent_turns`)

| Lần chạy | Bước | Thời gian | Input (gồm cache) | Cache đọc / ghi | Output | Ước tính |
|---|---|---|---|---|---|---|
| A | plan | 23 s | 19 272 | 14 813 / 3 022 | 2 303 | 0,069 USD |
| A | code, lần 1 | 15 s | 72 842 | 65 606 / 4 490 | 1 516 | 0,079 USD |
| A | **code, lần 2 (vòng sửa)** | 17 s | 73 564 | 65 961 / 4 705 | 1 541 | **0,082 USD** |
| B | plan | 21 s | 25 453 | 21 227 / 2 787 | 1 827 | 0,063 USD |
| B | code, lần 1 | 15 s | 71 304 | 64 596 / 4 212 | 1 346 | 0,073 USD |
| B | **code, lần 2 (vòng sửa)** | 17 s | 57 281 | 49 617 / 5 018 | 1 188 | **0,074 USD** |

- Một vòng sửa tốn 0,074–0,082 USD, xấp xỉ lần `code` đầu và khoảng 35 % tổng chi phí session (A 0,230 USD, B 0,210 USD).
- 87–90 % input của vòng sửa đọc từ cache.
- Cache nguội đắt hơn: ở lần chạy thử trước, lần gọi đầu của bước `code` không đọc được gì từ cache, lượt đó tốn 0,180 USD.

## So với trần memory (R46)

Tính với cửa sổ 200 000 token, giá trị R46 dùng khi chưa biết cửa sổ của model:

| Mức | Trần | So với lần gọi đầu của `plan` (5 360) | So với lần gọi đầu của `code` (13 000) |
|---|---|---|---|
| `lean` 2 % | 4 000 | +75 % | +31 % |
| `standard` 5 % | 10 000 | +187 % | +77 % |
| `deep` 10 % | 20 000 | +373 % | +154 % |

Đây là phép tính khi khối memory đầy trần, không phải số đo. Khối nằm ở message đầu nên có mặt trong mọi lần gọi API của lượt
(4–5 lần ở bước `code`), các lần sau chủ yếu đọc từ cache.

## Chưa đo được

1. **Memory `active` + `shadow`.** Repo ở lần chạy thử có `.aidev/memory.yaml` (`score@1`, shadow `navigate@1`) và bốn mục, nhưng
   `memory_usage` và `memory_units` đều trống. Engine đã có `ctx.memory.select` (T-15-10) và `firstMessage` đã có chỗ
   `memoryBlock` (T-06-18), nhưng không bước nào gọi `select`. T-06-18 ghi phần nối thuộc T-15-10, T-15-10 ghi thuộc F06.
2. **`CLAUDE.md` mẫu.** `implement` không đặt `project_instructions`, mặc định là `false`, nên `CLAUDE.md` của repo không vào
   prompt: A có `CLAUDE.md`, B không có, và bước `plan` bắt đầu ở 5 358 và 5 360 token. Muốn đo cần workflow của repo có
   `project_instructions: true`, và người phải tin cậy workflow đó trên UI (INV-10).
