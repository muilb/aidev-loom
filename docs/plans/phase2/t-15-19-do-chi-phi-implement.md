# T-15-19 — đo phần cố định và một vòng sửa của `implement` với Claude thật (Windows)

Ra Soat đo ngày 2026-12-24 trên máy Windows 10 của Owner. Đầu vào cho ADR chốt trần memory (Q1-F15-5, R46). Không commit
transcript, log hay state thật.

Đã đo đủ: phần cố định và vòng sửa (lần một), memory (lần hai, sau khi #570 vào `int`), `CLAUDE.md` mẫu (lần ba).

## Cách chạy (lần một, chưa có memory)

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

Đây là phép tính khi khối memory đầy trần, không phải số đo; số đo ở phần "Memory" bên dưới. Khối nằm ở message đầu nên có mặt trong mọi lần gọi API của lượt
(4–5 lần ở bước `code`), các lần sau chủ yếu đọc từ cache.

## Memory (lần hai, `int/p2-2a` @ `5cbb6587`)

Cùng repo thử, workflow và script với lần một, app đóng gói lại. Kho mẫu có một mục lục và ba mục ngắn; `retrieval` là active
`score@1`, shadow `navigate@1`. Bốn lần chạy, mỗi cấu hình một lần:

| Lần chạy | Mức | Khối memory | plan, lần gọi đầu | code, lần gọi đầu | code, vòng sửa, lần gọi đầu |
|---|---|---|---|---|---|
| Không có kho memory | – | không có | 5 358 | 12 778 | 12 968 |
| Có memory | `standard` | 572 ký tự | 5 649 (+291) | 13 115 (+337) | 13 304 (+336) |
| Có memory, mục dài | `deep` | 2 987 ký tự | 6 927 (+1 569) | 14 531 (+1 753) | 14 802 (+1 834) |
| Có memory, tắt app giữa `code` rồi resume | `standard` | 572 ký tự | 5 647 (+289) | 13 223 | 13 317 (sau resume) |

- Cột `plan` là số sạch nhất cho cỡ khối. Bước `code` còn chứa plan của bước trước, mỗi lần chạy một khác.
- `active` và `shadow` đều ghi `memory_usage` ở mọi lần chọn, không lần nào có `shadow_skipped`; hai chiến lược chọn cùng bốn mục.
  Lượt `code` sau resume chỉ có dòng `active`, vì dùng lại khối cũ và không chạy shadow (T-15-23).
- Trong một session, khối có cùng hash ở `plan`, `code` và vòng sửa (R27), và ở `code` trước và sau resume (R54).
- Chi phí cả session (`plan` + hai lượt `code`): không memory 0,268 USD, `standard` 0,195 USD, `deep` 0,245 USD. **Không dùng để so:**
  lần không memory gặp cache nguội ở bước `code` (0,153 USD riêng lượt đó), và số lần gọi API mỗi lượt khác nhau.

### Bộ đếm token thấp hơn thực tế với tiếng Việt

`Packer` ước lượng 3,24 ký tự / token cho chữ Việt (hệ số của spike S10, bộ đếm của Jev). So với token thật ở bước `plan`:

| Khối | Ước lượng | Thật | Thật / ước lượng |
|---|---|---|---|
| 501 ký tự (chạy thử ở #571) | 155 | 252 | 1,6 |
| 572 ký tự | 177 | 291 | 1,6 |
| 2 987 ký tự | 922 | 1 569 | 1,7 |

Với model `opus`, chữ Việt được khoảng 1,9–2,0 ký tự / token. Nếu giữ hệ số này, khối tiếng Việt đầy trần `standard` (10 000 ước lượng)
có thể tốn khoảng 16 000–17 000 token thật. Đây là phép suy ra từ khối nhỏ, chưa đo khối đầy trần; chưa đo tiếng Anh và tiếng Nhật.
ADR chốt trần nên tính tới sai số này.

### Lỗi thấy khi đo (đã sửa: 1 ở #580, 2 ở #581)

1. **`tokens_est` bằng 0 cho mục chèn toàn văn (mức `deep`).** `usageRows` đếm trên `unit.body`, nhưng unit lấy từ index không có thân,
   nên cả ba mục toàn văn ghi 0. Thống kê token của memory ở mức `deep` vì vậy quá thấp. Khối gửi đi vẫn đúng.
2. **Resume có thể làm hỏng bước `code` với `no_changes` dù việc đã xong.** App bị tắt sau khi agent đã sửa đủ hai file nhưng lượt chưa kết
   thúc. Resume chạy lại `code`, agent thấy việc đã xong nên không đổi gì; R7 so file trước / sau lượt nên ra `failed: no_changes` và
   session hỏng. Thay đổi đúng vẫn nằm trong worktree. Không liên quan tới memory. Thấy ở một lần chạy.

## `CLAUDE.md` mẫu (lần ba, `int/p2-2a` @ `e2a09459`)

`implement` có sẵn không đặt `project_instructions` (mặc định `false`) nên không đưa `CLAUDE.md` vào prompt. Lần này dùng workflow của
repo thử, giống `implement` nhưng thêm `project_instructions: true` cho `plan` và `code`, bỏ bước `pr`. **Owner tự tin cậy workflow,
chạy session và duyệt thẻ trên UI.** Lần đối chứng chạy `implement` có sẵn bằng script trên bản sao repo, huỷ sau lượt `code` đầu.
Hai lần cùng yêu cầu, cùng khối memory (501 ký tự, cùng hash). `CLAUDE.md` mẫu dài 437 ký tự tiếng Việt.

| Lần chạy | plan, lần gọi đầu | code, lần gọi đầu | code, vòng sửa, lần gọi đầu |
|---|---|---|---|
| Không có `CLAUDE.md` | 5 589 | 13 033 | – |
| Có `CLAUDE.md` | 5 822 (**+233**) | 13 446 (+413) | 13 718 |

- Cột `plan` là số sạch: 437 ký tự thành 233 token, khoảng 1,9 ký tự / token, khớp với phần memory ở trên. Cột `code` còn chứa plan của
  bước trước, mỗi lần một khác.
- Chi phí session có `CLAUDE.md`: 0,301 USD (`plan` 0,067, `code` 0,153, vòng sửa 0,081). Lần gọi đầu của `code` không đọc được gì từ
  cache nên lượt đó đắt hơn; không dùng số này để so chi phí có và không có `CLAUDE.md`.
- Mỗi cấu hình một lần chạy.
- Cùng session, Jev thật được hỏi `approval.scope_drift` một lần (828 token vào, 202 ms), trả 0,44. Giá trị nằm giữa 0,3 và 0,7 nên thẻ
  duyệt không hiện gì, đúng F14 R13.
