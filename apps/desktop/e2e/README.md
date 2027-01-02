# E2E bản đóng gói (Playwright `_electron`)

Chạy trên bản đóng gói E2E (`pack:dir:e2e`, ADR-008):

```powershell
pnpm --filter @aidev/desktop run pack:dir:e2e
pnpm --filter @aidev/desktop run e2e
```

## `implement` với `gh` giả — T-06-41 (`implement.e2e.ts`)

Không mạng (plan F10 Q8): remote là repo bare cục bộ, `gh` là script giả do test sinh vào thư mục tạm. Bản E2E nhận hai
biến env, **chỉ đọc khi hằng build `__AIDEV_E2E__` bật** (engine-host `src/e2e-deps.ts`; bản phát hành không chứa tên biến,
`test/bundle-release.test.ts` kiểm):

- `AIDEV_E2E_FAKE_SCRIPT`: đường dẫn tuyệt đối file kịch bản provider giả `aidev/fake-script@1` (cùng định dạng
  `aidev-cli --fake-script`, engine-host `src/fake-script.ts`);
- `AIDEV_E2E_GH`: đường dẫn tuyệt đối của `gh` giả (`.cmd` trên Windows), thay cho `gh` tìm theo PATH.

Giá trị sai (tương đối, thiếu file, YAML lỗi) → engine báo `fatal` lúc khởi động.

## Cấu hình nhóm và khoá Jev — T-12-42 (`team-config.e2e.ts`, `jev-key.e2e.ts`)

- `team-config.e2e.ts`: đồng đội đẩy commit đổi lệnh check lên remote bare → Fetch lại → tin cậy lại (AC-12-25, INV-21);
  `restrict.decisions: deny` ở bản nhóm → ô Jev khoá (AC-12-26).
- `jev-key.e2e.ts`: workflow có bước `decide`, Jev là máy chủ HTTP giả trong process test, khoá giả qua env; quét
  `<AIDEV_HOME>`, gói chẩn đoán và env của process bước check (AC-12-17). Bản E2E nhận thêm biến
  `AIDEV_E2E_JEV_URL` (`http://127.0.0.1:<cổng>`, chỉ loopback): adapter Jev thật gửi request tới đó thay cho host của
  profile. Cũng chỉ đọc khi `__AIDEV_E2E__` bật, tên biến nằm trong `E2E_MARKERS`.

Máy chủ Jev giả ở `fake-jev.ts` (dùng chung với T-03-24): test truyền khoá đúng và hàm trả lời theo câu hỏi.

Phần dùng chung (khởi động exe, gọi API, repo có remote bare) ở `packaged.ts`. App mở cửa sổ phóng to (F16 R30): cần cỡ cố định
thì dùng `setWindowSize` / `useWideLayout`, đừng gọi thẳng `setContentSize`.

## Nhật ký khi Override policy — AC-13-04 (`audit-policy-override.e2e.ts`)

Agent giả thêm `npm.cmd` nên bước `policy` luôn dừng chờ người. Test Override một session, Từ chối session kia trên thẻ, rồi
kiểm màn Audit chỉ có đúng lần Override kèm lý do.

## Thẻ quyết định và dòng Memory — T-03-24 (`session-decision-memory.e2e.ts`)

- Thẻ quyết định (AC-03-09): workflow của project có hai bước `decide`, Jev giả trả số cố định; giao diện phải hiện đúng số
  đó, cùng ngưỡng và nguồn của `decisions.list`.
- Dòng Memory (AC-03-13, phần Phase 2): kho memory trong repo thử, engine chọn 2 mục; agent giả tự mở đọc 1 mục nhờ khoá
  `reads` của kịch bản `aidev/fake-script@1` (danh sách đường dẫn, mỗi file thành một lần gọi tool `Read`).

## Câu trả lời hiện dần — T-04-34 (`partial-text.e2e.ts`)

Khoá `partial` của kịch bản `aidev/fake-script@1` là danh sách mẩu chữ dở; phần tử `{wait: <đường dẫn tuyệt đối>}` dừng lượt
ở đó tới khi test tạo file ấy ("cổng"). Nhờ vậy test giữ được trạng thái "đang viết dở" bao lâu cũng được, không chờ theo giờ.

## Bề rộng nội dung — T-16-49 (`content-width.e2e.ts`)

Đo bằng DOM, không so ảnh (AC-16-28): mỗi màn của bảng F16 R31 ở cửa sổ 1 280, 1 920, 2 560 px; các nhóm của Settings ở khung
chính 1 200 và 1 199 px, VI và JA. Thêm màn mới vào bảng R31 thì thêm một lần đo ở đây.

## Kết quả PR khi app không tạo được PR — T-10-29 (`pr-compare.e2e.ts`)

Lệnh tạo PR của project (`.aidev/project.yaml`) chạy lỗi: branch vẫn lên remote, "Chi tiết" có link, hai nút sao chép, lý do và phần cuối stderr
(AC-10-21). Ảnh sáng và tối, VI / JA chỉ để xem ở artifact `e2e-screens`.

