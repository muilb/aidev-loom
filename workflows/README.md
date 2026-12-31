# workflows/

Workflow built-in (YAML) + prompt mẫu (01 §3): `chat` (F04), `implement` (02 §3.1, workflow mẫu của Phase 2) và `implement-review` (F07, Phase 3). Prompt của bước `agent` và tiêu chí của bước `review` nằm trong `prompts/`, tính từ thư mục này (F05 R6). Bản cài đóng `*.yaml` và `prompts/**/*.md` (`apps/desktop/build/electron-builder.yml`).

`HIDDEN_BUILTIN_WORKFLOWS` ở `packages/engine-host/src/workflows.ts` là danh sách file tạm ẩn khỏi catalog; hiện rỗng (`implement` hiện lại từ T-06-36).

## Dùng `implement-review`

Như `implement`, thêm một model khác đọc lại thay đổi sau khi check xanh và trước khi bạn duyệt.

**Khi nào chọn:** máy có ít nhất hai họ model dùng được, ví dụ Codex và Claude, hoặc Claude Opus và Claude Sonnet. Chỉ có một thì dùng `implement`: app báo lý do lúc tạo session chứ không tự bỏ bước review.

**Reviewer là ai:** theo vai trò `reviewer` bạn đặt ở project hoặc Settings; chưa đặt thì thử lần lượt `codex`, `claude/opus`, `claude/sonnet`. Mục cùng họ model với bên viết code bị bỏ qua.

**Kết quả:**

| Reviewer thấy | App làm |
|---|---|
| Không có lỗi `critical` hay `major` | Sang bước chờ bạn duyệt; lỗi nhẹ hơn vẫn hiện ở tab **Kiểm tra** |
| Có lỗi `critical` hoặc `major` | Quay lại viết code kèm danh sách lỗi, tối đa 3 lần, mỗi lần chạy lại check |
| Hết lượt mà vẫn còn | Session dừng ở lỗi, không tạo PR. Bạn sửa tay, bỏ qua lỗi đó, hoặc tách session mới |

**Muốn đổi reviewer:** đổi vai trò `reviewer` ở Settings hoặc ở project.

**Muốn đổi phần khác:** sao workflow này về project (`.aidev/workflows/`, kèm ba file trong `prompts/`) rồi sửa:

- điều cần soi: `prompts/review-criteria.md`, phần này thêm vào chỉ dẫn có sẵn của app chứ không thay;
- mức chặn: thêm `threshold`, ví dụ `threshold: { max_critical: 0, max_major: 2 }`.
