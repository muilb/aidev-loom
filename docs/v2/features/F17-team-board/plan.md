# F17 — Bảng việc nhóm: plan Phase 3 (draft, chờ Owner duyệt)

Liên quan: [spec F17](spec.md), [ADR-019](../../../adr/ADR-019-team-board-station.md), [tasks](tasks.md). Chạm `contracts`, lõi, package dịch vụ mức 2
và thêm `apps/station` → Owner duyệt (03 §3). Số đo lấy ngày 2026-12-29 trên `main` @ `209b3a8f` và `int/ui-447` @ `6fee7d6c`.
**Chưa làm code** cho tới khi Owner duyệt plan này và giao từng làn.

## 1. Tóm tắt

- **45 task**, mỗi task một PR dưới 400 dòng, chia bốn đợt. Mỗi đợt kết thúc bằng một mốc thử được.
- **Mốc dùng được bằng tay đầu tiên là M1** (hết đợt 1, 25 task): hai người thấy chung một bảng, tạo thẻ, giữ thẻ "tự làm",
  dán link PR, người kia xác nhận xong. Chưa có agent. Làm mốc này trước để nhóm góp ý về bảng khi phần chạy tự động còn chưa viết.
- **M2** thêm máy chạy việc khi bấm "Bắt đầu" (mức 0). **M3** thêm sửa sau review và máy tự lấy việc (mức 1). **M4** là trạm cài đặt
  chính thức, sao lưu, thử hai máy thật.
- Code làm trước, thử trên Windows thật để sau: ba task thử tay (T-17-25, T-17-34, T-17-44) tách riêng, không chặn việc viết code của đợt kế.
- Không thêm thư viện nào.

| Mốc | Người dùng làm được gì | Task |
|---|---|---|
| M1 | Dùng chung bảng cho việc tự làm; hai người thử được trên một máy | T-17-01 … T-17-25 |
| M2 | Nhận thẻ, bấm "Bắt đầu", máy chạy tới PR, thẻ tự cập nhật | T-17-26 … T-17-34 |
| M3 | "Cần sửa" ra PR mới; máy tự lấy việc đã nhận; tạm dừng, dừng hết | T-17-35 … T-17-40 |
| M4 | Trạm có bản cài Windows và Linux, sao lưu; AC-17-01 trên hai máy | T-17-41 … T-17-45 |

## 2. Thứ tự và làm song song

```
Nền          01 ─► 02 ─► 03 ─► 04        05        06        07 (chờ câu hỏi 1) ─► 19, 22

Đợt 1  A trạm       08 ─► 09 ─► 10 ─┐
                    11 ─► 12 ───────┴─► 13 ─┐
       B engine     14 ─┐                   ├─► 24 ─┐
                    15 ─┴─► 16 ─► 17 ───────┘       ├─► 25 = M1
              07 ─────────┐                         │
       C giao diện  18 ─► 19 ─► 20 ─► 21 ─► 23 ─────┤
              07 ─┐  │                              │
                  └──┴──► 22 ───────────────────────┘

Đợt 2  B            26 ─┐
                    27 ─┴─► 29 ─► 30 ─┐
       C            28 ─► 31 ─────────┤   (28 sau 27)
       D                              └─► 32 ─► 33 ─► 34 = M2

Đợt 3  B            35 ─► 36 ─┐
             30 ──► 37 ─► 38 ─┴─► 39 (C), 40 (D) = M3      (36 cũng sau 30)

Đợt 4  A            41 ─► 42 ─┐
       D            43 ───────┴─► 44 = M4 ─► 45
```

- **Ba làn chạy song song** ở đợt 1: A chỉ sửa `apps/station`, B sửa `packages/services/board`, `packages/engine-host`, `apps/desktop`,
  C chỉ sửa `apps/ui`. Ba làn không chung file, gặp nhau ở `contracts` đã chốt trước.
- **A và B bắt đầu được ngay** khi T-17-01 … T-17-06 xong. T-17-41, T-17-42 (sao lưu, bản cài) có thể làm sớm, ngay sau T-17-13 và T-17-17, khi làn A rảnh.
- **C chờ PR #745** (sprint giao diện vào `main`): màn mới dùng khung và mảnh giao diện của sprint đó (§6). C dùng engine giả nên không chờ A, B.
- Phụ thuộc chi tiết từng task ở [tasks.md](tasks.md).

