# Chạy app sau proxy công ty: phân tích (T-12-63)

Ngày 2026-12-30. Mới phân tích, **chưa sửa code**; Owner đã chọn hướng, xem mục 4. Số dòng và tên hàm đọc ở `int/p3-board`.

## Tóm tắt

1. App chỉ đưa cho chương trình con một danh sách biến môi trường cho phép. Danh sách này **không có biến proxy**, nên Claude, Codex, `git`, `gh` đều nối thẳng, dù máy đã khai proxy.
2. Đã đo: thêm biến proxy vào thì cả bốn đi qua proxy ngay, không phải sửa gì khác.
3. Riêng Jev thì khác: engine tự gọi mạng và không đọc biến proxy, nên phải sửa code.
4. **Đề xuất: cách A**, cho qua một danh sách ngắn, chỉ tới bốn chương trình cần mạng. Khoảng 3 task.
5. Lệnh check và guard của repo: **không** nhận mặc định; project nào cần thì tự khai tên biến (F12 R3, đã có trong đặc tả nhưng chưa làm).

## 1. App lọc biến ở đâu, vì sao

**Luật:** 02 §5, nhắc lại ở F06 R3 (agent), 02 §6.3 (check), 02 §7.3 (guard). Chỉ các biến có tên trong danh sách mới được qua.

**Vì sao có luật:** máy lập trình viên thường có khoá của nhiều dịch vụ trong biến môi trường. Agent và lệnh của repo chạy được lệnh tuỳ ý, nên chỉ được thấy thứ chúng cần. Danh sách "cho phép" an toàn hơn danh sách "cấm", vì biến lạ mặc định bị bỏ.

**Trong code:** danh sách chung là `AGENT_ENV_BASE` (`contracts/src/agent-text.ts`). Mỗi chương trình có thêm vài biến riêng:

| Chương trình | Biến riêng được qua | Biến proxy | `NODE_EXTRA_CA_CERTS` | `ANTHROPIC_BASE_URL` |
|---|---|---|---|---|
| Claude | `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN` | mất | mất | mất |
| Codex | `OPENAI_API_KEY`, `CODEX_API_KEY`, `CODEX_HOME` | mất | không áp dụng | không áp dụng |
| `git` | `SSH_AUTH_SOCK`, `GIT_ASKPASS`, `SSH_ASKPASS`, chỉ ở lệnh ra mạng | mất | không áp dụng | không áp dụng |
| `gh`, gồm cả đọc PR | `GH_TOKEN`, `GITHUB_TOKEN`, `GH_ENTERPRISE_TOKEN`, `GH_HOST`, `GH_CONFIG_DIR` | mất | không áp dụng | không áp dụng |
| Check, guard | không có | mất | mất | mất |

"Biến proxy" là `HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY`.

Hai nơi engine tự gọi mạng, không qua chương trình con:
- **Jev:** dùng `fetch` có sẵn, không đọc biến proxy.
- **Trạm của nhóm:** nối thẳng trong mạng nội bộ, chứng chỉ đã ghim. Không nên đi qua proxy, nên giữ nguyên.

## 2. Tái hiện

**Cách đo:** một proxy giả trên máy, ghi lại yêu cầu rồi từ chối (502). Biến môi trường dựng bằng đúng hàm và danh sách của app. Đích là tên miền không tồn tại, khoá là chữ giả. Không có lượt gọi model nào.

| Chương trình | Với biến của app | Khi thêm biến proxy |
|---|---|---|
| `git` | Không qua proxy: `Could not resolve host` | Qua proxy: `CONNECT tunnel failed, response 502` |
| `gh` | Không qua proxy: `error connecting to …` | Qua proxy: `Bad Gateway` |
| Claude | Không qua proxy: `Can't reach the API server` | Qua proxy: `Couldn't connect through your proxy` |
| Codex | Không qua proxy: `Reconnecting... waiting for network` | Qua proxy; sau đó cũng lặp câu bên trái |
| Jev (`fetch` của engine) | Không qua proxy, kể cả khi engine có biến | |

**Chứng chỉ riêng** (Claude gọi một máy chủ HTTPS trên máy, chứng chỉ tự ký):
- Biến của app: Claude từ chối, và khuyên đặt `NODE_EXTRA_CA_CERTS`. Người dùng làm theo cũng vô ích, vì app bỏ biến đó.
- Cho biến đó qua: máy chủ nhận được yêu cầu.

**Codex còn gọi thêm** `github.com`, `api.github.com`, `chatgpt.com` lúc khởi động. Proxy của công ty phải cho cả các địa chỉ này. Ở lần đo không có proxy, Codex đã tự thử nối thẳng tới đó.

**Người dùng thấy gì** (đọc code và phân loại câu lỗi ở trên, chưa bấm thử trong app):

