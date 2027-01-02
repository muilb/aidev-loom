# ADR-049 — App desktop chạy trên Ubuntu, khác biệt theo hệ điều hành gom vào một chỗ
Trạng thái: proposed. Owner chốt hướng 2027-01-02 trong chat Claude Duet ("Đồng ý cả năm", năm điểm ở mục "Owner đã chốt"); chờ Owner duyệt câu chữ khi merge PR      Ngày: 2027-01-02

ADR này mở rộng phạm vi nền tảng của v1 (README P8, §4, Q0; 02 NFR-07). Nó bổ sung phần Linux cho [ADR-006](ADR-006-windows-process-git.md), [ADR-007](ADR-007-audit-hmac-key.md) và [ADR-008](ADR-008-e2e-playwright-electron.md) (E2E trước đây chỉ chạy trên Windows); mọi quyết định về Windows ở ba ADR đó giữ nguyên.
ADR chỉ chốt quyết định, chưa có code. Code bắt đầu sau khi `int/p3-board` đã vào `main`.

## Owner đã chốt
Câu đã hỏi, chép nguyên văn; Owner trả lời "Đồng ý cả năm" ngày 2027-01-02:

1. **Loại gói:** chỉ làm file `.deb`. Loại AppImage có thể tự tắt một lớp bảo vệ của app trên Ubuntu mới.
2. **Bản Ubuntu:** 24.04 và 26.04, máy Intel hoặc AMD 64-bit. Ai còn 22.04 thì phải nâng.
3. **Máy không có kho khoá:** app không cất khoá và chỉ cách cài kho. Trước khi cài, máy đó không ghi được nhật ký và không nối được trạm. Ubuntu bản desktop có sẵn kho khoá.
4. **Lệnh kiểm tra của project:** `checks.yaml` ghi được lệnh riêng cho Windows và Linux. File cũ vẫn chạy.
5. **Mức bảo vệ:** bằng Windows hiện nay, tăng thêm sau.

Cùng lần đó: macOS làm sau Ubuntu; chưa đăng ký tài khoản Apple.

## Bối cảnh
- App v1 chỉ hỗ trợ Windows 10/11 x64. Nhóm có người dùng Ubuntu. Trạm tin (F17) đã chạy trên Linux từ trước.
- P8 yêu cầu không khoá cửa nền tảng khác: phần đặc thù nằm trong `adapters/*`, `kernel` và `contracts` không gọi API riêng của Windows. Nhờ vậy lõi, workflow, giao diện và cấu trúc dữ liệu không phải đổi.
- Phần phải có bản Linux: tìm và chạy lệnh, dừng cây tiến trình, luật đường dẫn của guard, cất khoá, biến môi trường, đóng gói, khay và thông báo, CI.
- Bản dựng thử trên Ubuntu 24.04 đóng được gói, mở được app và chạy được session với AI giả. File `.deb` khoảng 354 MiB. Chưa thử với tài khoản Claude và Codex thật.

## Phương án

### A. Tổ chức khác biệt theo hệ điều hành
| Phương án | Được gì, mất gì |
|---|---|
| **A1. Một giao diện chung, mỗi hệ một bản cài, chọn một lần lúc khởi động** (chọn) | Đường Windows giữ nguyên và test cũ là bằng chứng; thêm macOS là thêm một bản cài. Mất: phải tách file trước khi viết phần Linux |
| A2. Thêm điều kiện theo hệ ở từng chỗ cần | Ít việc lúc đầu. Mỗi lần sửa phải nhớ mọi nhánh, và macOS lại thêm một nhánh ở mọi chỗ |
| A3. Nhánh code riêng cho Linux | Không đụng Windows. Hai bản lệch nhau dần |

### B. Loại gói
| Phương án | Được gì, mất gì |
|---|---|
| **B1. `.deb`** (chọn) | Cài bằng công cụ sẵn có; cài kèm được hồ sơ AppArmor, nên hộp cát của Electron luôn bật (01 §6.4). Mất: chỉ cho Ubuntu và hệ cùng họ; cài cần quyền quản trị |
| B2. AppImage | Một file, không cần cài. Trên Ubuntu mới, hộp cát của Electron có thể bị tắt khi mở, trái với 01 §6.4 |
| B3. Snap, Flatpak | Có kho phân phối. Giới hạn đọc thư mục, khó hợp với app chạy git và lệnh của project |

### C. Máy không có kho khoá
| Phương án | Được gì, mất gì |
|---|---|
| **C1. Không cất khoá, chỉ cách cài kho** (chọn) | Cùng luật F13 R4b với Windows. Mất: máy đó chưa chạy được session và chưa nối được trạm cho tới khi cài kho khoá |
| C2. Hỏi mật khẩu riêng mỗi lần mở app | Chạy được ngay. Thêm một mật khẩu phải nhớ và một cách cất khoá phải tự bảo trì |
| C3. Cất khoá mà không có kho khoá | Tiện nhất. Trái với ADR-007 |

