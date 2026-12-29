# ADR-019 — Trạm tin nhóm tự chạy, giữ bảng việc chung
Trạng thái: proposed (Owner chọn hướng 2026-12-27 trong chat Claude Duet: nhóm tự chạy trạm tin, nhận việc một lần cho sprint, làm ở đầu Phase 3; chốt PR mới khi sửa sau review và chứng chỉ do trạm tự tạo ngày 2026-12-29; accepted khi Owner duyệt và merge PR)      Ngày: 2026-12-29

Đổi phạm vi v1: README §4 đang để nhiều người dùng và server trung tâm ở ngoài phạm vi, muốn có thì qua ADR. Đây là ADR đó.
Hành vi chi tiết ở [F17](../v2/features/F17-team-board/spec.md). ADR này chỉ chốt quyết định, chưa có code.

## Bối cảnh
- Nhóm muốn cùng làm trên một bảng việc kiểu Scrum, và máy của từng người tự chạy các việc đã nhận.
- Kiến trúc hiện tại có ba điều phải giữ: engine không mở cổng mạng (01 §2), chỉ người dùng mới duyệt được (INV-10), lệnh và workflow phải được tin cậy trên từng máy (INV-21).
- Lõi có trần 9 000 dòng (ADR-017), nhiều package dịch vụ đã trên 90 % trần (biên bản Phase 2 §2). Phần mới phải nằm ở package riêng.
- `adapter-store` chỉ phụ thuộc `contracts` và `better-sqlite3`, mở DB được với bộ migration riêng. Hàm che secret `redactSecrets` nằm ở `contracts`. Vậy trạm dùng lại được cả hai mà không kéo theo lõi.

## Phương án
1. **Trạm nhỏ tự viết, nằm cùng repo** (chọn).
   - Ưu: dùng chung định nghĩa dữ liệu và luật chuyển trạng thái với app, dùng lại SQLite đã có.
   - Nhược: phải tự làm đăng nhập, sao lưu và bản cài.
2. **PocketBase.**
   - Ưu: có sẵn đăng nhập, đẩy tin và sao lưu.
   - Nhược: tài liệu của họ chưa khuyên dùng cho hệ thống quan trọng trước bản 1.0; luật chuyển trạng thái phải viết lại lần thứ hai ở trong đó.
3. **NATS.**
   - Ưu: chuyển tin tốt.
   - Nhược: không có sẵn bảng việc và luật, vẫn phải tự làm phần chính.
4. **GitHub Projects.**
   - Ưu: ít việc nhất.
   - Nhược: tin tới chậm và buộc nhóm dùng GitHub.
5. **Mở cổng mạng trên app của một người để làm trạm.**
   - Ưu: không cần dịch vụ riêng.
   - Nhược: trái với quy tắc engine không mở cổng; máy đó tắt thì cả nhóm dừng.

## Quyết định
Chọn **phương án 1**.

### 1. Trạm làm gì và không làm gì
- Trạm giữ bảng việc, kiểm luật chuyển trạng thái, cho đúng một máy giữ mỗi thẻ, và báo thay đổi cho các app.
- Trạm **không chạy AI**, không gọi Claude hay Codex, không cần tài khoản AI.
- Trạm không có mã nguồn, nội dung thay đổi, hội thoại với agent hay thông tin đăng nhập của ai.
- Trạm không ra lệnh cho máy nào. App tự hỏi việc và tự quyết theo mức mà người dùng đã đặt trên máy mình.
- Không nối trạm thì app dùng một mình như cũ.

### 2. Đặt ở đâu trong repo

| Phần | Nơi đặt | Trách nhiệm |
|---|---|---|
| Dữ liệu thẻ, trạng thái, luật chuyển | `packages/contracts` | Hàm thuần, app và trạm cùng dùng |
| Trạm | `apps/station` (mới) | Nhận lệnh, lưu, đẩy thay đổi, mã mời, chứng chỉ, sao lưu |
| Phần nối trong engine | `packages/services/board` (mới, `@aidev/service-board`) | Nối trạm, bản sao để xem, hàng chờ gửi, tự lấy thẻ |
| Màn hình | `apps/ui` | Bảng việc, chi tiết thẻ, Settings › Trạm |

- `apps/station` chỉ import `contracts` và `adapter-store`: không lõi, không package dịch vụ, không provider, không SDK AI. Có luật dependency-cruiser trong PR tạo nó.
- `service-board` chỉ import `contracts` và API công khai của lõi, không package dịch vụ nào khác. Cổng tạo session, tin cậy và danh sách provider đi qua port do `engine-host` nối.
- Cả hai ở **mức rủi ro 2** (03 §11.2).
- Trần dòng dự kiến: trạm 1 500, `service-board` 1 200. Đây là ước lượng; con số chính thức chốt khi Owner duyệt plan F17 và ghi vào `size-check` ở PR tạo từng package.

