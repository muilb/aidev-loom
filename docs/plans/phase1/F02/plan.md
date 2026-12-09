# F02 — Session mới: plan Phase 1 (bản nháp)

Phase 1 tối thiểu: chat. AC Phase 1: AC-02-04, 06, 07, 08, 09, 11 ([ac-scope](../ac-scope.md#f02--session-mới-phase-1-tối-thiểu-chat)).

## 1. Module chạm tới

| Module | Việc |
|---|---|
| `contracts/validate-session-input.ts` | `validateSessionInput(workflow, {request, params})` thuần, dùng chung UI + engine + CLI; key lạ → `invalid_input` |
| `kernel/workflow-catalog/` | nạp workflow built-in (`workflows/*.yaml`, parse bằng schema `contracts/workflow.ts`); `workflow.list / get / preview` (Phase 1 chỉ nguồn built-in; preview = bước + agent đã resolve + mức cô lập) |
| `apps/ui/src/dialogs/new-session/` | hộp thoại: ô yêu cầu, danh sách workflow (lọc), project, Xem trước, `Enter` (chat) / `Ctrl+Enter`, tiêu đề mặc định, lịch sử `↑` 50 mục (lưu cục bộ), mặc định workflow dùng lần trước theo project |

## 2. Test
- Dùng chung một bộ case cho `validateSessionInput` ở unit contracts và ở `aidev-cli` (AC-02-08).
- `workflow.preview` vs snapshot của session vừa tạo (AC-02-06): cùng đầu vào → cùng `agents_json`.
- UI: bàn phím toàn hộp thoại (AC-02-11), ẩn ô yêu cầu khi `input.request: none` (AC-02-04, với workflow test).

## 3. Rủi ro
Workflow test (`input.request: none`) chỉ nằm trong fixture test, không vào danh sách built-in của bản phát hành.
