# Thử tay ghi nhớ và bài học (F15 R34 – R41, F17 R50 – R52)

Thử với `gh` thật, PR thật và Claude thật. Phần tự động đã chạy với agent giả và lệnh tạo PR giả; bài này chỉ thử những gì bản giả không cho biết.

> **Chưa chạy lần nào. Chỉ chạy khi Owner đã chọn lúc:** bài này tốn token thật và tạo PR thật.

| Phần | Thử gì | Tốn token | Cần `gh` thật |
|---|---|---|---|
| [A](#a-một-máy-không-trạm) | Một máy, không trạm | Bước A3 | Bước A9, A10 |
| [B](#b-hai-máy-một-trạm) | Hai máy, một trạm: ghi nhớ lên trạm, cùng xem và sửa | Bước B3 | Bước B3 |
| [C](#c-nhờ-ai-gom-nhóm) | Nhờ AI gom nhóm | Bước C3, C6 | Không |
| [D](#d-đóng-sprint-máy-khác-tạo-pr-thay) | Đóng sprint, máy khác tạo PR thay | Không | Bước D5, D6 |
| [E](#e-mất-mạng-giữa-chừng) | Mất mạng giữa chừng | Bước E1 | Bước E1, E5 |

**Bước tốn token** có dấu 💲: ba session ngắn (A3, B3, E1) và hai lượt gom nhóm (C3, C6). **Bước cần tài khoản GitHub thật** có dấu 🔑. Mọi bước khác không gọi AI và không đụng tới GitHub.

| Cần | |
|---|---|
| Máy | Phần A: một máy Windows. Phần B tới E: thêm một máy Windows cùng mạng, và trạm dựng như [phần C của F17](thu-tay-f17.md) |
| Người | **An** giữ trạm và đóng sprint. **Bình** tạo PR thay. Một người ngồi hai máy cũng được, nhưng trên trạm phải là hai thành viên |
| Tài khoản | GitHub và Claude của **Owner**, đăng nhập ở cả hai máy |
| Repo thử | Repo riêng tư `aidev-thu` ở [phần B của F17](thu-tay-f17.md#phần-b). Xoá rồi thì Owner làm lại bước B1 tới B3 ở đó |
| Bản app và trạm | Gói có đủ T-15-37, 39, 40, 41, 43, 44 và T-17-99 tới T-17-103. Ghi commit vào bảng kết quả |

**Cách đọc:** mỗi bước ghi việc phải làm, sau dấu → là điều phải thấy. Chữ **đậm** là chữ trên màn hình, bản tiếng Việt.

**Agent không** tự tạo repo, đăng nhập, bấm duyệt, bấm tạo PR hay bấm gộp thay Owner. Bước không đúng thì dừng ở đó và ghi lại như mục "Khi một bước không đúng" của [bản thử F17](thu-tay-f17.md).

**Không ghi và không commit:** tên thật, email, tên máy, địa chỉ mạng, đường dẫn riêng, link của repo riêng tư, mã mời, khoá, ảnh màn hình, log.

**Cần soát lại trước khi chạy:** bài này viết khi một số màn chưa vào `int`. Chữ của T-15-43, T-15-44 và T-17-102 chép từ ảnh mẫu và bảng chữ đã gửi duyệt. Nút khác chữ mà đúng ý thì vẫn đi tiếp và ghi lại.

## A. Một máy, không trạm

Dùng máy của An, project `aidev-thu` **chưa ghép** với trạm nào. Project đã ghép từ trước thì bỏ ghép.

A1. Trên trang GitHub của `aidev-thu`, mở `.aidev/checks.yaml` ở nhánh `main`, thêm một dòng vào cuối mục `checks` rồi lưu:

```yaml
  hong: { run: "node khong-co.js", timeout: 60 }
```

Trong app, mở project, bấm **Fetch lại**, rồi **Xem và tin cậy**. Đọc các lệnh rồi tin cậy lại.
→ Project hiện đã tin cậy. Lệnh `hong` cố ý luôn lỗi, chỉ dùng ở bước A2.

A2. Vào **Workflows**, chọn một workflow có sẵn, bấm **Nhân bản**, thay toàn bộ nội dung bằng khối dưới rồi **Lưu**. Tạo một session bằng workflow này, yêu cầu ghi `Thử lần thất bại`.

```yaml
schema: aidev/workflow@1
id: thu-that-bai
title: Thử ghi nhớ thất bại
input: { request: required }
workspace: worktree
budget: { tokens: 100000 }
steps:
  - id: kiem-tra
    uses: check
    with: { checks: [hong] }
  - id: ghi-nho
    uses: agent
    timeout: 5
    on_fail: ignore
    with:
      role: assistant
      profile: none
      memory: off
      summary: session
      notes: true
      prompt: "Ghi lại điều đáng nhớ. Không có gì thì trả danh sách rỗng."
```

→ Session thất bại ở bước `kiem-tra`, không gọi AI. Màn **Memory**, tab **Ghi nhớ tạm**, có đúng một ghi nhớ ở nhóm **Thất bại**, ghi dừng ở bước nào và lý do, có nhãn thiếu **Vì sao** và **Lần sau làm gì**.

A3. 💲🔑 Tạo **Session mới** bằng workflow có sẵn **Thực hiện một thay đổi**, yêu cầu: `Thêm hàm tru(a, b) vào gia.js và test cho hàm đó`. Trước khi bắt đầu, xem công tắc **Ghi nhớ tạm sau khi xong**.
→ Công tắc đang bật. Duyệt tới khi session xong: có PR, và dải bước có thêm bước ghi nhớ ở cuối.

A4. Mở **Memory**, tab **Ghi nhớ tạm**.
→ Có thêm từ 0 tới 3 ghi nhớ, nguồn là session vừa chạy. 0 ghi nhớ cũng đúng, khi AI thấy không có gì đáng ghi. Ghi lại số ghi nhớ, và bạn thấy bao nhiêu cái đáng giữ.

A5. Mở ghi nhớ thất bại của bước A2, bấm **Sửa**. Điền **Chuyện gì** và **Vì sao**, để trống **Lần sau làm gì**, rồi **Lưu**.
→ Nhãn chỉ còn thiếu **Lần sau làm gì**.

A6. Bấm **Chọn bài học**, đánh dấu ghi nhớ đó và mọi ghi nhớ của bước A4, rồi bấm **Xem trước**.
→ Ghi nhớ thất bại nằm ở **Chưa vào PR được**, ghi đúng ô còn thiếu. Các ghi nhớ khác nằm ở **File sẽ vào PR**. Nhóm nào chưa chọn cái nào thì chỉ có dòng nhắc, không bị chặn.

A7. Bấm **Quay lại**, điền nốt **Lần sau làm gì** cho ghi nhớ thất bại. Bấm **Xem trước**.
→ Ghi nhớ đó chuyển sang **File sẽ vào PR**.
→ Mỗi bài học là một file trong `.aidev/memory/`. Có thêm một file là trang mục lục. Dòng cuối của bài học ghi **Chốt:**, tên bạn và ngày hôm nay, không có địa chỉ email.

A8. Đổi **Tóm tắt** của một bài học, bấm **Tạo PR sau**. Tắt hẳn app, mở lại, chọn lại các ghi nhớ đó rồi bấm **Xem trước**.
→ Chữ vừa đổi còn nguyên. Chưa có PR nào trên GitHub.

A9. 🔑 Bấm **Tạo PR**.
→ Hiện **Đã tạo PR bài học:** và link. Mở link: PR có **một** commit, chỉ đổi file trong `.aidev/memory/`, nội dung giống bản xem trước từng chữ. Branch tên `aidev/<tên của bạn>/memory-<số>`. Commit không có nhãn **Verified**.
→ Trong thư mục `aidev-thu` trên máy, chạy `git status --short`: không in gì mới.

A10. 🔑 Owner gộp PR đó trên GitHub. Trong app, **Fetch lại** project rồi mở **Memory**, tab **Mục trong kho**.
→ Có các bài học vừa gộp, không có lỗi kho memory.

A11. Ở tab **Ghi nhớ tạm**, chọn một ghi nhớ chưa dùng (không có thì chạy lại session của bước A2, bước này không tốn token), bấm **Bỏ**, rồi bấm **Lấy lại**.
→ Ghi nhớ sang phần **Đã bỏ**, màn ghi giữ 30 ngày, và lấy lại được nguyên chữ.

**Sai thì ghi thêm:** câu trên màn hình kèm mã trong ngoặc; PR có file nào ngoài `.aidev/memory/` không.

## B. Hai máy, một trạm

B1. Dựng trạm, nối hai máy và ghép `aidev-thu` như bước C5 tới C10 của [phần C, F17](thu-tay-f17.md). An mở một sprint tên `Sprint thử`.
→ Hai máy thấy cùng một bảng. Thanh trên có nút **Ghi nhớ**.

B2. An viết một thẻ cỡ **S**, cách làm **Agent làm**, người phụ trách là Bình, yêu cầu: `Thêm hàm nhan(a, b) vào gia.js và test cho hàm đó`. Đưa thẻ sang **Sẵn sàng**.
→ Bình thấy thẻ.

B3. 💲🔑 Bình nhận thẻ, chọn workflow **Thực hiện một thay đổi**, duyệt tới khi có PR.
→ Session xong, thẻ sang **Chờ review**.

B4. Ở máy **An**, mở **Bảng việc**, bấm **Ghi nhớ**. Chưa có ghi nhớ nào thì đợi một phút.
→ Có ghi nhớ của thẻ vừa làm, lấy từ đúng thẻ đó, không ai phải bấm gửi. AI không ghi gì thì danh sách trống; khi đó xem máy Bình, tab **Ghi nhớ tạm** cũng phải không có ghi nhớ mới. Máy Bình có ghi nhớ mà trạm không có thì ghi lại câu lý do cạnh ghi nhớ.

B5. An bấm **Thêm ghi nhớ** ba lần, mỗi lần điền đủ các ô. Ở hai cái đầu, cố ý viết **cùng một ý bằng hai cách khác nhau**, ví dụ `Chạy test trước khi sửa` và `Nên chạy bộ test trước lúc đổi code`. Cái thứ ba viết ý khác, nhóm **Thất bại**.
→ Máy Bình thấy đủ ba cái mà không phải bấm gì.

B6. Bình bấm **Muốn giữ** ở cái đầu và cái thứ ba.
→ Máy An thấy số người muốn giữ và tên Bình.

B7. Cả hai cùng bấm **Sửa** ở cái thứ ba. An đổi ô **Vì sao** rồi **Lưu**. Sau đó Bình đổi ô **Vì sao** thành chữ khác rồi **Lưu**.
→ Bình không lưu đè được: màn báo có bản mới hơn, và chữ Bình đang gõ còn nguyên. Bình bấm **Huỷ** để giữ bản của An.

B8. Ở máy **Bình**, tạo một session bằng workflow **Thử ghi nhớ thất bại** (tạo workflow này như bước A2 nếu máy Bình chưa có). Session này không từ thẻ nào. Xem ghi nhớ của nó ở **Memory**, tab **Ghi nhớ tạm**.
→ Ghi nhớ ở lại máy Bình, máy An không thấy. Màn nói vì session không làm thẻ nào trong sprint.

B9. Bình bấm **Đưa lên trạm** ở ghi nhớ đó.
→ Màn hiện **Đã lên trạm, cả nhóm xem được.** Máy An thấy ghi nhớ trong sprint, chỉ một bản.

B10. Ở máy Bình, vẫn trong tab **Ghi nhớ tạm**, bấm **Chọn bài học**, đánh dấu chính ghi nhớ vừa lên trạm rồi bấm **Xem trước**.
→ Ghi nhớ đó không vào PR được, và màn nói phải chọn ở màn đóng sprint. Bấm **Quay lại** rồi **Thôi chọn**.

**Sai thì ghi thêm:** ghi nhớ nào không lên trạm, và câu lý do cạnh nó.

## C. Nhờ AI gom nhóm

C1. Ở máy An, bấm **Đóng sprint…**. Ở phần **Thẻ chưa xong**, để thẻ sang sprint sau. Sang phần **Bài học**.
→ Hai ghi nhớ Bình bấm **Muốn giữ** đã được đánh dấu sẵn, các cái khác thì không.

C2. Đọc câu phía trên nút **Nhờ AI gom nhóm**, **chưa bấm**.
→ Câu đó nói gửi những phần nào, bao nhiêu ghi nhớ, cho AI nào, và có tốn token.

C3. 💲 Bấm **Nhờ AI gom nhóm**. Chờ xong thì mở phần gợi ý.
→ Có gợi ý gộp hai ghi nhớ cùng ý ở bước B5. Ghi nhớ gốc và chữ gộp hiện cạnh nhau. AI không gộp hai cái đó thì ghi lại, không phải lỗi của app. Ghi lại số giây phải chờ.

C4. Bấm **Nhận**, rồi bấm **Tách ra**.
→ Nhận xong thì một ghi nhớ có chữ gộp, cái kia nằm trong nó. Tách ra thì chữ cũ trở lại đủ cả hai.

C5. Xem **Projects** › tab **Memory**, bảng chi phí 30 ngày.
→ Có thêm token của lượt gom nhóm. Ghi lại con số.

C6. 💲 Quay lại phần **Bài học**, bấm **Nhờ AI gom nhóm** lần nữa, rồi bấm **Dừng** ngay.
→ Lượt dừng trong vài giây, không ghi nhớ nào đổi chữ.

**Sai thì ghi thêm:** câu báo lỗi; AI nào đang được chọn cho vai trò trợ lý.

## D. Đóng sprint, máy khác tạo PR thay

D1. Ở phần **Bài học**, An giữ hai ghi nhớ đã đánh dấu sẵn. Sang phần **Xem trước**. Hai cái này do người gõ nên báo **Cần thêm nguồn**: nhập `gia.js` vào ô **Nguồn** của từng cái.
→ Trước khi nhập, cả hai nằm ở **Chưa vào PR được**. Nhập xong thì thấy đúng nội dung từng file. Dòng cuối ghi **Chốt: An**.

D2. Đổi **Tóm tắt** của một bài học. Bấm **Đóng sprint, tạo PR sau**.
→ Sprint đóng. Chưa có PR nào.

D3. Ở máy **Bình**, chọn sprint vừa đóng, bấm **Ghi nhớ**.
→ Màn ghi có bài học đã chốt mà chưa có PR, và có nút **Tạo PR bài học**.

D4. Bình bấm **Tạo PR bài học**, xem nội dung, **chưa bấm tạo**.
→ Tóm tắt là chữ An đã đổi ở bước D2. Dòng cuối vẫn là **Chốt: An** và ngày An chốt, không phải tên Bình.

D5. 🔑 Bình bấm **Tạo PR bài học** ở cuối màn. Cùng lúc đó, An thử tạo PR của chính sprint này.
→ Chỉ có **một** PR trên GitHub. Máy An hoặc báo máy khác đang tạo, hoặc hiện link PR đã có.

D6. 🔑 Hai máy mở lại **Ghi nhớ** của sprint đó.
→ Cả hai thấy cùng một link PR, không còn nút tạo.

**Sai thì ghi thêm:** số PR có trên GitHub; máy nào không thấy link.

## E. Mất mạng giữa chừng

Trong phần này chỉ dừng **trạm**, không rút mạng, vì máy Bình vẫn cần gọi Claude và GitHub. Dừng và mở lại trạm theo mục của Windows trong `HUONG-DAN.md` của bản cài trạm.

E1. 💲🔑 An mở một sprint mới và giao Bình một thẻ cỡ **S**: `Thêm hàm chia(a, b) vào gia.js và test cho hàm đó`. Bình nhận thẻ, chọn **Thực hiện một thay đổi**. Khi session dừng chờ duyệt thay đổi thì An dừng trạm, rồi Bình duyệt tiếp tới khi xong.
→ Session vẫn xong và có PR dù trạm đang dừng.

E2. Ở máy Bình, mở **Memory**, tab **Ghi nhớ tạm**.
→ Ghi nhớ của session ghi **Đang chờ gửi lên trạm.** AI không ghi gì thì ghi "chưa thử được" cho bước này và bước E3, rồi mở lại trạm.

E3. Tắt hẳn app của Bình rồi mở lại. An mở lại trạm. Đợi hai phút.
→ Ghi nhớ tự lên trạm, trong sprint mới chỉ có **một** bản. Thẻ cũng cập nhật đúng.

E4. An thêm một ghi nhớ đủ các ô, đóng sprint, chọn ghi nhớ đó, nhập nguồn `gia.js` ở phần **Xem trước** và bấm **Đóng sprint, tạo PR sau**. An dừng trạm. Bình mở **Ghi nhớ** của sprint này và thử tạo PR.
→ App báo mất kết nối, hoặc không cho bấm. Trên GitHub **không có** PR mới.

E5. 🔑 An mở lại trạm. Bình tạo PR lại.
→ Tạo được, chỉ một PR, và máy An thấy link.

**Sai thì ghi thêm:** trạm dừng lúc nào, mở lại lúc nào; bao nhiêu bản của cùng một ghi nhớ.

## Dọn

1. Owner đóng các PR bài học còn mở và các PR thử ở `aidev-thu`.
2. Bỏ dòng `hong` ở `.aidev/checks.yaml` của `aidev-thu`.
3. Trong app, xoá workflow **Thử ghi nhớ thất bại**. Bỏ ghép project, ngắt trạm nếu không dùng nữa.

## Không thử ở đây

- PR đã tạo xong mà trạm dừng đúng trước lúc nhận link: khó canh bằng tay, đã có test tự động với hai app và một trạm.
- Một máy giữ việc tạo PR rồi tắt hẳn, máy khác phải đợi 15 phút: đã có test tự động.
- Xoá ghi nhớ sau 30 ngày: đã có test tự động.
- GitLab và lệnh tạo PR riêng của project: thử ở bài của F10.
- Bài học có giúp AI làm tốt hơn không: cần nhiều session để so, không kết luận được từ một lần thử.

## Kết quả

| | |
|---|---|
| Ngày thử, commit của app và trạm | |
| Bản Windows, bản `gh` (`gh --version`) | |
| Số ghi nhớ AI viết ở A3, B3, E1; bao nhiêu cái đáng giữ | |
| Token của bước ghi nhớ mỗi session | |
| Token và số giây của lượt gom nhóm (C3) | |

| Bước | Đạt? | Ghi lại |
|---|---|---|
| A1 – A4 💲🔑 | | |
| A5 – A8 | | |
| A9 – A11 🔑 | | |
| B1 – B4 💲🔑 | | |
| B5 – B10 | | |
| C1 – C6 💲 | | |
| D1 – D4 | | |
| D5 – D6 🔑 | | |
| E1 – E3 💲🔑 | | |
| E4 – E5 🔑 | | |

Đạt thì thêm một dòng cho mỗi tiêu chí đã thử vào [bảng thử tay](../../v2/manual-tests.md).

| Bước | Tiêu chí |
|---|---|
| A6 – A11 | AC-15-34 (một phần) |
| A6 | AC-15-38 |
| B3, B4, E1 – E3 | AC-17-64 (một phần) |
| B6, C1, D2 | AC-17-65 (một phần) |
| D2 – D6 | AC-17-66 (một phần) |
| B7 | AC-17-67 (một phần) |