## Bảng việc nhóm, mức 0 — T-17-33 (`team-board.e2e.ts`)

Trạm thật chạy bằng dòng lệnh của người giữ trạm, ở một tiến trình riêng (`station.ts`): không import `apps/station` (01 §3.1). Cổng do
hệ điều hành chọn, chỉ nghe ở 127.0.0.1, dữ liệu trong thư mục tạm. App cất khoá máy bằng `safeStorage` thật.

Một ca đi hết đường của người dùng: `Ctrl+6` khi chưa nối, đọc và xác nhận dấu, mã mời, ghép project, mở sprint, thêm và nhận thẻ, mở lại
app, "Bắt đầu", duyệt, "Chờ review" kèm link PR.

Các bước dùng chung (nối trạm, ghép project, mở sprint, thêm và nhận thẻ) ở `board-app.ts`.

## Bảng việc nhóm, mức 1 — T-17-43 (`team-board-auto.e2e.ts`)

Máy tự lấy thẻ đã nhận (AC-17-02, 08, 09). Bước `code` của agent giả chờ một file cổng (`wait` trong kịch bản), nên test biết chắc session
nào đang chạy mà không phải canh giờ: ba thẻ chạy lần lượt tới bước duyệt, tạm dừng còn sau khi mở lại app, "Dừng hết" trong 10 giây.

Ảnh chuẩn của màn Bảng việc và Settings › Trạm ở `team-board-shots.e2e.ts`: VI và JA, cửa sổ 1280×800 và 1920×1080.
Cùng file, ở 1280×800: màn Đóng sprint phần Bài học và tab "Ghi nhớ tạm" của màn Memory, có sẵn ba ghi nhớ (T-17-102, T-15-39).

## Soạn workflow của tôi — T-05-33 (`workflows-edit.e2e.ts`)

Nhân bản `implement`, thêm bước `lint`, lưu rồi chạy tới bước duyệt bằng agent giả (AC-05-01); xuất YAML, không ghi vào repo và không đè file đã
có (AC-05-07); sửa file bằng chương trình khác khi chưa sửa và khi đang sửa dở, thời hạn 2 giây (AC-05-13). Hộp chọn thư mục của hệ điều hành được
thay bằng câu trả lời có sẵn. Mở file prompt đang có trên đĩa: chỉ ghi đè đúng bản đã mở, workflow khác đang dùng thì mang chữ sang tên khác
(T-05-38). Ảnh chuẩn VI / JA: màn soạn có lỗi, chạy thử, hỏi khi file đổi.

## Bắt đầu session từ một PR — T-10-62 (`start-from-pr.e2e.ts`)

`gh` giả trả một PR đang mở theo khuôn GraphQL của GitHub; `origin` ghi link GitHub nhưng git đi về remote bare trên máy. Chọn PR, bỏ một bình
luận, đồng ý chạy `check`; PR có commit mới ngay trước lúc bấm thì phải xem và đồng ý lại; review xong hiện nhận xét ở tab Kiểm tra; "Chạy lại"
mở đúng PR đó. Không có ảnh chuẩn.

## "Nhờ AI review" từ thẻ — T-10-62 (`team-board-ask-ai.e2e.ts`)

Trạm thật và `gh` giả: thẻ có link PR và một bình luận, bấm nút trên thẻ thì hộp Session mới có đủ PR, nội dung thẻ và bình luận; session xong
mà thẻ trên trạm không đổi (AC-17-62). Không có ảnh chuẩn.

## Đăng nhận xét lên PR và phía người viết — T-10-66 (`pr-review-post.e2e.ts`)

Đủ một vòng với `gh` giả: `implement` mở PR, một session khác review PR đó, xem trước rồi đăng một nhận xét; nhận xét thứ hai GitHub đã nhận
nhưng app mất câu trả lời, "Kiểm tra lại" tìm thấy và không đăng thêm; người viết thấy góp ý có nhãn "AI", không chọn sẵn, chọn rồi giao sửa
(AC-10-56, 57, 58, 61). Không gọi GitHub. Không có ảnh chuẩn.

## Lập sprint — T-17-81 (`sprint-plan.e2e.ts`)

Từ soạn kế hoạch tới "Sẵn sàng" (AC-17-46, 49, 50): chọn tám thẻ, gán người và cỡ một lần, đổi thứ tự, mở lại app thì còn nguyên, đưa đi mở
một sprint, thẻ thứ chín thêm vào sprint đang mở. Mất mạng và hai người cùng lập thì ở `apps/station/test/two-apps/plan*.test.ts`.

## Ảnh chụp 6 màn VI/JA — AC-16-10 (`phase1-exit.e2e.ts`, T-16-14)

6 màn Phase 1 (F16 §3, R2): Sessions · Workflows · Projects · Memory · Audit · Settings, mỗi màn ở VI và JA,
cửa sổ 1280×800 (`data-layout=wide`), `--force-device-scale-factor=1`.

