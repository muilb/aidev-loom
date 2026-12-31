# workflows/

Workflow built-in (YAML) + prompt mẫu (01 §3): `chat` (F04), `implement` (02 §3.1, workflow mẫu của Phase 2), `implement-review` (F07, Phase 3) và `review-pr` (F10 R17–R20, Phase 3). Prompt của bước `agent` và tiêu chí của bước `review` nằm trong `prompts/`, tính từ thư mục này (F05 R6). Bản cài đóng `*.yaml` và `prompts/**/*.md` (`apps/desktop/build/electron-builder.yml`).

`HIDDEN_BUILTIN_WORKFLOWS` ở `packages/engine-host/src/workflows.ts` là danh sách file tạm ẩn khỏi catalog; hiện có `review-pr.yaml`, ẩn tới khi hộp Session mới chọn được PR (T-10-59).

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

## Dùng `review-pr`

> **Chưa dùng được.** Workflow này còn ẩn, chờ hộp chọn PR ở Session mới (T-10-59). Phần dưới mô tả cách dùng khi đã mở.

Một model đọc phần thay đổi của một PR đang mở rồi nêu nhận xét theo file và dòng. Workflow này chỉ đọc: không sửa code, không commit, không đẩy, không đăng gì lên PR.

**Cách chạy:** ở hộp Session mới, chọn "Bắt đầu từ" một PR đang mở của repo, hoặc bấm "Nhờ AI review" trên thẻ đang chờ review. App soạn một file chữ từ PR (tiêu đề, mô tả, góp ý đã có, và nội dung thẻ nếu có) rồi gửi kèm yêu cầu; bạn xem đúng chữ sẽ gửi và bỏ chọn được từng mục trước khi bấm Bắt đầu.

**Hiện chỉ dùng Claude.** Review PR đang mở tạm chưa dùng được Codex: mục Codex trong chuỗi của vai trò `reviewer` bị bỏ qua và Xem trước ghi rõ lý do. Chuỗi chỉ có Codex thì không tạo được session. Các session khác không đổi.

**Kết quả:**

| AI thấy | App hiện |
|---|---|
| Không có lỗi | "AI không thấy lỗi". Đây không phải là duyệt PR |
| Có nhận xét | Số nhận xét theo mức, xem theo file và dòng, có nút "Sao chép Markdown" |
| PR quá lớn | Phần nào AI chưa xem |

PR có commit mới sau lúc bắt đầu thì session vẫn xem bản đã chốt, và màn session ghi "PR đã có commit mới".

**Cấu hình lấy ở đâu:** không bao giờ lấy từ PR đang được review. Workflow có sẵn và prompt của nó là bản đi kèm app. Phần của project trong `.aidev/` (workflow đã chép, prompt, vai trò, check) là bản ở branch base của project.

**Chép và sửa:** sao `review-pr.yaml` và `prompts/review-pr.md` về project (`.aidev/workflows/`, giữ nguyên thư mục `prompts/`), đổi `id`, rồi sửa:

- điều cần soi: `prompts/review-pr.md`, phần này thêm vào chỉ dẫn có sẵn của app chứ không thay;
- reviewer: đổi vai trò `reviewer` ở Settings hoặc ở project, hoặc khai `reviewers` ngay trong bước;
- thêm bước: thêm một bước `agent` với `profile: read-only`, ví dụ để tóm tắt PR trước khi review.

Workflow dùng được với một PR khi nó chạy trong worktree, có nhận yêu cầu, và không có bước ghi file, `git.commit`, `git.pr`, `fanout` hay `loop: input`. Workflow khác vẫn hiện nhưng bị khoá kèm lý do. Có bước `check` thì app hỏi bạn trước, vì bước đó chạy code của PR trên máy bạn; PR từ bản fork thì không chọn được workflow có `check`.