| Chỗ | App xử lý | Người dùng có hiểu không |
|---|---|---|
| Bước của Claude, mất proxy | Coi là lỗi tạm thời, thử lại hai lần (sau 10 và 30 giây) rồi dừng | Biết là mạng, không biết là do proxy |
| Bước của Claude, proxy từ chối | Coi là lỗi nội bộ, dừng ngay | Câu của Claude nói đúng proxy |
| Bước của Codex | Codex tự thử lại; sau 25 giây vẫn chưa dừng | Không, chỉ thấy chạy mãi |
| Đọc PR, mất proxy | "Không kết nối được tới GitHub." | Biết là mạng, không biết là do proxy |
| Đọc PR, proxy từ chối | Lỗi chung, vì `Bad Gateway` chưa có trong bảng phân loại | Không |
| Fetch base | "Fetch branch mặc định lỗi", base cũ vẫn dùng được | Một phần |

**Cách tạm hiện nay:** đặt `http.proxy` trong cấu hình git của người dùng thì `git` đi qua proxy (Máy mạnh đã đo ở T-16-60). Ba chương trình kia chưa có cách tạm nào được thử.

## 3. Các cách

### A. Cho qua một danh sách biến (đề xuất)

`HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY` tới Claude, Codex, `gh`, và lệnh ra mạng của `git`. `NODE_EXTRA_CA_CERTS` chỉ tới Claude.

- **Được:** máy đã khai biến thì app chạy được ngay, không phải cài đặt gì. Sửa ít: chỗ nhận biến riêng của từng chương trình đã có sẵn.
- **Mất:** máy chỉ khai proxy trong cài đặt của Windows, không khai biến, thì vẫn không chạy. Lệnh do agent chạy bên trong Claude và Codex có thể thấy các biến này.
- **Bắt buộc kèm theo:** địa chỉ proxy có thể chứa tên và mật khẩu, nên phải che phần đó ở mọi nơi app ghi chữ ra: log, transcript, câu lỗi, gói chẩn đoán.
- **Khoảng 3 task:** (1) sửa 02 §5, khai danh sách, che tài khoản trong địa chỉ; (2) nối vào bốn chương trình, test bằng proxy giả; (3) câu lỗi nói rõ proxy, và một dòng ở Settings cho biết app đang dùng proxy nào.

### B. Một mục "Mạng" trong Settings

Người dùng nhập địa chỉ proxy, danh sách bỏ qua và file chứng chỉ; app đặt biến cho bốn chương trình.

- **Được:** không cần biết biến môi trường; có chỗ đặt nút "Thử kết nối".
- **Mất:** thêm một nơi phải giữ đúng khi IT đổi proxy. Có mật khẩu thì phải cất như khoá.
- **Khoảng 5 task:** ba việc của A, cộng phần lưu và cất mật khẩu, cộng màn hình và nút thử.

### C. Cả hai

Mặc định theo biến của máy; Settings chỉ để ghi đè. Đủ nhất, khoảng 6 task, và phải nói rõ bên nào thắng.

**Vì sao chọn A trước:** nhỏ nhất, dùng được ngay, và B xây tiếp lên trên mà không phải bỏ gì. Chỉ làm B khi có người dùng thật không đặt được biến.

### Địa chỉ gateway (`ANTHROPIC_BASE_URL`): tách riêng

Biến này không chỉ đổi đường đi mà **đổi nơi nhận mã nguồn và khoá**. Nếu cho qua, đề xuất:
- Chỉ lấy từ biến của máy, không bao giờ từ file trong repo.
- Settings và màn session hiện rõ đang dùng gateway nào.
- Là một task riêng, làm sau A, đi cùng quyết định về Bedrock, Google Cloud và Foundry.

### Check và guard của repo

**Đề xuất: mặc định không nhận.** Đây là lệnh do repo đặt ra, và địa chỉ proxy có thể có mật khẩu. Nhưng lệnh cài gói trong check thì cần mạng, nên project cần có cách bật.

Cách bật đã có trong đặc tả: F12 R3 cho mỗi project khai **tên** biến được qua, không lưu giá trị. Phần này chưa làm (câu hỏi Q9 trong plan F12 còn mở). Khoảng 2 task.

### Jev

Phải đổi cách engine gọi mạng. Khoảng 1 task, làm sau A. Thư viện hay tuỳ chọn nào của Node dùng được trong Electron thì chưa kiểm.

## 4. Owner đã chọn (2026-12-30)

| | Câu hỏi | Đã chọn, theo đúng đề xuất |
|---|---|---|
| 1 | Làm cách nào trước? | A |
| 2 | Check và guard có nhận biến proxy không? | Không; project tự khai khi cần |
| 3 | Cho dùng `ANTHROPIC_BASE_URL` không? | Có, nhưng ở task riêng, luôn hiện trên màn hình |
| 4 | Có cần chạy trên máy chỉ khai proxy trong Windows không? | Để sau, chờ người dùng đầu tiên gặp |

## 5. Chưa kiểm

- Proxy công ty thật, proxy đòi đăng nhập kiểu Windows (NTLM, Kerberos), và file cấu hình tự động (PAC).
- Proxy cho qua: mới đo tới lúc proxy nhận yêu cầu rồi từ chối.
- Chứng chỉ công ty nằm trong kho của Windows: Claude, `git` và `gh` có tự đọc không.
- `HTTP_PROXY`, `NO_PROXY` chưa đo riêng từng biến.