Mỗi màn chỉ được chụp khi đã nạp xong (không còn "Đang tải…" / 「読み込み中…」 trên màn hình).

Mỗi lần chạy, test:

1. ghi 12 ảnh vào `apps/desktop/test-results/screens/<vi|ja>/<n>-<màn>.png` — CI upload thành artifact **`e2e-screens`**
   (kể cả khi xanh) để xem khi demo;
2. kiểm bằng DOM: không có phần tử chữ nào bị cắt (`overflow: hidden/clip` mà nội dung rộng / cao hơn khung, gồm cả
   `text-overflow: ellipsis`) hay lấn ra ngoài cửa sổ — kiểm này chạy ở mọi máy;
3. so với ảnh chuẩn `e2e/__screenshots__/phase1-exit.e2e.ts/<vi|ja>-<màn>.png` bằng `toHaveScreenshot` — **chỉ trên CI**
   (`CI=true`) hoặc khi đặt `AIDEV_E2E_SHOTS=compare`. Font / ClearType của máy dev khác runner nên máy dev mặc định
   không so ảnh. Khi lệch, ảnh `-actual` / `-diff` nằm trong artifact `e2e-artifacts`.

Ngưỡng (`playwright.config.ts`): `threshold: 0.2` (độ lệch màu mỗi điểm ảnh, bỏ qua antialias) và
`maxDiffPixelRatio: 0.001` (≤ ~1 000 điểm ảnh khác trên 1 024 000). Vùng đổi theo lần chạy được che: phần tử `<time>`
và phần tử có thuộc tính `data-volatile`. Riêng giờ fetch ở thanh trạng thái thì `shot` ẩn hẳn, vì chữ dài ngắn khác nhau theo lúc chụp.

### Ảnh chuẩn của màn / hộp thoại khác (`shots.ts`)

`shots.ts` gom cách chụp trên cho các E2E khác: `setLanguage` đổi VI / JA, `shot(win, lang, name)` ghi
`test-results/screens/<file test>/<lang>-<name>.png` và trên CI so với `e2e/__screenshots__/<file test>/<lang>-<name>.png`.
Test dùng `shot` phải khởi động app với `SHOT_ARGS` và gắn tag `SHOTS_TAG` (`@AC-16-10`): lệnh sinh ảnh lọc
`--grep AC-16-10`, tag giúp test đó cũng được chạy. Đang dùng: `new-session.e2e.ts` (T-02-12), `session-view.e2e.ts` (T-03-23).

### Cập nhật ảnh chuẩn (khi đổi giao diện / chữ có chủ đích)

Ảnh chuẩn **chỉ sinh trên runner `windows-latest`**, không sinh ở máy dev:

1. GitHub › Actions › workflow **e2e** › *Run workflow*, chọn nhánh của PR, tick **update_screenshots**.
   Hoặc: `gh workflow run e2e.yml --ref <nhánh> -f update_screenshots=true`.
2. Job sinh lại ảnh (`pnpm --filter @aidev/desktop run e2e:update-screenshots`) rồi upload artifact
   **`e2e-screenshot-baselines`**.
3. Tải artifact, chép các PNG vào `apps/desktop/e2e/__screenshots__/<file test>/` (ghi đè), **xem từng ảnh**
   (không chữ tràn / cắt, JA không ra ô vuông), rồi commit vào PR.
   Hoặc: `gh run download <run-id> -n e2e-screenshot-baselines -D apps/desktop/e2e/__screenshots__`.

## Đính kèm — T-18-13 (`attachments.e2e.ts`)

Dùng clipboard thật của máy và đường kéo thả của Chromium (CDP `Input.dispatchDragEvent`), nên đừng chép dán gì trong lúc test chạy.
Khoá `record` của kịch bản `aidev/fake-script@1` (đường dẫn tuyệt đối) nhận mỗi lượt một dòng JSON `{stepId, attempt, prompt, images}`:
đúng prompt và ảnh provider giả nhận được.

## Nhập kit YAML — T-05-57 (`workflow-kit.e2e.ts`)

Kit sinh trong thư mục tạm có đủ ca của AC-05-25 đến AC-05-27: file hỏng, trùng workflow có sẵn của app, đuôi `.yml`, thư mục con. Đi từ bảng kiểm tới
lúc một workflow chạy được, còn các workflow khác vẫn bị từ chối (INV-21). Kit đặt trong `.aidev/workflows/` (AC-05-29) kiểm ở `engine-host/test/workflow-kit.test.ts`.

## Kit lệnh và skill đi qua AI — T-05-57 (`workflow-kit-ai.e2e.ts`)

Một chat đi qua ba lần mở app trên cùng thư mục dữ liệu (AC-05-30 đến AC-05-32): nhờ AI đọc kit và nhận danh sách; soạn, lưu một mục; kit đổi lúc app tắt.
Agent theo kịch bản chỉ có một câu trả lời cho mỗi lần mở app, nên mỗi lần mở đổi sang câu trả lời kế tiếp.
