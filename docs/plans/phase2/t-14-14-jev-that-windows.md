# T-14-14: Jev thật trên máy Windows của Owner

> Chạy 2026-12-22 bởi phiên điều phối local ("Ra Soat") trên máy Owner. Mã: `int/p2-2a` @ `d0201ee3` (giao diện), `d0201ee3` + test
> mới (CLI). Khoá do Owner tự đặt trong biến môi trường tài khoản Windows (`TYPESAFE_API_KEY`, 107 ký tự); agent không nhập, không in,
> không ghi khoá. Không commit khoá, state hay log thật (Q6).

## Máy

Windows 10 Pro 10.0.19045, Node 22.20.0, Electron 45.6.1 (bản dev `apps/desktop`, `AIDEV_HOME` là thư mục tạm riêng, đã xoá sau khi chạy).

## 1. Giao diện: Settings › Jev (bản dev, `node build/build.ts && electron .`)

| Ca | Kết quả |
|---|---|
| Khoá thật (`TYPESAFE_API_KEY`) | **đạt**: "Khoá dùng được", đọc khoá từ `TYPESAFE_API_KEY`; Cài đặt: model ghim `jev-1.14.0`, profile TypeSafe trực tiếp |
| "Gửi câu hỏi thử" (câu có sẵn) với khoá thật | **đạt**: "Jev trả lời được: jev-1.14.0, 313 ms, 277 token vào"; bảng Lượng dùng vẫn 0 (đúng: lần thử không tính) |
| "Thử câu hỏi" thật (có / không, state tự soạn không chứa dữ liệu project) | **đạt**: "Tự quyết: yes", yes 0,99 / no 0,01, model `jev-1.14.0`, 293 ms, 290 token vào / 20 ra |
| Khoá sai: đổi "Tên biến môi trường chứa khoá" sang một biến chứa khoá sai, Lưu | **đạt**: trạng thái "Khoá sai", câu hướng dẫn sửa biến và mở lại app |
| "Gửi câu hỏi thử" với khoá sai | **đạt**: "Khoá thiếu hoặc bị từ chối. HTTP 401." kèm request id |

## 2. Tiêu chí thoát 5: workflow fixture của T-14-13 với khoá thật (CLI)

`apps/cli/test/decide.test.ts`, khối `T-14-14 thật` (chỉ chạy khi `AIDEV_REAL=1`; dùng `TYPESAFE_API_KEY` có sẵn trong môi trường; dừng
ngay nếu khoá ngắn hơn 20 ký tự). `aidev-cli run` trên engine thật (git, DB, lõi, `service-decisions`), agent là provider giả, adapter
Jev thật gọi mạng thật; `fetch` chỉ được bọc để đếm request.

```
cd apps/cli
AIDEV_REAL=1 npx vitest run test/decide.test.ts -t "T-14-14" --pool=threads --maxWorkers=1
```

| Bước | Kết quả |
|---|---|
| Khoá thật, `triage`, yêu cầu chỉ sửa tài liệu | **đạt**: `decide` → nguồn `jev`, nhãn `docs`, chạy đúng `do-docs`, bản ghi `model = jev-1.14.0`, đúng 1 request tới `api.typesafe.ai` |
| Khoá sai | **đạt**: 401 thật sau đúng 1 request; nguồn `default`, cause `error`, đi nhánh dự phòng `do-feature` |
| `decisions.shadow: on` | **đạt**: Jev thật được hỏi (1 request) và trả `docs`, bản ghi có model ghim; session đi theo `on_uncertain` (`do-feature`, cause `shadow`) |
| Tắt Jev cho project | **đạt**: cause `disabled`, 0 request |
| Bật lại, bỏ khoá | **đạt**: lỗi `auth` không có HTTP status, 0 request |

Lần chạy đầu do Owner dán khoá bằng Ctrl+V vào `Read-Host -AsSecureString` chỉ nhận 1 ký tự (khoá sai → `waiting`); test đã thêm phép
kiểm độ dài khoá và in nguồn / lỗi / status của quyết định khi không xong.
