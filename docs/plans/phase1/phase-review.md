# Phase 1: kết quả buổi review phase (P1-3)

Buổi review phase của Phase 1 (README v2 §6.3, 03 §6; việc P1-3 ở [kế hoạch Phase 2 §1](../phase2/README.md)). Ngày
2026-12-16, Owner xem số liệu do agent local gom trên máy Windows của Owner và quyết trong chat với agent đó. Phần demo
trên Windows của buổi review đã làm riêng ở P1-2 ngày 2026-12-15
([trial-findings](trial-findings.md#demo-p1-2-ngày-2026-12-15-đạt)).

**Kết quả: Owner chốt phạm vi Phase 2 (cổng G4 đạt). P1-1, P1-2, P1-3 đều xong nên M-P1 (thoát Phase 1) đạt ngày
2026-12-16.**

## 1. Quyết định của Owner

| # | Việc | Quyết định |
|---|---|---|
| 1 | Phạm vi Phase 2 (đóng băng, 03 §6) | **Chốt** đúng danh sách ở §2 dưới đây: một phase chạy theo sóng (Q3 của kế hoạch Phase 2), các feature Phase 2 tính là một mục WIP và ghi là change request 1/3 của Phase 2 (Q4) |

Các việc nêu ở buổi review mà Owner chưa quyết nằm ở §5.

## 2. Phạm vi Phase 2 đã chốt

Nguồn chuẩn vẫn là dòng "Theo phase" ở §7 của từng spec và `tasks.md` của từng feature; bảng này chỉ ghi lại thứ đã chốt.

| Nhóm | Feature |
|---|---|
| Làm ở Phase 2 | F05 (xem, chỉ đọc), F06 (đủ), F08, F09, F10, F13 (phần Phase 2), F14 (nền tảng, `decide`, gợi ý phạm vi), F15 (contract, lấy ra, đo) |
| Phần dời từ Phase 1 | F01, F02, F03, F04, F12, F16 |
| Ngoài Phase 2 | F07 (Phase 3), F11 (Phase 4); memory cho chat (F04 R10) và phần "mục do Jev chọn" của AC-03-13 đã dời sang Phase 3 ngày 2026-12-15 |

- Khối lượng lúc chốt: 228 task Phase 2, đều `todo` (220 `duet`, 8 `local`); 77 task Phase 1 `done`.
- Tiêu chí thoát: 5 tiêu chí ở kế hoạch Phase 2 §3, không đổi.
- Phạm vi chốt đúng danh sách của kế hoạch, nên ba ý tưởng đang có trong [`ideas.md`](../../v2/ideas.md) không vào Phase 2.
- Từ lúc chốt, ý tưởng mới ghi vào `ideas.md`; sửa spec đã `approved` tính vào ngân sách 3 change request của phase (03 §6).

## 3. Chỉ số sức khỏe (03 §6)

Đo trên `main` @ `74883a3` ngày 2026-12-16: `pnpm size`, `trace-check`, log của lần chạy `ci` xanh mới nhất trên `main`,
và danh sách run / PR của GitHub.

| Chỉ số | Giá trị | Ghi chú |
|---|---|---|
| LOC lõi `packages/kernel` | 3 446 / 6 000 | Trước khi tách (ADR-013) là 5 490 / 6 000 |
| LOC `packages/services/project` | 663 / 1 600 | |
| LOC `packages/services/diagnostics` | 372 / 600 | Sát trần nhất (62 %) |
| LOC `packages/services/views` | 324 / 1 400 | |
| LOC `packages/services/agents` | 298 / 1 000 | |
| LOC `packages/services/workflow-catalog` | 220 / 1 000 | |
| LOC `packages/services/settings` | 170 / 500 | |
| File lớn nhất | 372 dòng | `packages/providers/provider-testkit/src/contract.ts`; trần 400 dòng / file |
| Số ADR | 14 | Mục tiêu v1 ≤ 30 (03) |
| AC và INV | 320 AC `approved`, 21 INV | 109 file test có ghi ID |
| ID bắt buộc của Phase 1 có test | 94 / 94 | `trace-check --phase 1` xanh |
| ID bắt buộc tới hết Phase 2 có test | 103 / 214 | Còn 111, vì chưa có code Phase 2 |
| Test | 1 269 đạt, 32 bỏ qua (166 file) | 31 test bỏ qua là test provider thật (`real.test.ts` của Claude và Codex), chỉ chạy trên máy Owner |
| Coverage | 89,55 % statements, 91,74 % dòng | Ngưỡng 85 % |
| Test bị cách ly | 0 | 3 test tự bỏ qua theo máy (ổ đĩa tắt tên 8.3, không có quyền tạo symlink) |
| Thời gian `ci` | trung vị 3,8 phút (2,9 – 7,2) | 30 lần xanh gần nhất, phần lớn là PR tài liệu |
| Thời gian `e2e` | trung vị 2,1 phút (1,5 – 2,3) | Như trên |
| `ci` trên `main` | 93 xanh, 1 đỏ, 6 bị huỷ | 100 lần gần nhất |
| `e2e` trên `main` | 97 xanh, 3 đỏ | 100 lần gần nhất; hai test chập chờn đã sửa ở PR #149, #150 |
| Bundle renderer | 948 972 B | |

## 4. Luồng PR và uỷ quyền duyệt (03 §11.5)

Từ 2026-12-09 tới 2026-12-16 (PR #1 – #155):

| Chỉ số | Giá trị |
|---|---|
| PR đã merge | 155; không PR nào đóng mà không merge |
| Revert | 0 |
| Mức 2 (`risk:2`) | 130 PR (84 %); từ lúc mở tới lúc merge: trung vị 1,9 giờ, lâu nhất 19,4 giờ |
| Mức 1 (`risk:1`) | 23 PR; trung vị 0,3 giờ, lâu nhất 4,0 giờ |
| Mức 0 (`risk:0`) | 2 PR; trung vị 0,3 giờ |
| Tỉ lệ Approver trùng với Owner | Chưa có số liệu: `docs/approvals.log.md` chưa có dòng nào, job `shadow` bỏ qua vì repo chưa có secret `OPENAI_API_KEY` |

## 5. Việc nêu ở buổi review, Owner chưa quyết

1. **Cách tính ngân sách change request của Phase 2.** Các chỗ sửa spec đã `approved` ngày 2026-12-15 (dòng "Theo phase"
   của F03 cho AC-03-13, F04 R10 dời Phase 3, 02 §2.2 thêm `queued → paused`) có tính vào 3 lượt hay không. Chưa có sổ ghi
   change request của phase.
2. **Câu hỏi mở đang chặn task** (cột Phụ thuộc của `tasks.md`): Q2-F06-2 (T-06-16), Q-F08-1 (T-08-01), Q-F09-2 (T-09-01)
   chặn làn 0 (**Owner chốt cả ba theo đề xuất ngày 2026-12-16**, ghi ở plan F06 / F08 / F09 và 02 §4, §6.1, §11); Q6-F06-6 (T-06-22), Q9-F06-9 (T-06-42), Q-F08-2 (T-08-08), Q-F09-3 (T-09-11), Q-F10-1 (T-10-08), Q-F10-2
   (T-10-13) chặn các sóng sau.
3. **Approver shadow.** Muốn có số liệu để uỷ quyền mức 0 / 1 (03 §11.4) thì job cần secret `OPENAI_API_KEY`; quyết định
   Q6 của kế hoạch Phase 2 hiện để khoá chỉ ở máy Owner.

## 6. Việc kéo theo cho các phiên khác

- **Phiên spec:** ghi ngoại lệ WIP của Phase 2 (change request 1/3) vào 03 §6, cạnh ngoại lệ của Phase 1. PR này không
  sửa `docs/v2`.
- **Phiên điều phối:** G1 – G4 đều đạt, làn 0 (kế hoạch Phase 2 §6) bắt đầu được.
- **Cần đối chiếu:** kế hoạch Phase 2 §4 ghi "khoảng 165 AC" cho Phase 2; `trace-check` tính 120 ID bắt buộc mới của
  Phase 2 (214 trừ 94 của Phase 1, gồm cả INV). Chưa đối chiếu theo từng feature.
- **`trace-check` trong CI** vẫn chạy `--phase 1`; chuyển sang `--phase 2` chờ câu Q9-F06-9.
