# Đưa ảnh và file vào ô nhập: phân tích (Owner đã chọn)

Trạng thái: phân tích, 2026-12-30. **Owner chọn A cho cả sáu câu ở mục 9 ngày 2026-12-30.** Chưa đổi đặc tả, chưa có code. Đặc tả đọc trên `main` @ `418cc447`, code đọc trên `int/p3-board` @ `b0980d27`. Đọc cùng [AI tạo workflow (#849)](https://github.com/muilb/aidev-loom/pull/849), vì hai việc dùng chung phần đọc file. Chưa thử với Claude và Codex thật; chỗ nào phải đo thì ghi "chưa đo".

## Tóm tắt

- **Người dùng thấy gì:** dán, kéo thả hoặc chọn file ngay ở ô nhập. File hiện thành ô nhỏ dưới chữ đang gõ, xem trước và bỏ ra được, rồi mới gửi.
- **Cách đưa cho AI (đề xuất):** app gửi thẳng. Ảnh đi thành ảnh, file chữ đi thành chữ trong prompt. AI không phải mở file, nên luật chặn đọc hiện nay giữ nguyên.
- **Cả hai hãng đều nhận ảnh** qua SDK đang khoá. Chưa thấy model nào trong danh sách của hai hãng mà không nhận ảnh.
- **Tốn token:** với Claude, một ảnh chụp màn hình 1920×1080 khoảng 2 700 token, ảnh 4K tối đa 4 784. Ảnh nằm lại trong hội thoại nên các lượt sau vẫn tính thêm một phần nhỏ.
- **Bản đầu:** ảnh và file chữ, ở chat và hộp Session mới. **Bản sau:** bước `input`, Word, Excel, PDF.
- **Thẻ trên Bảng việc: không nhận file**, vì trạm sẽ phải giữ file của cả nhóm.
- **Khối lượng:** bản đầu 10 task, khoảng 2 000 dòng chưa kể test (ước lượng). Thêm một gói và một migration.
- **Một đường duy nhất đưa file vào prompt**, dùng chung với #849 (mục 3.5).
- **Owner đã chọn A cho cả 6 câu**, ở mục 9.

## 1. Hiện trạng

| Chỗ | Đang có | Ở đâu |
|---|---|---|
| Hộp Session mới | `@` chèn đường dẫn file trong project | F02 R2, `docs/v2/features/F02-new-session/spec.md:25` |
| Chat | `@` chỉ chèn đường dẫn, agent tự đọc | F04 R4, `docs/v2/features/F04-chat/spec.md:27` |
| Chat, phần Ngoài | "hình ảnh, giọng nói" | F04 §2, `docs/v2/features/F04-chat/spec.md:9` |
| Bước `input` | Chỉ có bốn kiểu trường: `enum`, `string`, `integer`, `boolean` | `packages/contracts/src/human.ts` (`InputFieldSchema`) |
| Lệnh gửi | Tạo session và gửi tin chỉ mang chữ, tối đa 20 000 ký tự | `packages/contracts/src/api/session.ts:76`, `:89` |
| Đưa cho hãng AI | `prompt` là một chuỗi chữ | `packages/contracts/src/agent.ts:240` (`AgentRunInput`) |
| Mục "Bạn" trong hội thoại | Chỉ có chữ | `packages/contracts/src/api/session-views.ts:211` |

**#849 đang đề xuất phần chọn file riêng** (`ai-tao-workflow.md` mục 6.1; task 11, 12, 14, 16, 18): chọn ở hộp Session mới, đọc `.md`, `.txt`, `.csv`, giữ chữ ở bảng `session_inputs`; Word và Excel ở đợt 2. Mục 6.6 ở đó cũng ghi thiếu "bước `input` chưa nhận file hay ảnh". Làm riêng hai nơi thì sẽ có hai chỗ giữ file và hai bộ giới hạn, nên tài liệu này đề xuất gộp (mục 4).

## 2. Một phần dùng chung ở ô nhập

```
┌──────────────────────────────────────────────────────────────┐
│ Nút Gửi bị lệch so với thiết kế, sửa giúp tôi                 │
│ [▣ man-hinh.png 1920×1080 · ~2 700 token ×] [≡ loi.txt 3 KB ×]│
│ App không đọc được chữ trong ảnh. Hãy tự kiểm không có khoá, │
│ mật khẩu hay thông tin khách hàng. Gửi cho: Claude, Codex.   │
│ [Đính kèm]                           [claude · sonnet ▾][Gửi] │
└──────────────────────────────────────────────────────────────┘
```

| Thao tác | Cách làm |
|---|---|
| Dán | Clipboard có ảnh thì thành ô ảnh. Có cả chữ lẫn ảnh (chép từ Excel, Word) thì **dán chữ** và hiện nút "Đính kèm cả ảnh" |
| Kéo thả | Thả vào ô nhập. Thả ra ngoài thì không làm gì, không để cửa sổ mở file đó |
| Chọn file | Nút "Đính kèm", dùng được bằng bàn phím |
| Xem trước, bỏ ra | Ảnh: phóng to. File chữ: xem **đúng chữ sẽ gửi**, đã che khoá. Nút × để bỏ ra |
| Gửi lỗi | Chữ và file cùng trở lại ô nhập, như F04 R4b và F02 R8 |

- Vẫn phải có chữ mới gửi được. Tên chat và ô yêu cầu đang dựa vào chữ (F04 R8, F02 R9).
- **Dòng nhắc nêu đủ các hãng sẽ nhận file**, tính từ workflow đang chọn: mọi bước nhận yêu cầu, mọi reviewer, và cả model dự phòng. Đổi workflow hay model thì dòng này đổi theo.
- `@` giữ nguyên: file **trong** project thì dùng `@`, file **ngoài** project và ảnh thì đính kèm.

| Nơi dùng | Bản đầu | Ghi chú |
|---|---|---|
| Chat | Có | Chat không có project cũng dùng được, vì AI không phải mở file |
| Hộp Session mới | Có | File đi theo **yêu cầu** của session (mục 3.5, câu 6) |
| Bước `input` | Bản sau (câu 2) | Phải thêm kiểu trường `file` vào định dạng workflow, luật kiểm và cách bước sau nhận file |
| Yêu cầu của thẻ trên Bảng việc | **Không** (câu 4) | Xem dưới |

**Vì sao thẻ không nhận file.** Trạm hiện chỉ giữ chữ trong danh sách trường cố định (F17 §6, INV-23) và che khoá thêm một lần trước khi lưu (F17 R30). Ảnh thì không che được. Có file thì trạm phải thêm chỗ chứa, sao lưu 14 ngày, quyền đọc và giao thức mới; việc nhận thẻ phải băm và cho xem cả file (F17 R10, R11).
Trong lúc chờ: đưa ảnh vào repo rồi ghi đường dẫn vào yêu cầu, agent tự mở. Claude Code đọc được ảnh bằng tool Read, nhưng trong app thì chưa đo (bước đo 5).

## 3. Claude và Codex nhận ảnh thế nào

### 3.1 Theo kiểu dữ liệu của SDK đang khoá

| | Claude | Codex |
|---|---|---|
| Phiên bản | `@anthropic-ai/claude-agent-sdk` 0.3.337 (Claude Code 2.1.337) | `@openai/codex-sdk` 0.174.0 |
| Đầu vào | `query({ prompt: string \| AsyncIterable<SDKUserMessage> })`; `SDKUserMessage.message` là `MessageParam` | `Thread.runStreamed(input: Input)`; `Input = string \| UserInput[]` |
| Ảnh | Khối `ImageBlockParam`, nguồn `Base64ImageSource { data, media_type, type: 'base64' }` | `{ type: "local_image", path: string }`, SDK đổi thành `--image <đường dẫn>`, kể cả khi tiếp tục phiên |
| Loại ảnh | `image/jpeg`, `image/png`, `image/gif`, `image/webp` | SDK không khai báo |
| PDF | Có khối `document` với `Base64PDFSource` | **Không có** kiểu tương đương |
| App phải sửa | Nhỏ: `promptInput` (`provider-claude/src/provider.ts:212`) đã gửi dạng khối, chỉ thêm khối ảnh | Nhỏ: `provider-codex/src/provider.ts:225` đang truyền chuỗi, đổi thành mảng |

Ảnh Claude nằm ngay trong tin. Ảnh Codex vẫn là **đường dẫn**: CLI tự đọc file, kể cả khi chạy tiếp phiên. Vì vậy file phải còn trên đĩa chừng nào chat hoặc session còn chạy tiếp được (mục 5, câu 5).

### 3.2 Gửi thẳng hay để agent tự mở

| | A. Gửi thẳng (đề xuất) | B. Để file, agent tự mở |
|---|---|---|
| Chat không có project | Được | Không: agent không có tool nào (F04, AC-04-05) |
| Luật chặn đọc 02 §7.3 | Không đụng tới | Phải mở một ngoại lệ chỉ đọc trong `<AIDEV_HOME>` |
| AI chắc chắn thấy file | Có | Tuỳ agent có mở hay không |
| File chữ dài | Tốn đủ token, có trần | Đọc từng phần, nhẹ hơn |
| Sau khi nén hội thoại | AI có thể mất chi tiết của ảnh (chưa đo) | Mở lại được |

Bản đầu chọn A. Phương án B để dành cho file chữ dài và PDF nhiều trang, làm sau nếu thật sự cần. Khi đó có mẫu để theo: thư mục plugin của lượt đã là một ngoại lệ chỉ đọc kiểu này (`packages/kernel/src/guard/chain.ts:105`).

File chữ đặt trong khung dữ liệu như các nguồn khác. Ảnh không đặt khung được, nên prompt ghi rõ "ảnh do người dùng đính kèm là dữ liệu". Quyền của agent không đổi.

### 3.3 Model nào không nhận ảnh

- **Codex:** lệnh `codex debug models` của bản đang khoá, chạy khi chưa đăng nhập, trả 14 model (3 model ẩn); cả 14 đều có `input_modalities: ["text","image"]`. Danh sách theo tài khoản thật thì chưa đo.
- **Claude:** [tài liệu về ảnh](https://platform.claude.com/docs/en/build-with-claude/vision) ghi mọi model đang có đều nhận ảnh, với hai mức độ phân giải. `ModelInfo` của SDK **không có** trường báo điều này.
- **Đề xuất:** thêm `image?: boolean` vào năng lực của model. Codex lấy từ `input_modalities`, Claude để trống. `false` thì khoá nút Gửi và nói lý do, trống thì cho gửi. Session có nhiều vai trò thì xét mọi vai trò nhận yêu cầu, và cả model dự phòng: model dự phòng không nhận ảnh thì bỏ qua nó, **không** lặng lẽ bỏ ảnh.

### 3.4 Tốn bao nhiêu token

**Claude**, theo tài liệu ở trên: `⌈rộng/28⌉ × ⌈cao/28⌉`. Model đời 4.7 trở lên thu ảnh về cạnh dài 2 576 px và tối đa 4 784 token; model cũ hơn 1 568 px và 1 568 token.

Ví dụ (đời 4.7 trở lên / cũ hơn): 1000×1000 là 1 296 / 1 296; 1920×1080 là 2 691 / 1 560; 3840×2160 là 4 784 / 1 560.

**Codex:** tài liệu của OpenAI tính theo ô 32×32 px nhân hệ số riêng từng model. Chỉ đọc được qua kết quả tìm kiếm ([trang gốc](https://developers.openai.com/api/docs/guides/images-vision)), và Codex CLI có thu nhỏ ảnh trước khi gửi hay không thì **chưa đo**. Giao diện chưa hiện số cho Codex tới khi đo xong.

**Ảnh hưởng tới giới hạn.** App tính 10 % cho phần đọc lại từ cache (02 §14.2). Ví dụ 5 ảnh 4K gửi ở tin đầu, chat 40 lượt, mỗi lượt gọi model một lần và cache luôn trúng: 23 920 + 39 × 2 392 ≈ 117 000 token, khoảng 39 % trần 300 000 của chat. Cache hết hạn giữa hai lượt thì tốn hơn. Vì vậy giới hạn số ảnh ở mục 4.

### 3.5 Một đường duy nhất đưa file vào prompt

Hiện có hai cách trên giấy: #849 cho chữ của file đi qua kết quả của bước `facts`, còn tài liệu này gắn file theo yêu cầu. Giữ cả hai thì có hai luật về bước nào nhận file. **Đề xuất chọn đường gắn theo yêu cầu**, cho mọi workflow:

1. File thuộc về **yêu cầu của session**, nằm ở bảng `session_inputs`.
2. Bước nào được engine đưa yêu cầu vào prompt thì nhận file cùng lúc: bước `agent` có `{{session.request}}`, và bước `review` (F07 R1 luôn đưa yêu cầu). File chữ nằm trong khung dữ liệu, ảnh đi thành khối ảnh.
3. Lượt **chạy tiếp phiên cũ** của hãng thì không gửi lại, vì phiên đã có. Phiên mới, đổi hãng, hoặc đổi sang model dự phòng thì gửi lại.
4. Không có cú pháp mới trong prompt, và workflow không tự chọn từng file.

**#849 đổi theo:** bước `facts` chỉ còn trả mục lục của repo và các loại bước, **không** trả chữ của file ngoài repo. Bước `draft` có `{{session.request}}` nên tự nhận file. Chọn sheet Excel vẫn làm ở hộp Session mới, trước khi lưu. Câu 3 (che khoá) áp cho cả #849: chỗ ở đó ghi "giữ nguyên chữ" sửa theo câu trả lời.

### 3.6 Các bước đo bằng tài khoản thật

Chuẩn bị: ba ảnh PNG tự vẽ 1000×1000, 1920×1080, 3840×2160, mỗi ảnh ghi một mã ngẫu nhiên cỡ chữ 14 px ở góc. Không dùng ảnh chụp thật. Chạy CLI đi kèm SDK, không dùng bản cài riêng trên máy. Mỗi lần đo chạy 3 lượt, mỗi lượt một phiên mới.

| # | Làm gì | Ghi số gì |
|---|---|---|
| 1 | Claude, không ảnh: `claude -p --verbose --input-format stream-json --output-format stream-json --tools "" --model <model> < khong-anh.jsonl`. File có một dòng `{"type":"user","message":{"role":"user","content":[{"type":"text","text":"Mã trong ảnh là gì?"}]},"parent_tool_use_id":null}` | `input_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`. Đây là mốc |
| 2 | Như 1, thêm vào `content` khối `{"type":"image","source":{"type":"base64","media_type":"image/png","data":"…"}}`, lần lượt ba ảnh | Tổng token trừ mốc; so với số ở mục 3.4. Mã đọc đúng hay sai |
| 3 | Bước 2 với từng model đang hiện ở Settings › Agent | Model nào báo lỗi, nguyên văn mã lỗi |
| 4 | Sau bước 2, thêm `--resume <session_id>`, hỏi lại về ảnh mà không gửi lại | Còn trả lời đúng không; token cache đọc và ghi |
| 5 | Để ảnh trong một thư mục thử, dùng `--tools Read --allowedTools Read`, bảo AI mở ảnh | Token thêm so với bước 2, có mở không |
| 6 | Codex: `printf 'Mã trong ảnh là gì?' \| codex exec --json -s read-only --skip-git-repo-check -m <model> -i anh.png`, và một lần không có `-i` | `usage` ở `turn.completed`, trừ mốc; mã đọc đúng hay sai |
| 7 | `printf 'Nhắc lại mã' \| codex exec resume --json <thread_id> -`, rồi một lần có `-i` ảnh khác | Còn nhớ ảnh cũ không, token |
| 8 | Xem file phiên trong `CLAUDE_CONFIG_DIR` và `CODEX_HOME` sau bước 4 và 7. Đặt hai biến này vào thư mục thử có đăng nhập riêng | Ảnh có bị chép vào đó không, ở file nào, cỡ bao nhiêu; `codex delete --force <thread_id>` có xoá hết không |
| 9 | Lặp bước 2 với prompt bắt đầu bằng một lệnh `/tên` thử | Lệnh có chạy không, ảnh có tới không |
| 10 | Mở lại phiên của bước 4 bằng `claude --resume <session_id>`, gõ `/compact` rồi hỏi lại mã | Còn đúng không |

Bước 1, 2, 4, 6, 7 và 8 phải xong **trước** khi viết phần gửi (task 1). Các bước còn lại đo cùng lần thử cuối (task 10).

## 4. Loại file, cỡ, số lượng

| Loại | Bản đầu | Cách xử lý |
|---|---|---|
| PNG, JPEG, WebP, GIF | Có | Nhận dạng theo nội dung, không theo đuôi file. App vẽ lại thành PNG hoặc JPEG, cạnh dài tối đa 2 576 px. Việc này cũng bỏ thông tin ẩn của ảnh như vị trí chụp. GIF lấy hình đầu |
| Chữ: `.md`, `.txt`, `.csv`, `.json`, `.yaml`, `.log`, file code | Có | Đọc UTF-8, UTF-16 và Shift-JIS. Đọc ra chữ lỗi thì cho chọn lại |
| Word `.docx`, Excel `.xlsx` | Bản sau | Dùng `adapters/office-text` của #849 đợt 2. Trước đó: dán chữ, hoặc lưu `.csv` |
| PDF | Bản sau, làm riêng | Claude nhận thẳng PDF, Codex thì không. Muốn hai hãng như nhau phải tự lấy chữ, cần thêm thư viện. Trước đó: chụp trang cần xem, hoặc dán chữ |
| SVG, HEIC, `.doc`, `.xls`, file nén, file chạy | Không | Báo rõ và gợi ý đổi loại |
| Tên thuộc danh sách nhạy cảm (`.env`, `*.pem`, `*.key`…) | Không | Cùng danh sách 02 §7.3 đang dùng |

Theo [tài liệu PDF của Claude](https://platform.claude.com/docs/en/build-with-claude/pdf-support), mỗi trang tốn khoảng 1 500–3 000 token chữ cộng tối đa 1 568 token hình. Tài liệu 50 trang có thể tới khoảng 230 000 token, nên khi làm PDF phải cho chọn trang.

| Giới hạn đề xuất | Mức | Vì sao |
|---|---|---|
| Ảnh mỗi tin | 5 | Token ở mục 3.4 |
| Ảnh mỗi session | 20 | Token (mục 3.4): 20 ảnh 4K đã gần 96 000 token ngay lần gửi đầu, chưa kể phần đọc lại ở các lượt sau |
| Ảnh gốc | 20 MB, 50 triệu điểm ảnh | Để máy không treo lúc vẽ lại |
| Ảnh sau khi vẽ lại | 3,5 MB | Mức thấp nhất trong tài liệu Claude là 5 MB sau khi mã hoá base64 (Bedrock) |
| File chữ | 5 file, mỗi file 10 MB | Như #849 |
| Tổng chữ | Chat 60 000 ký tự mỗi tin; session 120 000 | Session như #849. Chat thấp hơn vì trần token thấp hơn |

**Engine tự kiểm, không dựa vào cửa sổ.** Loại file (theo nội dung), cỡ, và số điểm ảnh đọc từ phần đầu của ảnh **trước khi giải nén**. Phần kiểm ở cửa sổ chỉ để báo sớm cho người dùng. File Word, Excel ở bản sau cũng vậy: kiểm tổng cỡ sau giải nén trước khi mở.

Vượt thì báo và để người dùng bỏ bớt, không tự cắt. Phần ước lượng chiếm hơn 20 % token còn lại của session thì nhắc.

**Dùng chung với #849.** Việc nào làm trước thì dựng phần chung, việc sau dùng lại:
- **Chung:** gói mới `service-attachments` (đọc file thành chữ, đoán bảng mã, giới hạn cỡ); **một** bảng `session_inputs`, thêm cột loại, nguồn và cỡ so với bản #849; một thành phần giao diện chọn file và xem trước.
- **Riêng của #849:** mục lục lệnh trong repo, quét skill, bảng đối chiếu bước, chọn sheet.
- **Đường đưa vào prompt:** một luật chung, ở mục 3.5.
- Task 12 và một phần task 11, 16 của #849 không phải làm lại. Danh sách task ở đó cần sửa theo khi việc này được duyệt.

## 5. File nằm ở đâu, sống bao lâu

- **Chỗ để:** `<AIDEV_HOME>/sessions/<id>/inputs/`, tên file là mã băm; tên gốc chỉ nằm trong DB. Lúc chưa gửi thì ở thư mục tạm của app, bỏ ra là xoá, sót lại thì xoá khi mở app.
- **Giữ gì:** ảnh thì giữ bản đã vẽ lại, không giữ bản gốc. File chữ thì chỉ giữ chữ đã che khoá. App không sửa file gốc.
- **Không lọt vào commit:** thư mục này nằm ngoài worktree, nên lệnh `git add` của app không thấy. Agent vẫn có thể chép nội dung file chữ vào code; người duyệt thấy ở phần thay đổi như mọi dòng khác.
  Mặt trái: không nhờ được "đặt ảnh này làm logo". Muốn vậy thì người dùng tự để ảnh vào repo.
- **Phạm vi đọc:** guard vẫn chặn agent đọc `<AIDEV_HOME>`. Không cần mở, vì app đã gửi thẳng. Codex: chính CLI đọc file ảnh theo đường dẫn; luật Codex chỉ chạy khi project cho phép (02 §7.3) giữ nguyên.

**"Xoá cùng session" chưa có chỗ để gắn vào.** App hiện **không có lệnh xoá session**: chỉ lưu trữ, và dọn transcript, file phiên theo F13 R9. #849 cũng viết "xoá session thì xoá cùng", nên vướng cùng điểm này. Đề xuất thêm loại "file đính kèm" vào màn dọn dữ liệu:

| Trường hợp | Xử lý |
|---|---|
| Session kết thúc quá 30 ngày (câu 5) | Vào danh sách dọn; có xem trước và xác nhận như các loại khác. Dọn xong, hội thoại còn tên, cỡ và ghi "file đã dọn" |
| Chat | Chat để rảnh thì chưa "kết thúc", nên không bị dọn. Lưu trữ chat thì chat kết thúc và tính ngày từ đó |
| Đã ghim, hoặc còn chạy tiếp được | Giữ, đúng luật F13 R9 |
| File phiên của SDK | Dọn **cùng lúc** với file đính kèm, vì có thể chứa một bản sao ảnh (chưa đo, bước 8). Không dọn được file phiên thì báo là chưa dọn xong |
| Chat hoặc session Codex còn chạy tiếp được | Luôn giữ, vì CLI đọc lại file theo đường dẫn |

| Thao tác | File có đi theo không |
|---|---|
| Chạy tiếp, thử lại, lượt bị ngắt | Có. Gửi lại đúng file của tin đó |
| Chạy lại (F01) | Có, hiện sẵn ở hộp Session mới và bỏ ra được |
| Tách session (F10 R8), sửa theo góp ý PR | Có khi giữ nguyên yêu cầu. App **chép** sang session mới, để dọn session cũ không làm hỏng session mới. Nguồn đã dọn thì nói rõ file nào không còn |
| "Chạy workflow từ chat" (F04 R7) | Hiện các file của chat, mặc định **chưa chọn** |
| Đổi hãng giữa chat, hoặc phiên cũ mất (F04 R3, R6) | File của tin **đang gửi** thì có. File của tin cũ chỉ còn tên trong trích đoạn; app báo "Claude chưa thấy 2 ảnh cũ" kèm nút đính kèm lại |

## 6. Hiển thị, Audit, che khoá

- **Hội thoại:** mục "Bạn" có thêm hàng ảnh nhỏ và tên file dưới phần chữ, bấm vào thì xem. Luật nội dung của cửa sổ đang cho `data:` (`apps/desktop/src/main/renderer-protocol.ts:16`) nên không phải nới. Transcript chỉ ghi mã, tên, loại, cỡ; không ghi nội dung.
- **Audit:** một loại event mới, ghi số file, loại, cỡ, mã băm, hãng nhận. **Không** ghi tên file, vì tên hay có tên khách hàng. Danh sách event là danh sách đóng (F13 R1), nên cần ADR; dùng chung ADR của gói mới.

**Che khoá.** "Như hiện nay" cần nói rõ hơn: hiện app che khoá khi **ghi** transcript, còn chữ người dùng gõ thì gửi **nguyên văn** cho hãng AI (`packages/kernel/src/runner/agent-gateway.ts:143`, `:160`). Với file, đề xuất chặt hơn: che ngay lúc nhận, rồi lưu và gửi cùng một bản đã che. Người dùng xem trước đúng bản đó, có ghi "đã che 2 chỗ" (câu 3). Như vậy file đính kèm được che chặt hơn chữ gõ tay.

**Ảnh thì không che được.** Dòng nhắc ở mục 2 luôn hiện khi có ảnh, nêu tên hãng sẽ nhận. Không thêm hộp xác nhận, vì bấm nhiều thành quen tay.

## 7. Danh sách task

Dòng là ước lượng, chưa kể test. "Cloud" là làm được trên môi trường cloud, "local" là cần máy Windows có đăng nhập thật.

| # | Việc | Nơi | Dòng | Môi trường | Chờ |
|---|---|---|---|---|---|
| 1 | Đo bước 1, 2, 4, 6, 7, 8 ở mục 3.6 | tài liệu | 80 | local | — |
| 2 | Đặc tả (bảng dưới), khai báo kiểu và lệnh, ADR gói mới và event | `docs`, `contracts` | 300 | cloud | Owner chọn |
| 3 | Gói mới: nhận file, engine tự kiểm loại, cỡ, số điểm ảnh; đọc chữ, che khoá, thư mục tạm | `service-attachments` | 300 | cloud | 2 |
| 4 | Bảng `session_inputs`, migration, gắn file vào session, chép khi tách | `adapters/store`, gói mới | 180 | cloud | 3 |
| 5 | Lõi: file đi cùng tạo session, gửi tin, chạy tiếp, theo luật ở mục 3.5; transcript và event. Phần nối vào lượt đặt ở **file riêng**, `agent-gateway.ts` chỉ gọi sang | `kernel`, `engine-host`, `steps` | 220 | cloud | 4 |
| 6 | Hai adapter gửi ảnh, năng lực `image`, adapter giả và bộ kiểm chung | `providers/*` | 120 | cloud | 1, 2 |
| 7 | Giao diện dùng chung: dán, thả, chọn, vẽ lại ảnh, xem trước, dòng nhắc | `apps/ui` | 300 | cloud | 2 |
| 8 | Nối vào chat và hộp Session mới; hội thoại; chạy lại, tách, báo ảnh cũ | `apps/ui` | 250 | cloud | 5, 7 |
| 9 | Dọn dữ liệu: loại mới, xem trước, dọn cùng file phiên của SDK | gói mới, `service-audit`, `apps/ui` | 120 | cloud | 4 |
| 10 | E2E bản đóng gói; đo các bước còn lại; thử dán và kéo thả trên Windows | `apps/desktop`, tài liệu | 150 | cloud và local | 6, 8, 9 |

**Bản sau:** kiểu trường `file` ở bước `input` (khoảng 250 dòng, 2 task); nối Word và Excel sau #849 đợt 2 (1 task); PDF (phân tích riêng, cần chọn thư viện); cho agent tự mở file dài (1–2 task, sửa 02 §7.3 và phải có ADR).

**Gói sát trần** (`node scripts/size-check.ts --no-build` trên `int/p3-board`):

| Gói | Dòng / trần | Xử lý |
|---|---|---|
| `service-views` | 1 393 / 1 400 | Không đụng tới. Xem file dùng lệnh của gói mới |
| `service-audit` | 939 / 1 000 | Chỉ thêm khoảng 30 dòng gọi sang; phần quét và xoá nằm ở gói mới |
| `kernel` | 7 867 / 9 000 | Thêm khoảng 150 |
| `service-attachments` (mới) | 0 / đề xuất 700 | Ước lượng 450–550 |

Các gói khác đang từ 90 % trần (`service-config`, `service-workflow-catalog`, `service-decisions`, `service-board-take`) không đụng tới. Trần 400 dòng mỗi file cũng gần chạm: `contracts/src/agent.ts` đang 398, `kernel/src/runner/agent-gateway.ts` đang 380. Vì vậy kiểu mới và phần nối vào lượt đều đặt ở file riêng.
Số migration và số ADR: lấy số kế tiếp lúc gộp.

**Đặc tả phải sửa** ở task 2:

| Chỗ | Sửa gì |
|---|---|
| F04 §2, R3, R4, R7 | Bỏ "hình ảnh" khỏi phần Ngoài; thêm luật đính kèm |
| F02 R2, R8 | Ô yêu cầu nhận file; giữ file khi tạo lỗi |
| F01, F10 R8 | Chạy lại và tách thì chép file |
| F06 R1; 02 §5, §10.1, §11 | Khối đính kèm trong tin đầu; trường mới của `AgentRunInput`; bảng; lệnh |
| F13 R1, R9; F12 R14b | Event mới; loại dọn mới |
| F09 R3 | Chỉ sửa khi làm bản sau. F17, INV-10, INV-23 và 02 §7.3 **không đổi** |

## 8. Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| Chữ trong ảnh hay file xúi AI làm việc khác | Quyền của agent không đổi; chat không ghi được; thay đổi code vẫn qua kiểm và người duyệt |
| Ảnh nhỏ đi làm mất chữ | Giữ 2 576 px, bằng mức Claude tự thu. Codex: xem lại sau bước 6 |
| File lớn làm app chậm khi chuyển qua engine | Vẽ lại ảnh trong cửa sổ trước khi gửi; độ trễ chưa đo, kiểm ở task 10 |

## 9. Owner đã chọn

**Owner chọn A cho cả sáu câu ngày 2026-12-30**, sau khi được hỏi từng câu. Câu 3 áp cho cả #849: chữ của file ở đó cũng được che khoá trước khi lưu và gửi cho AI. Chữ "(đề xuất)" bên dưới là lời lúc hỏi.

**Câu 1. AI nhận file bằng cách nào?**
- **A (đề xuất): app gửi thẳng.** Chắc chắn AI thấy, dùng được cả khi chat không có project, không phải nới luật chặn đọc. Với Codex, ảnh vẫn đi bằng đường dẫn do CLI tự đọc, nên file phải còn khi chat còn chạy tiếp được.
- B: để file cho AI tự mở. Nhẹ hơn với file dài, nhưng phải mở ngoại lệ ở luật chặn đọc và chat không có project thì không dùng được.

**Câu 2. Bước `input` có nhận file ngay ở bản đầu không?**
- **A (đề xuất): để bản sau.** Phần dùng chung làm sẵn từ đầu, nên nối vào sau không phải làm lại.
- B: làm luôn. Thêm khoảng 2 task và phải đổi định dạng workflow, đụng vào F05 đang làm.

**Câu 3. File chữ có chuỗi giống khoá thì gửi bản nào cho AI?** Câu trả lời áp cho cả file của #849.
- **A (đề xuất): bản đã che.** Người dùng thấy trước chỗ nào bị che. Đôi khi che nhầm chữ bình thường. File sẽ bị che chặt hơn chữ gõ tay, vốn đang gửi nguyên văn; muốn che cả chữ gõ tay thì là một thay đổi riêng, Owner nói thêm nếu cần.
- B: gửi nguyên văn, chỉ che ở phần lưu, đúng như chữ gõ tay hiện nay. AI đọc đủ, nhưng khoá rời khỏi máy.

**Câu 4. Yêu cầu của thẻ trên Bảng việc có nhận file không?**
- **A (đề xuất): không.** Trạm vẫn chỉ giữ chữ. Cần ảnh thì để trong repo và ghi đường dẫn.
- B: có. Trạm phải giữ, sao lưu và phân quyền file, đổi giao thức và INV-23. Cần một bản phân tích riêng.

**Câu 5. File đính kèm giữ bao lâu?**
- **A (đề xuất): 30 ngày sau khi session kết thúc** thì vào danh sách dọn, có xem trước và xác nhận. Đổi được số ngày ở Settings. Chat còn chạy tiếp được thì chưa tính là kết thúc.
- B: giữ tới khi người dùng tự bấm xoá. Không mất gì ngoài ý muốn, nhưng ảnh nhạy cảm nằm lại lâu, và phải thêm một nút xoá mới vì app chưa có.

Cả hai cách đều dọn cùng file phiên của SDK.

**Câu 6. Trong một workflow nhiều bước, bước nào nhận file?**
- **A (đề xuất): mọi bước có đọc yêu cầu.** Với `implement` là `plan` và `code`. Bước nào cũng thấy đúng ảnh người dùng gửi. Đổi lại, token của file tính một lần cho mỗi bước và mỗi phiên mới; lượt chạy tiếp phiên cũ thì không gửi lại. Workflow có bước dùng hãng khác thì hãng đó cũng nhận file; dòng nhắc nêu đủ tên các hãng.
- B: chỉ bước đầu, các bước sau đọc kế hoạch của bước đó. Rẻ hơn và ít hãng nhận hơn, nhưng bước viết code không thấy ảnh, dễ làm sai chi tiết giao diện.
