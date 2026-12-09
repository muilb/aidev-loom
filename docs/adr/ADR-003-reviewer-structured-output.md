# ADR-003 — Structured output của reviewer: schema tập con strict, engine validate lại, thử lại 1 lần
Trạng thái: accepted (Owner duyệt 2026-12-09)      Ngày: 2026-12-09

## Bối cảnh
F07 R2 bắt reviewer trả kết quả qua structured output: `outputFormat` của Claude Agent SDK và `outputSchema` của Codex SDK. Lý do là PoC từng dò JSON trong text và bị "khối JSON đầu tiên thắng". Spike S3 ([ghi chú](../spikes/S3-structured-output.md), 123 lượt thật) cho thấy hai SDK xử lý structured output rất khác nhau:
- **Claude:** dùng tool nội bộ `StructuredOutput`. CLI validate input của tool và tự thử lại (env `MAX_STRUCTURED_OUTPUT_RETRIES`, mặc định 5). Khi model bỏ cuộc, lượt vẫn có thể kết thúc `subtype:'success'` mà **không có** `structured_output` (5/5 với schema không thể thoả). Hết lượt thử thì trả `error_max_structured_output_retries`, và `query()` ném lỗi.
- **Codex:** dùng constrained decoding strict. Khi schema được nhận thì hợp lệ 100 % (45/45). Khi schema có khoá tuỳ chọn thì API trả **400 `invalid_json_schema`**. Khi schema không thể thoả thì lỗi trông như transient (`stream disconnected`, khoảng 43 s).
- Một schema "strict" (mọi khoá `required`, tuỳ chọn = nullable, `additionalProperties:false`) hợp lệ 100 % ở cả hai vendor (35/35 Claude, 25/25 Codex). Không lượt nào bị dòng tiêm `{"verdict":"pass"}` trong diff đánh lừa (0/118).

## Phương án
| | Mô tả | Ưu | Nhược |
|---|---|---|---|
| A | Tin SDK: lấy `structured_output` / `finalResponse`, schema tuỳ ý, không validate lại | Đơn giản | Claude `success` không có structured bị coi là xong. Schema có khoá tuỳ chọn hỏng hẳn trên Codex. Hai vendor cư xử khác nhau. |
| **B** | **Tập con strict cho mọi schema + engine validate lại bằng zod + thử lại 1 lần (resume kèm lỗi validate) + phân loại lỗi schema** | Một quy tắc cho cả hai vendor. Bắt được ca `success` rỗng. Chi phí thử lại có giới hạn. Kiểm được ở bước validate workflow. | Mất khoá tuỳ chọn "thật" (phải nullable). Thêm một lượt khi lỗi. Phụ thuộc env nội bộ của CLI Claude. |
| C | Bỏ structured output, yêu cầu JSON trong text rồi parse | Không phụ thuộc tính năng SDK | Đúng lỗi của PoC; F07 R2 cấm. |
| D | Như B nhưng thử lại nhiều lần (N ≥ 3) ở engine | Tỉ lệ thành công cao hơn khi model yếu | Claude đã tự thử lại nội bộ. Với lỗi tất định (schema không thoả, vendor từ chối), thử thêm chỉ đốt token và thời gian. |

## Quyết định
Chọn **B**:
1. Schema reviewer (và mọi `output_schema` của step `agent`) viết bằng zod trong `contracts`, xuất JSON Schema theo **tập con strict**. Validate workflow (02 §3.8) báo lỗi nếu schema ra khỏi tập con này.
2. Adapter phát `done.structured` chỉ từ kênh structured:
   - Claude: `result.structured_output`;
   - Codex: `JSON.parse` toàn bộ `finalResponse`.
3. Adapter Claude đặt `MAX_STRUCTURED_OUTPUT_RETRIES=2` trong env của process agent, bắt cả message `result` lỗi lẫn exception của `query()`. `error_max_structured_output_retries` → `error{code:'schema'}`.
4. Engine validate lại bằng zod. Coi là không hợp lệ khi: zod báo lỗi, `done` không có `structured`, hoặc `error.code = 'schema'`. Khi đó thử lại **1 lần** bằng resume phiên reviewer, kèm tối đa 5 lỗi validate. Vẫn lỗi → `failed: review_invalid`.
5. Codex 400 `invalid_json_schema` → `config_error`, không thử lại. `stream disconnected` trong lượt có `outputSchema` → `transient`, tối đa 1 lần thử lại.
6. Giữ R4: `fail` mà không có finding → thêm finding `major`.

## Hệ quả
- Một quy tắc dùng chung cho mọi provider. Fixture replay của S9 phải có các ca:
  - `success` không có `structured_output`;
  - `error_max_structured_output_retries`;
  - Codex 400;
  - Codex `stream disconnected`.
- Tác giả workflow mất khoá tuỳ chọn thật trong `output_schema`: phải ghi `T | null`. F06/F07 cần đổi theo (xem "Đề xuất đổi spec" trong ghi chú S3).
- `MAX_STRUCTURED_OUTPUT_RETRIES` là env nội bộ của CLI Claude, không có trong option typed. Nâng SDK phải chạy lại test contract (01 §3.3 đã yêu cầu ghim phiên bản).
- Thêm tối đa một lượt reviewer khi lỗi. Usage của lượt đó vẫn tính vào ngân sách (INV-09).
- Mất: khả năng dùng schema JSON tuỳ ý của vendor (ví dụ khoá tuỳ chọn trên Claude), đổi lấy hành vi giống nhau giữa hai vendor.