**Hẹn trước với kênh giao diện** (kênh đang giữ #745 và `apps/ui`), xong trước khi làn C bắt đầu:

1. Ngày #745 vào `main`, và từ đó còn PR nào sửa `apps/ui` không.
2. Ai sửa các file hai bên cùng cần: `shell/`, `components/`, `theme/`, `screens/registry.ts`, `screens/ids.ts`, `screens/settings/index.tsx`, `screens/projects/OverviewTab.tsx`. Mỗi lúc chỉ một bên mở PR sửa một file.
3. T-17-28 chuyển `HiddenText` từ `screens/workflows/trust/` sang `components/hidden-text/`: báo trước để kênh giao diện không sửa file này cùng lúc.
4. T-12-57, T-12-58 (hộp gỡ project, để lại sau sprint giao diện) chạm `screens/projects/`: làm trước hoặc sau T-17-22, không làm cùng lúc.

### Nhánh

- Nhánh tích hợp đề xuất: `int/p3-board`, tạo từ `main` khi bắt đầu đợt 1, theo 03 §11.7. Nhánh task: `p3/board/<T-id>-<tên ngắn>`.
- Vào thẳng `main` rồi đồng bộ xuống: mọi PR chạm `contracts` (T-17-01 … T-17-04, T-17-35) PR đổi `pnpm-lock.yaml` (T-17-05), T-17-07 và T-17-45.
- PR gom `int/p3-board` → `main` ở cuối mỗi đợt, sau khi `e2e.yml` xanh. Mỗi đợt để app dùng được: chưa nối trạm thì không có gì đổi (AC-17-19).
- Mã T-17-xx chưa dùng ở `main` lẫn `int/ui-447`. Migration số 008 cũng chưa có ở hai nhánh này.

## 3. Phần nào nằm ở đâu, và trần dòng

| Phần | Nơi đặt | Một nhiệm vụ của mỗi file |
|---|---|---|
| Thẻ, trạng thái, luật chuyển | `packages/contracts/src/board/` | `card.ts` schema · `moves.ts` hàm `checkMove` (bảng R9) · `content.ts` chuỗi chuẩn để băm và yêu cầu đưa cho agent · `station-api.ts` giao thức app–trạm |
| Lệnh của app | `packages/contracts/src/api/board.ts` | schema `board.*`, topic `board` |
| Bảng việc của trạm | `packages/station-board/src/` (ADR-025) | `store/` bảng và truy vấn · `board/` luật ghi thẻ, sprint, giữ thẻ · `access/` thành viên, mã mời, khoá máy, che khoá |
| Trạm | `apps/station/src/` | `access/` xác thực, vào trạm · `setup/` thư mục dữ liệu và quyền · `cert/` tạo chứng chỉ · `http/` nhận lệnh, đẩy thay đổi · `backup/` · `cli.ts` |
| Phần nối trong engine | `packages/services/board/src/` | `join.ts` · `mirror.ts` bản sao để xem · `accept.ts` · `returned.ts` thẻ bị trả lại ở máy khác · `start.ts` · `rework.ts` · `take-ports.ts` nối hai cổng cho phần tự lấy · `handlers.ts` |
| Máy tự lấy thẻ | `packages/services/board-take/src/` (ADR-024) | `take-rules.ts` điều kiện R13 (hàm thuần) · `take-list.ts` gom thẻ · `taker.ts` vòng lấy · `refusals.ts` thử lại, bỏ qua (R14) · `work-state.ts` đếm việc đang chạy · `run-control.ts` tạm dừng, dừng hết |
| Giữ thẻ và báo trạm | `packages/services/board-claims/src/` (ADR-026) | `links.ts` thẻ đang giữ · `claim.ts` xin giữ · `outbox.ts` hàng chờ · `track.ts` theo dõi session · `session-report.ts` đổi trạng thái session thành tin |
| Gọi trạm từ engine | `packages/services/station-link/src/` (ADR-023) | `client.ts` gọi trạm · `pin.ts` ghim chứng chỉ · `changes.ts` nghe thay đổi · `connection.ts` trạng thái nối · `outgoing.ts` cửa gửi duy nhất · `problems.ts` đổi lỗi |
| Nối cổng | `packages/engine-host/src/board.ts` | đưa port thật vào `service-board` |
| Cất khoá máy | `apps/desktop/src/main/station-key.ts` | đọc, ghi, xoá `station-key.json` |
| Màn hình | `apps/ui/src/screens/board/`, `screens/settings/` | xem §6 |

Quy tắc giữ code dễ bảo trì (Owner 2026-12-26), kiểm ở mỗi lần review: mỗi file một nhiệm vụ; luật là hàm thuần, test không cần DB hay màn hình;
màn hình không tự tính luật mà gọi `checkMove`; dùng lại phần đã có trước khi viết mới (§6); test kiểm hành vi, không kiểm cách viết bên trong.

### Lõi còn đủ chỗ

Lõi đang **7 736 / 9 000** dòng, mức cảnh báo 8 100. F17 chỉ thêm khoảng **25 dòng** vào lõi (T-17-35, mở rộng `session.fork`), thành khoảng 7 760.
Mọi việc khác đi qua cái lõi đã có: event đã commit (`bus.subscribe`), lệnh `session.create`, `session.cancel` qua router. Không cần tách hay nâng trần lõi.

### Package gần trần: không chạm

Owner chốt 2026-12-28: package gần trần thì tách khi task chạm tới, không nâng trần. Plan này **không sửa** package nào trong nhóm đó.

| Chỗ gần trần | Vì sao không phải chạm |
|---|---|
| `service-project` 1 600 / 1 600 | Đọc `settings_json.board` không phải sửa gì. Ghi thì chỉ qua `board.linkProject` (R3); `project.update` từ chối khoá `board`, nên T-17-16 cần một hàm ghi nội bộ cho khoá này. `service-board` ghi event `board_station_changed` (`project_linked`) cho việc ghép |
| `service-views` 1 393 / 1 400, `service-review` 598 / 600, `service-config` 1 199 / 1 200, `service-workflow-catalog` 990 / 1 000, `service-audit` 939 / 1 000 | Bảng việc có query riêng ở `service-board`; tin cậy workflow và Xem trước gọi qua port |
| `engine-host/src/engine.ts` 400 / 400 dòng một file | **Phải tách trước**: T-17-06 chuyển danh sách đăng ký handler sang file riêng, không đổi hành vi |

Lúc làm mà thấy phải chạm một package ở bảng trên → dừng, tách package đó bằng một task riêng trước.

### Trần hai package mới

ADR-019 ước 1 500 và 1 200 dòng, chốt ở plan. Cộng theo từng phần thì cao hơn, nên đề xuất trần có chỗ cho sửa sau sprint thử:

| | Ước theo phần | Trần đề xuất |
|---|---|---|
| `apps/station` | kho và migration 220 · thẻ, sprint, giữ thẻ, review 540 · HTTP, ảnh chụp, đẩy thay đổi 380 · mã mời, khoá, quyền thư mục 250 · chứng chỉ 130 · sao lưu, khôi phục 160 · dòng lệnh 130 = **~1 810** | **1 600** |
| `service-board` | gọi trạm 200 · nối, ngắt, ghép 120 · bản sao 130 · gửi và hàng chờ 180 · nhận 110 · bắt đầu và theo dõi 270 · sửa sau review 90 · tự lấy việc, tạm dừng 230 · handler 150 = **~1 480** | **1 800** |

`size-check` có hai trần này ngay ở PR tạo khung (T-17-05). Sau ba lần tách (ADR-023, ADR-024, ADR-026), trần `service-board` hạ còn **1 600**. ADR-025 thay trần 2 200 bằng `station-board` 1 200 và `apps/station` 1 600.

### Luật phụ thuộc thêm vào `.dependency-cruiser.cjs` (T-17-05)

- `apps/station` chỉ import `contracts`, `adapters/store`, `station-board`; `station-board` chỉ import `contracts`, `adapters/store` (ADR-025); không ai import `apps/station`. Test tích hợp nằm ở `apps/station/test`, được dùng thêm `engine-host` và provider giả.
- `service-board` chỉ import `service-station-link`, `service-board-claims`, `service-board-take`; `service-board-claims` và `service-board-take` chỉ import `service-station-link`; `service-station-link` không import package dịch vụ nào. Chỉ `service-station-link` được gọi mạng, và không import `node:http` để mở cổng (test kiểm engine không có cổng nào đang nghe).

## 4. Chứng chỉ của trạm

Node không có hàm tạo chứng chỉ, chỉ có hàm tạo khoá, ký và đọc chứng chỉ. So bốn cách:

| Cách | Ưu | Nhược |
|---|---|---|
| **1. Tự ghép chứng chỉ** bằng `node:crypto` (đề xuất) | Không thêm thư viện; khoá và chữ ký vẫn do Node làm, phần tự viết chỉ là xếp byte theo khuôn cố định, khoảng 130 dòng | Phải test kỹ phần xếp byte |
| 2. Thư viện `selfsigned` 5.5.0 (MIT) | Gọi một hàm | Cài thêm 23 package |
| 3. Thư viện `@peculiar/x509` 3.1.1 (MIT) | Đầy đủ chuẩn | Cài thêm 17 package, thừa nhiều so với nhu cầu |
| 4. Gọi lệnh `openssl` có sẵn trên máy | Không viết phần xếp byte | Máy đặt trạm có thể không có, hoặc khác phiên bản |

**Đề xuất cách 1.** Đã thử trên Node 22.24: chứng chỉ tự ghép được Node đọc đúng, nối TLS 1.3 thành công khi ghim đúng chứng chỉ, và bị từ chối trước khi
gửi yêu cầu khi ghim chứng chỉ khác. Nếu T-17-11 gặp vướng, chuyển sang cách 2 bằng một PR thêm thư viện riêng, hỏi Owner trước.

Chi tiết:
- Khoá ECDSA P-256, chữ ký SHA-256: loại mà cả Node lẫn Electron dùng được cho HTTPS. Hạn 10 năm; bắt đầu lùi một ngày để máy lệch giờ vẫn nối được.
- App lưu nguyên chứng chỉ đã xác nhận và dấu nhận dạng của nó. Mỗi lần nối, app chỉ tin đúng chứng chỉ đó (`ca` + so dấu), không dùng danh sách tin cậy của Windows.
- **Không so tên máy hay IP.** Mặc định Node so địa chỉ đang gọi với tên ghi trong chứng chỉ; app thay bước đó bằng so dấu nhận dạng (`checkServerIdentity`). Khớp R2: đúng chứng chỉ đã xác nhận thì nối, khác thì không.
  Trạm đổi IP → sửa địa chỉ ở Settings › Trạm là nối lại được, không phải xác nhận lại và không cần mã mời mới. T-17-14 có test cho cả hai: đổi địa chỉ, cùng chứng chỉ → nối; cùng địa chỉ, khác chứng chỉ → từ chối.
- Lần đầu: app mở kết nối chỉ để đọc chứng chỉ, hiện dấu, rồi đóng. Chưa xác nhận thì chưa gửi yêu cầu nào (AC-17-20).
- T-17-14 kiểm lại việc nối bằng engine trong bản đóng gói Electron, không chỉ bằng Node.

## 5. Giao thức, dữ liệu và lệnh

### 5.1 App ↔ trạm (`station-api.ts`)

| Đường | Dùng để |
|---|---|
| `GET /v1/hello` | Phiên bản kết nối, tên trạm, `features` (phần trạm có thêm mà không đổi phiên bản, ví dụ `notes`; vắng = trạm cũ); so phiên bản trước mọi việc khác (R33) |
| `POST /v1/join` | Đổi mã mời lấy khoá máy |
| `GET /v1/projects`, `GET /v1/projects/:id/board` | Danh sách project (trả thẳng một mảng); ảnh chụp cả bảng kèm số thứ tự cuối |
| `GET /v1/projects/:id/changes?after=<số>` | App giữ kết nối này mở, trạm đẩy từng thay đổi (Server-Sent Events): mỗi thay đổi một dòng `data: <StationChange dạng JSON>` rồi một dòng trống. 20 giây một nhịp, là dòng bắt đầu bằng `:`; quá 45 giây không có gì thì app coi là mất nối |
| `GET /v1/cards/:id/log?historyAfter=<số>` | Bình luận và lịch sử của một thẻ, tối đa 500 dòng mỗi loại. Không có `historyAfter`: các dòng mới nhất. Có thì không kèm bình luận, lịch sử là 500 dòng ngay sau số đó, cũ trước mới sau; app đọc tiếp tới khi nhận ít hơn 500 dòng, tối đa 20 lần; hết 20 lần thì coi như không thấy hết và phải nhận lại (T-17-73). Số sai → `invalid_input` |
| `POST /v1/commands` | Mọi lệnh ghi: `{commandId, name, input, expectedRev?, claimToken?}` |
| `POST /v1/notes/commands` | Lệnh về ghi nhớ (`station-notes.ts`, R50–R52): `note.add`, `note.save`, `note.want`, `notes.decide`, `lessons.begin`, `lessons.end`. Trả 200 cả khi từ chối, kèm bản hiện tại của các ghi nhớ trong lệnh |
| `GET /v1/sprints/:id/notes`, `GET /v1/notes/:id/log` | Ghi nhớ của một sprint (tối đa 500), số ghi nhớ bị bỏ vì đã đủ, lúc đóng sprint; lịch sử của một ghi nhớ |

- **Gửi lại không làm hai lần:** trạm nhớ kết quả theo cặp máy + `commandId`; cùng máy gửi lại cùng mã thì nhận đúng kết quả cũ (R25). Kết quả chỉ trả cho máy đã gửi lệnh.
- **Hai người cùng sửa:** lệnh sửa thẻ mang `expectedRev`; khác số bản hiện tại → từ chối kèm bản mới (R28).
- **Khôi phục bản sao lưu:** trạm có một mã đợt dữ liệu, đổi mỗi lần khôi phục. App thấy mã khác → bỏ bản sao, tải lại cả bảng (R32).
- **Trường được gửi:** mỗi lệnh có schema kín (`strictObject`). `outgoing.ts` là chỗ duy nhất tạo nội dung gửi đi, che secret rồi kiểm schema (INV-23).
- **Ghi nhớ đi đường riêng** (R50): không có trong ảnh chụp bảng hay dòng thay đổi. Có ghi nhớ vừa đổi thì luồng `changes` có thêm dòng `event: notes`; app cũ chỉ đọc dòng `data:` nên bỏ qua, app mới thì tải lại danh sách.
- **Tạo PR bài học một lần** (R52): máy sắp tạo PR gửi `lessons.begin`, trạm giữ việc đó cho máy này 15 phút; xong gửi `lessons.end` kèm link, hoặc không có link để nhường máy khác. Câu trả lời của `lessons.begin` có bản hiện tại của các ghi nhớ: app dựng lại và so mã băm (F15 R39) với đúng bản đó. Từ lúc này máy khác không sửa được bài học tới khi hết giữ.
- Không dùng thư viện WebSocket hay HTTP: `node:https` đủ cho cả hai phía.

### 5.2 Bảng dữ liệu

- **`aidev.db`, migration 008** (T-17-04): `board_link(claim_token PK, session_id UNIQUE NULL, project_id, card_id, attempt, created_at, closed_at)`: việc tự làm không có session (R19); `closed_at` NULL = còn giữ, mỗi thẻ tối đa một dòng còn giữ,
  `board_accept(card_id PK, project_id, content_hash, workflow_source, workflow_hash, mode, accepted_at)` với `mode` là `normal` hoặc `from_base` (đã đồng ý làm lại từ branch base, R23b),
  `board_outbox(seq PK tự tăng, command_id UNIQUE, card_id, body_json, created_at, tries, last_error)`: chỉ chứa lệnh gắn với một thẻ (R25), lệnh sprint và project không đi qua hàng chờ,
  `board_cache(project_id PK, epoch, last_seq, board_json, fetched_at)`. Không có bản lưu nào của khoá máy.
  **Migration 009** (T-17-36) thêm `board_link.asking_mark` NULL: có giá trị = lần xin giữ thẻ chưa rõ kết quả, `claim_token` lúc đó là mã lệnh đã gửi.
  **Migration 010** (T-17-66) thêm `board_accept.station_epoch`, `station_seq` NULL: bảng của trạm lúc nhận, để so với lịch sử thẻ xem thẻ có bị trả lại sau đó không (R11).
  Lần nhận từ trước migration này không có số đó nên phải nhận lại một lần. Để sau: `GET /v1/cards/:id/log` chưa có cách lấy riêng lịch sử, nên mỗi lần bắt đầu thẻ app tải cả bình luận (tối đa 500); lần tới đổi API trạm thì thêm.
- **DB của trạm** (T-17-08): bảng ở F17 §6, thêm `applied_commands` (khoá là máy + `commandId`, chống làm hai lần, giữ 30 ngày) và `meta` (phiên bản, mã đợt dữ liệu).
  **Migration 2** (T-17-99): `notes`, `note_wants` (ai muốn giữ), `note_changes` (lịch sử của ghi nhớ, mất cùng ghi nhớ), `sprints.closed_at`, `sprints.notes_refused`. Câu trả lời đã nhớ của lệnh ghi nhớ chỉ có mã, không có chữ.
  Bảng `changes` chỉ cho thêm: trigger chặn sửa và xoá (R34). Dùng `openStore(file, migrations)` có sẵn với bộ migration riêng của trạm.
- **Cài đặt:** `settings.board` (địa chỉ, chứng chỉ đã xác nhận, mức, giờ chạy, số việc cùng lúc, trần token ngày, đang tạm dừng); `projects.settings_json.board.stationProjectId`.
  Chỉ `board.confirmCert` ghi được chứng chỉ đã xác nhận; `settings.update` không nhận trường này. Đổi địa chỉ thì giữ chứng chỉ, nên trạm lạ ở địa chỉ mới bị từ chối.
- **Khoá máy:** engine nhận khoá từ trạm, chuyển cho main qua kênh điều khiển sẵn có; main cất bằng `safeStorage` rồi báo lại; **chỉ khi đó** app mới báo "Đã nối".
  Máy không có `safeStorage` → không nối trạm được, nói rõ lý do. Khởi động lại engine → main gửi lại khoá cùng gói `init` như khoá audit.

### 5.3 Lệnh `board.*` (chốt danh sách của 02 §11)

| Loại | Lệnh |
|---|---|
| query | `board.status`, `board.projects` (project trên trạm, để ghép), `board.get`, `board.card`, `board.acceptPreview` (nội dung sẽ nhận, bản workflow, cảnh báo làm lại từ base) |
| command: trạm | `board.probe` (đọc dấu nhận dạng), `board.confirmCert`, `board.join`, `board.leave`, `board.linkProject` |
| command: thẻ | `board.card.save`, `move`, `comment`, `accept`, `start`, `release`, `setPrLink`, `review` |
| command: sprint | `board.sprint.open`, `board.sprint.close` |
| lập sprint (§11) | query `board.plan.get`; command `board.plan.save`, `discard`, `send`, `resume` |
| command: chạy | `board.pause`, `board.resume`, `board.stopAll` |

Năm lệnh `probe`, `comment`, `setPrLink`, `acceptPreview`, `projects` là phần thêm so với danh sách dự kiến ở 02 §11 (chỗ đó ghi "danh sách chốt ở plan F17"). Mọi lệnh chỉ từ màn hình (INV-10).

### 5.4 Chạy một thẻ

1. **Nhận** (`accept.ts`): băm chuỗi chuẩn của yêu cầu, điều kiện xong, workflow, cỡ; lưu cùng `source` + `hash` của bản workflow mà `workflow.preview` trả về.
2. **Bắt đầu** (`start.ts`): so mã băm nội dung → xin trạm giữ thẻ → `session.create` với `expectedWorkflow` là bản đã nhận, budget theo cỡ (R6), `approvePlan` khi cỡ M (R7).
   Engine đã có sẵn việc so `expectedWorkflow` và kiểm tin cậy, nên bản workflow khác thì session không được tạo (INV-21, INV-22). Lỗi → trả thẻ kèm lý do.
3. **Theo dõi** (`track.ts`): nghe event đã commit của session có trong `board_link`, đổi thành tiến độ, "đang chờ duyệt", "bị chặn", link PR. `git.pr` trả `pr` → "Chờ review"; trả `compare` hoặc `local` → nhắc dán link (R19).
4. **Sửa sau review** (`rework.ts`): có session trước trên máy → `session.fork` với yêu cầu mới; không có → làm lại từ base sau khi người dùng đồng ý (R23b).
5. **Tự lấy** (`take-rules.ts` + `taker.ts`): `take-rules` nhận một ảnh chụp trạng thái, trả "được lấy" hoặc danh sách lý do chờ; cùng danh sách đó hiện lên bảng (R14). `taker` chỉ gọi lại `start.ts`.

**`session.fork`** (T-17-35) thêm trường tuỳ chọn: `request`, `params`, `budget`, `expectedWorkflow`, `title`. Vắng thì chạy như hiện nay. `createSession` đã nhận đủ các trường này, nên lõi chỉ chuyển tiếp.

## 6. Giao diện

Màn mới xây trên giao diện của PR #745. Dùng lại, không viết bản riêng:

| Đã có | Ở đâu | Dùng cho |
|---|---|---|
| `ScreenSidebar`, `useLayoutMode`, `useScreenProject`, `ScreenProjectSwitcher`, `NoProjectGate` | `apps/ui/src/shell/` | Khung màn, sidebar, ô đổi project |
| `ScreenHead`, `SaveBar`, `UnsavedMark` | `apps/ui/src/components/` (#745) | Đầu màn, form thẻ, Settings › Trạm |
| `useDraft` | `apps/ui/src/shell/drafts.ts` (#745) | Chữ đang viết của thẻ không mất khi đổi màn hay khi bị từ chối vì bản cũ (AC-17-29) |
| `.sh-btn*`, `.sh-card`, `.sh-field`, `.sh-seg`, biến `--w-*` | `apps/ui/src/theme/` (#745) | Mọi nút, thẻ, ô nhập |
| `HiddenText`, `hiddenSegments`, `hiddenCount` | `screens/workflows/trust/` → T-17-28 chuyển sang `components/hidden-text/` | Màn nhận (R10b); màn tin cậy workflow dùng chung bản này |
| Mở session từ màn khác | `shell/open-session.ts` | "Mở session" |

Thêm mới ở `screens/board/`: `model.ts` (hàm thuần: xếp cột, lọc, nút nào được hiện; hỏi `checkMove`), `BoardColumns`, `CardTile`, `MoveMenu`, `CardDetail`, `CardForm`,
`SprintDialog`, `AcceptDialog`, `RunBar`. Ở Settings: `StationSettings`. Mỗi component dưới 250 dòng; chữ ở `locales/{vi,ja}/f17.json`.
Kéo thả dùng sự kiện có sẵn của trình duyệt, không thêm thư viện; "Chuyển sang" bằng bàn phím làm trước, kéo thả gọi lại đúng hàm đó.

### Gói giao diện sắp chạm trần

| | Dung lượng | Còn lại dưới trần 1 572 864 B (1,5 MiB, ADR-015) |
|---|---|---|
| `main` | 1 497 574 B | 75 290 B |
| `int/ui-447` (#745) | 1 555 336 B | **17 528 B** |

Màn Bảng việc, Settings › Trạm và chữ hai ngôn ngữ ước 60 000 – 75 000 B (màn Audit hiện khoảng 34 000 B cùng CSS, chưa tính chữ). Sau #745 là không đủ chỗ.
Phải quyết trước T-17-19: xem câu hỏi 1 ở §10. T-17-18 nhỏ, vẫn vừa.

## 7. Trạm chạy trên Windows và Linux

- **Chạy từ repo** (đủ cho M1, M2): `pnpm --filter @aidev/station start`, có từ T-17-12.
- **Bản cài** (T-17-42): một file nén cho mỗi hệ, gồm trạm đã đóng gói, `better-sqlite3` đúng hệ và chính `node` của máy build, nên máy đặt trạm không phải cài Node.
  Kèm mẫu dịch vụ systemd cho Linux và lệnh đăng ký Task Scheduler cho Windows. File build tạo trong CI cho cả hai hệ.
- **Quyền thư mục** (R32b): một module `access/private-dir.ts`: Linux đặt 0700 / 0600; Windows dùng `icacls` gọi bằng đường dẫn tuyệt đối, bỏ quyền thừa kế, để lại tài khoản chạy trạm, SYSTEM và Administrators.
- **Dòng lệnh của người giữ trạm:** `init`, `start`, `invite`, `devices`, `revoke`, `cert show`, `cert renew`, `backup now`, `restore`, `status`.
- **Mã mời:** 26 ký tự ngẫu nhiên (128 bit), dùng một lần, hết hạn 24 giờ (R1). Nhập sai 10 lần trong 15 phút từ một địa chỉ → trạm từ chối địa chỉ đó tới hết 15 phút.
- **Địa chỉ nghe** (R35): `init` chọn địa chỉ mạng nội bộ của máy (dải riêng, gồm dải của mạng riêng ảo). Địa chỉ khác, hoặc nghe ở mọi địa chỉ, thì người giữ trạm phải khai báo rõ bằng một tuỳ chọn riêng; không có tuỳ chọn đó, trạm không khởi động và nói lý do.
- **CI:** test của `apps/station`, `station-board` chạy trong `gates` Windows như mọi test và thêm trong `gates-light` ubuntu (03 §5.1).

## 8. Chiến lược test

| Tầng | Nội dung |
|---|---|
| Unit, hàm thuần | `checkMove` đủ mọi cặp trạng thái × người làm; `take-rules` từng điều kiện R13 và khi nhiều điều kiện cùng sai; chuỗi băm không đổi khi chỉ đổi thứ tự hay bình luận |
| Trạm | Chạy trạm thật trên cổng tạm với HTTPS thật và đồng hồ giả: hai máy cùng xin giữ (AC-17-04), 29 / 30 phút (AC-17-28), số bản cũ (AC-17-29), lịch sử (AC-17-31) |
| Engine | Hai engine + một trạm trong cùng tiến trình test, provider giả, `gh` giả: các AC ở [bảng phủ](tasks.md#3-ac--task) |
| Kiểm trường gửi | Test ghi lại mọi byte app gửi trong một lượt chạy đủ, so với danh sách trường của F17 §6 và khoá mẫu (AC-17-14, AC-17-15) |
| Giao diện | Vitest + Testing Library với engine giả; bàn phím cho mọi thao tác; hai ngôn ngữ |
| E2E bản đóng gói | T-17-33 (mức 0), T-17-43 (mức 1): app thật + trạm chạy từ code trên runner Windows |
| Thử tay | T-17-25, T-17-34, T-17-44: máy Owner hoặc hai máy thật |

**Thử hai người trên một máy:** app khoá theo `AIDEV_HOME` (F16 R22), nên hai `AIDEV_HOME` khác nhau chạy song song được. M1 và M2 thử bằng cách này; chỉ AC-17-01 cần hai máy thật.

`trace-check` đòi test cho INV-22 … INV-24 từ T-17-45, khi 03 §2 và `PHASE_INVS` ghi INV của Phase 3 cùng lúc.

## 9. Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| Gói giao diện vượt trần giữa chừng làm kẹt làn C | Quyết câu hỏi 1 trước T-17-19; mỗi PR làn C ghi số byte tăng thêm |
| Phần lớn task là mức 2 (chạm `contracts`, package dịch vụ, engine, trạm), dễ dồn việc duyệt | PR nhỏ, gom theo đợt; câu hỏi 2 ở §10 |
| Luật ở app và trạm lệch nhau | Một hàm `checkMove` trong `contracts`, trạm quyết cuối; test chạy cùng một bảng ca ở cả hai phía |
| Workflow trong repo đổi thường xuyên làm thẻ "Cần nhận lại" nhiều lần | Đúng theo R11; đo ở sprint thử rồi mới xét đổi |
| Session của thẻ xong khi đang mất mạng rồi thẻ bị trả lại cho người khác | Mã giữ cũ hết hiệu lực, kết quả thành bình luận (R27); AC-17-11 |
| Dữ liệu hết hạn, dòng bị xoá hay sửa | Trạm mở SQLite với `secure_delete = ON`: chỗ trống trong file DB được ghi đè lúc xoá. File ghi tạm của SQLite được dọn lúc trạm khởi động rồi mỗi 10 phút. Bản sao lưu giữ đủ hạn ở R32 |
| Trạm bị tắt giữa lúc ghi | SQLite ghi đồng bộ (`synchronous = FULL`), mỗi lệnh một transaction gồm cả dòng lịch sử và kết quả `commandId` |
| `better-sqlite3` trên Linux | T-17-05 chạy một test mở DB trên runner ubuntu trước khi viết trạm |
| Hai task cùng chạm `engine-host/src/registrars.ts` | Mỗi feature một file nối riêng; F17 chỉ thêm một dòng đăng ký ở T-17-16 |

## 10. Câu hỏi cho Owner

1. **Gói giao diện:** nâng trần từ 1,5 lên **1,75 MiB** bằng một ADR (**đề xuất**), hay cắt bớt gói hiện tại trước. App chạy từ ổ đĩa, không tải qua mạng, nên dung lượng ít ảnh hưởng người dùng;
   còn phần lớn gói nằm ở khung app (873 KB) và màn hội thoại (335 KB), cắt ở đó là sửa code đang chạy tốt. Chọn nâng → T-17-07 là ADR kèm sửa `size-check`. Chọn cắt → T-17-07 là task cắt gói.
2. **Merge PR mức 2 vào `int/p3-board`:** đề xuất giữ cách của Phase 2: review đạt và CI xanh thì phiên được Owner chỉ định merge vào nhánh tích hợp; PR vào `main` vẫn hỏi Owner từng cái.
3. **Phiên nào làm làn nào:** đề xuất ba làn A (trạm), B (engine), C (giao diện, sau #745), và làn D (test tích hợp) mở ở cuối đợt 1. Owner chọn phiên.
4. **Trần hai package mới** (§3): duyệt plan này là duyệt 2 200 và 1 800 dòng.

## 11. Lập sprint (R36–R41)

**Thứ tự:** T-17-76 (tài liệu này và khai báo) → T-17-77 → T-17-78 ở engine, song song với T-17-79 → T-17-80 ở giao diện (dùng engine giả) → T-17-81 thử chung. Chat soạn thẻ, đưa file vào và AI gợi ý làm sau, có đặc tả riêng.

### 11.1 Phần nào nằm ở đâu

| Phần | Nơi đặt |
|---|---|
| Hình dạng kế hoạch, `plannedCard`, `planItemState` (thẻ đi được chưa, còn thiếu gì) | `contracts/src/board/plan.ts`: màn hình và engine cùng gọi, bên trong là `readyGaps` của R5 |
| Lệnh `board.plan.*`, tiến độ lần đưa đi | `contracts/src/api/board.ts` |
| Bảng `board_plan`: `project_id` khoá chính, `rev`, `plan_json`, `send_json`, `updated_at`, `member_id` (người đã nối trạm lúc lưu; lúc nối lại, dòng của người khác bị xoá) | `adapters/store`, migration **012** |
| Giữ bản nháp; gửi theo loạt | gói mới `packages/services/board-plan` (ADR-031) |
| Nối lệnh, cổng gửi tới trạm và bảng đang có | `service-board/src/handlers.ts` |
| Màn hình | `apps/ui/src/screens/board/plan/` |

### 11.2 Gửi theo loạt

`batch.ts` không biết gì về sprint hay thẻ: nhận danh sách bước đã có mã, gửi lần lượt qua cổng `send`, lưu kết quả sau **mỗi** bước, dừng ở lỗi kết nối, bỏ qua mục bị từ chối. Chat soạn thẻ dùng lại phần này để tạo nhiều thẻ.

Lần đưa đi (`send.ts`) đổi kế hoạch thành các bước:

1. `sprint.open`; hoặc `sprint.close` kèm `next` khi người lập chọn đóng sprint đang mở, trong cùng một lệnh của trạm nên không có lúc nào thiếu sprint; hoặc không có bước này khi thêm vào sprint đang mở. Hỏng ở bước này → dừng, chưa thẻ nào đi.
2. Với từng thẻ, theo thứ tự:
   - `card.update` với đúng bản người lập đã xem (`expectedRev` = `rev` của kế hoạch), chỉ khi người hoặc cỡ khác bản trên bảng.
   - `card.move` sang `ready`, `expectedRev` là số bản trạm trả về ở bước trên, hoặc `rev` của kế hoạch khi không có bước trên.

- **Mã và nội dung của mọi lệnh được ghi vào `send_json` trước khi gửi lệnh đầu tiên**, để gửi lại đúng mã với đúng nội dung. Nội dung đi qua cửa gửi duy nhất (che secret) như mọi lệnh khác.
- **Số bản mới sau `card.update`**: trạm trả lời thì engine ghi `rev` trả về vào dòng của thẻ trong `plan_json`, cùng một transaction với `step: 'assigned'`, trước khi gửi `card.move`. Mất câu trả lời thì kế hoạch còn `rev` cũ mà bảng đã có bản mới, nên "Đưa tiếp" gửi lại lệnh cũ với mã cũ **trước** khi so bản: trạm trả đúng kết quả lần trước, kèm số bản. Chỉ thẻ không còn lệnh nào chờ trả lời mới đem so.
- Mở app khi `send_json` còn `sending` → đổi thành `stopped`, chờ người dùng bấm "Đưa tiếp". App không tự gửi.
- Nối lại trạm khi còn lệnh chưa có kết quả → `reason` của lần đưa đi thành `not_joined`. Màn hình thấy `stopped`, `not_joined` trong lúc trạm đang nối thì hiện câu nhắc ở R41.
- Thêm vào sprint đang mở: thẻ sang `ready` thì trạm tự gắn sprint đang mở, nên engine kiểm ngay trước **mỗi lần bắt đầu và đưa tiếp** rằng sprint đang mở đúng là sprint đã chọn. Sprint khác → `stopped`, lý do `sprint_already_open`.
- Kế hoạch đổi trong lúc `stopped` → thẻ nào còn nguyên `rev`, người, cỡ thì giữ mã cũ; thẻ khác có mã mới. Thẻ đã `assigned` thì chỉ còn lệnh chuyển.
- Thẻ đã `ready` ra khỏi `plan` ngay khi trạm trả lời; `send` vẫn giữ để đếm "5/9".

### 11.3 Giao diện

- `plan/model.ts` là hàm thuần: ghép kế hoạch với bảng, đếm khối lượng, chữ Markdown để chép. Trần token dùng `cardTokens`, chỉ tính thẻ giao cho agent.
- Dùng lại: form thẻ để điền mục thiếu, phần chọn chỗ cho thẻ chưa xong của `SprintDialog`, hàm xếp thứ tự của bảng.
- Lưu bản nháp sau mỗi thay đổi, gộp trong nửa giây. `plan_changed` (cửa sổ khác vừa lưu) → tải lại và nói rõ.
- Engine phát tin `plan` sau khi lưu và sau khi bỏ bản nháp, không chỉ lúc đưa đi, để cửa sổ khác của app tự cập nhật. Tin chỉ chở `projectId`; màn hình gọi `board.plan.get` rồi so `rev`: trùng `rev` đang giữ thì bỏ qua, khác thì tải lại. Còn thay đổi chưa lưu thì không ghi đè, xử như `plan_changed`.

### 11.4 Rủi ro

| Rủi ro | Cách giảm |
|---|---|
| Người lập tưởng bấm xong là máy chạy | Màn sau khi đưa đi ghi đang chờ ai nhận (R40) |
| Đưa nhầm cả loạt | Hộp xác nhận nói trước, gồm hai đường bỏ một thẻ đã "Sẵn sàng"; đóng sprint đưa được mọi thẻ về Backlog một lần |
| Hai người cùng lập | Ai đưa trước được trước; bản của người kia báo thẻ nào đã rời Backlog (R38) |
| `service-board` sát trần | Gói riêng, `service-board` chỉ thêm phần nối |

## 12. Thẻ nháp và AI gợi ý (R42–R49)

**Thứ tự:** sau phần lập sprint (§11). Chat trước: T-17-82 → 83 → 84 → **86 (thử AI thật)** → 87 → 88, còn T-17-85 làm song song từ T-17-83. Rồi AI gợi ý: T-17-89 → 90 → 91. File làm sau cùng: T-17-92 → 93. T-17-86 mà cho thấy agent hay trả sai khuôn thì dừng lại, báo Owner trước khi làm giao diện.

### 12.1 Phần nào nằm ở đâu

| Phần | Nơi đặt |
|---|---|
| Khuôn thẻ nháp, đọc khối, kiểm từng thẻ, so tiêu đề, mã gửi | `contracts/src/board/draft*.ts`, hàm thuần; màn hình và engine cùng gọi |
| Ghép tin "Soạn thẻ" và "Nhờ AI gợi ý", tách phần kèm lúc hiện | `contracts/src/board/draft-message.ts` |
| Tạo nhiều thẻ | gói mới `service-board-drafts` (ADR-033), dùng `batch.ts` của T-17-78 |
| Đọc bảng dán, CSV, Markdown; ghép cột | `contracts/src/board/table*.ts`, hàm thuần, không đọc file |
| Màn thẻ nháp, bước ghép cột | `apps/ui/src/screens/board/drafts/` |
| Nút và khối trong chat | màn chat, gọi component của `drafts/` |

Lõi, trạm và giao thức không đổi. Không có migration mới.

### 12.2 Tạo nhiều thẻ

- Trạm nhận mã dạng ULID và nhớ theo từng máy trong 30 ngày. Mã của một thẻ = băm (nguồn, vị trí, nội dung thẻ) viết lại thành dạng đó. Nguồn là session, lần chạy bước và lượt chat (số lượt đếm lại từ 1 khi tiếp tục một chat đã hỏng), hoặc mã băm của file. Nội dung nằm trong mã vì trạm trả kết quả cũ cho mã cũ: sửa thẻ mà giữ mã thì chữ mới bị mất.
- Engine ghi một event **trước khi gửi** (những thẻ nào, mã nào) và một event sau mỗi thẻ tạo xong. Với chat, event gắn session nên còn sau khi mở lại app. Từ file thì không có session: mở lại app thì đưa file vào lại, mã vẫn như cũ.
- Thẻ có mã đã ghi mà chưa có kết quả: gửi lại nguyên lệnh cũ trước khi so tiêu đề. So trước thì thấy chính thẻ vừa tạo và báo nhầm là trùng. Màn hình khoá phần sửa của thẻ đó cho tới khi biết kết quả.
- `batch.ts` có hai cách gặp từ chối: lập sprint thì bỏ qua thẻ đó và đi tiếp (R41), tạo thẻ thì dừng (R45).

### 12.3 Rủi ro

| Rủi ro | Cách giảm |
|---|---|
| Agent trả sai khuôn nhiều lần | T-17-86 đo trên ba repo, với Claude và Codex, trước khi làm giao diện |
| File trong repo xúi agent viết thẻ xấu | Người dùng xem trọn thẻ lúc tạo, người phụ trách xem lại lúc nhận; agent không có đường tạo thẻ |
| Đổi máy hoặc vào lại trạm làm mã cũ mất tác dụng | So tiêu đề ngay trước khi gửi, trùng thì hỏi |
| Tạo hàng loạt làm rác bảng | 20 thẻ mỗi lần soạn, 200 dòng mỗi lần đưa file, chỉ vào Backlog |
| Thẻ sau chạy khi thẻ trước chưa gộp | Nhắc ở màn và trong yêu cầu (R46); máy tự chặn để sau, vì phải đổi trạm |