### 3. Kết nối
- App luôn là bên gọi ra trạm, qua HTTPS. Lệnh gửi bằng yêu cầu thường; thay đổi nhận qua một kết nối app giữ mở. Engine vẫn không mở cổng nào.
- Mỗi thay đổi có số thứ tự tăng dần trong project. App nối lại thì xin tiếp từ số cuối đã có.
- Mỗi lệnh có mã riêng để gửi lại không bị làm hai lần, và số bản của thẻ để phát hiện hai người cùng sửa.
- **Chứng chỉ do trạm tự tạo** lúc cài. Mỗi máy xác nhận dấu nhận dạng một lần, rồi chỉ nối với đúng chứng chỉ đó (F17 R2, R2b). Không dùng danh sách chứng chỉ tin cậy của Windows, nên không phải cài gì vào máy và không cần công ty cấp chứng chỉ.

### 4. Đăng nhập
- Người giữ trạm tạo mã mời dùng một lần, hết hạn sau 24 giờ. App đổi mã lấy khoá riêng cho máy đó.
- Trạm chỉ lưu bản băm của khoá. Trên máy người dùng, main cất khoá bằng `safeStorage` và chuyển cho engine lúc khởi động, như khoá audit (ADR-007).
- Thu hồi được từng máy.

### 5. Sửa sau review
Mỗi lần "Cần sửa" là một session mới tách từ commit cuối của session trước và **một PR mới**. App hiện chỉ đẩy lên branch mới của từng session (F10 R5, R7) và đã có cách tách session (F10 R8), nên phần git không đổi. Sửa tiếp trên PR cũ gọn hơn cho người review nhưng phải đổi quy tắc đẩy code; không chọn ở bản này.

### 6. Bất biến và event mới
- **INV-22, INV-23, INV-24** (02 §15): chỉ chạy đúng nội dung đã nhận trên chính máy này; chỉ gửi trường đã khai báo và đã che secret; mỗi thẻ tối đa một máy giữ.
- Bốn event audit `board_*` (F13 R1), để biết session nào do máy tự lấy từ thẻ.

### 7. Thứ tự làm dự kiến
Để Owner thấy cỡ việc; mã task và phạm vi từng PR chốt ở `plan.md` và `tasks.md` của F17, sau khi spec được duyệt.

1. Dữ liệu thẻ, trạng thái, hàm kiểm chuyển trong `contracts`.
2. Khung trạm: chạy, lưu, lịch sử, giữ thẻ.
3. Trạm: mã mời, khoá máy, chứng chỉ. Trạm: đẩy thay đổi, nối lại, lệch phiên bản.
4. Engine: nối trạm, bản sao, hàng chờ gửi. Song song: màn Bảng việc với dữ liệu giả.
5. Chi tiết thẻ, sprint, Settings › Trạm.
6. Mức 0: bắt đầu, tiến độ, link PR, review. Xong bước này là dùng được bằng tay.
7. Sửa sau review; mức 1 và các nút dừng.
8. Bản cài trạm cho Windows và Linux, sao lưu, khôi phục.
9. Thử hai người, hai máy (AC-17-01).

## Hệ quả
- Được: nhóm thấy ai đang làm gì, hai người không làm trùng việc, và máy tự chạy việc đã nhận.
- Cái mất đi: có thêm một dịch vụ phải trông, sao lưu và cập nhật cùng app. Người giữ trạm chịu trách nhiệm máy đặt trạm và ai vào được máy đó.
- Trạm tắt → cả nhóm không lấy được việc mới; session đang chạy và session không từ thẻ không bị ảnh hưởng.
- App và trạm phải cùng hiểu một phiên bản kết nối. Lệch → app báo cần cập nhật và chỉ cho xem.
- Node không có sẵn hàm tạo chứng chỉ (chỉ đọc được, kiểm trên Node 22). Plan phải chọn cách tạo; nếu thêm thư viện thì là PR riêng như mọi dependency (03 §11.7).
- Trạm là phần đầu tiên chạy cả trên Linux: CI phải chạy test của trạm trên ubuntu (03 §5.1). App vẫn chỉ hỗ trợ Windows.
- Spec sửa cùng PR với ADR này: README §3, §4, §5; 01 §1, §2, §3, §3.1, §3.2, §5.1, §6.1, §6.5; 02 §3.9, §10.1, §11, §12, §13, §15, §16; 03 §5.1, §11.2; F12, F13, F16. Đề xuất tính tất cả là **một** change request của Phase 3 (03 §6).
- `trace-check` chỉ đòi test cho INV-22 tới INV-24 khi kế hoạch Phase 3 thêm chúng vào 03 §2.