### D. Lệnh theo hệ trong `checks.yaml`
| Phương án | Được gì, mất gì |
|---|---|
| **D1. Giá trị của `run`, `setup` là một chuỗi, hoặc một bảng theo hệ** (chọn) | Luật chung cho mọi lệnh, file cũ không đổi, thêm hệ mới là thêm một khoá. Mất: bản app cũ không đọc được dạng mới |
| D2. Mỗi hệ một file `checks.<hệ>.yaml` | File cũ không đổi. Nhóm phải giữ hai file khớp nhau |
| D3. Mỗi check khai `os:` và viết hai check | Không đổi kiểu của `run`. Workflow phải biết tên check của từng hệ |

## Quyết định
1. **Nền tảng:** Ubuntu 24.04 và 26.04, x64, bản desktop. Hệ Linux khác và Linux ARM không thuộc cam kết của v1. Gói duy nhất là `.deb`. Cập nhật bằng cách cài đè, như Windows.
2. **Tổ chức code (A1):**
   - Mỗi phần có khác biệt theo hệ có **một giao diện**, và mỗi hệ một file hoặc một bảng cài giao diện đó: `adapters/process`, luật đường dẫn của `guard`, bảng nền tảng của `apps/desktop` (tên file, nơi tìm Claude và Codex, loại gói), cách cất khoá ở main.
   - Hệ điều hành được hỏi **một lần** ở chỗ nối (`engine-host`, main); hàm bên trong nhận nó làm tham số, nên test của hai hệ chạy được trên cùng một máy khi không cần gọi hệ thống thật.
   - Task nào chạm một chỗ còn hỏi thẳng `process.platform` thì chuyển chỗ đó vào bảng. Không thêm chỗ mới; một luật lint giữ việc này (T-08-40).
   - Đường Windows không đổi hành vi; test Windows cũ không sửa kỳ vọng.
3. **Chạy lệnh trên Linux** (02 §6.3): tìm đường dẫn tuyệt đối theo `PATH` đã lọc; shell cố định là `/bin/sh -c`, không lấy theo `SHELL`.
4. **Dừng cây tiến trình** đạt cùng yêu cầu với Windows (NFR-05, AC-08-07), kể cả tiến trình con đã tách ra hoặc mất cha. Linux không có Job Object: engine tắt đột ngột thì tiến trình còn lại được dọn ở lần mở app sau, trước khi chạy session nào.
5. **Khoá** (F13 R4b): chỉ cất khi kho khoá của hệ điều hành giữ khoá. Không có kho, hoặc kho đang khoá, là `no_safe_storage`: tệp khoá giữ nguyên, dùng lại được kho thì chạy tiếp với khoá cũ. `active_key_lost` chỉ dùng khi kho dùng được mà khoá cũ không giải mã được.
6. **Guard** (02 §7.3): cùng chuỗi kiểm tra, cùng mức chắc chắn với Windows. Danh sách nhạy cảm và luật lệnh có phần riêng của Linux.
7. **Mức cô lập:** Mức A như Windows (README §9). Hộp cát của SDK trên Linux là việc sau, cần ADR riêng.
8. **`checks.yaml`** (D1, 02 §6.1): lệnh được chọn theo hệ **ngay khi đọc file**. Từ đó phần tin cậy, cache, chạy và hiển thị chỉ thấy lệnh của máy này, nên các phần đó không cần biết về hệ điều hành. Bộ đề xuất vẫn ghi dạng một chuỗi; dạng theo hệ chỉ khi người dùng chọn project dùng cả hai hệ.
9. **CI** (03 §5.1): cả bộ unit chạy thêm trên Ubuntu, lúc đầu chỉ báo, xanh ổn định thì thành bắt buộc. E2E đóng gói trên Ubuntu chạy ở PR vào `main`, như Windows.

## Hệ quả
- Được: nhóm dùng lẫn Windows và Ubuntu trên cùng một repo; macOS sau này dùng lại giao diện chung, lệnh theo hệ và phần lớn bản Linux.
- **Mất đi / chi phí:**
  - Mỗi thay đổi ở phần chạy lệnh, guard và đóng gói phải đúng trên hai hệ. PR vào `main` tốn thêm một lượt test và một lượt E2E.
  - Nhóm dùng dạng lệnh theo hệ thì mọi người phải cập nhật app; đặt `requires` ở `project.yaml` (02 §3.9b).
  - Người dùng Ubuntu không có kho khoá phải cài kho trước khi chạy session.
  - Ubuntu 22.04 không được hỗ trợ.
  - Có bản git thấp nhất, một con số chung cho hai hệ: không dưới 2.38 (app dùng `git merge-tree --write-tree`), không quá 2.43 (bản có sẵn của Ubuntu 24.04). Chốt ở T-10-78. Máy Windows có git cũ hơn số đó phải nâng git mới tạo được session (F10 R25).
- Chưa chốt: macOS (làm sau Ubuntu, ADR riêng); hộp cát cho lệnh của agent trên Linux (ADR riêng); dạng lệnh theo hệ cho guard `run` và `pr.create`.
