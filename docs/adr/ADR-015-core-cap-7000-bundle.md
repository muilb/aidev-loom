# ADR-015 — Trần lõi `kernel` 7 000 dòng và bundle renderer 1,5 MiB
Trạng thái: accepted (Owner duyệt 2026-12-21 trong chat Claude Code: "Đồng ý tất cả" cho đề xuất trần lõi 7 000 và bundle 1,5 MiB); §1, §2 (trần lõi) superseded by [ADR-017](ADR-017-core-cap-9000.md) (khi Owner merge); §3 (bundle renderer) superseded by [ADR-021](ADR-021-renderer-bundle-1750k.md) (khi Owner merge)      Ngày: 2026-12-21

Thay thế (supersedes): ADR-014 §1 (trần lõi 6 000, mức cảnh báo 5 400) và hàng `kernel` của bảng ADR-014 §4. Phần còn lại của
ADR-014 giữ nguyên, gồm trần của mọi package dịch vụ. Nội dung ADR-014 không sửa, chỉ dòng trạng thái (03 §4.2).

## Bối cảnh
- **Lõi.** ADR-014 §3 dự kiến lõi cuối Phase 2 khoảng 5 100 dòng. Đo trên `int/p2-2a` ngày 2026-12-21 (`5829a89`): **5 994 / 6 000**,
  khi vẫn còn task lõi của Phase 2 chưa làm: T-03-07, T-03-08, T-06-22, T-06-23, T-06-45, T-12-25, T-14-15. Các task của F14 phụ
  thuộc T-14-15 cũng phải chờ.
- **Bundle renderer.** Trần 1 MiB (1 048 576 B) đặt từ Phase 1. Bundle trên `int/p2-2a` là 1 042 161 B (99,4 %); PR #312 thêm
  khoảng 13 KB nên vượt. `size-check` cộng mọi file JS + CSS trong `apps/ui/dist`, nên tải lười không làm số đo giảm.

## Quyết định
1. Trần lõi `@aidev/kernel` là **7 000** dòng, không gắn với phase như ADR-014. Mức cảnh báo 90 % là **6 300**. Nâng tiếp vẫn cần ADR.
2. Plan chạm lõi vẫn ghi số dòng dự kiến; tổng dự kiến vượt **6 300** thì plan đó đề xuất tách tiếp hoặc ADR, quyết ở bước plan.
3. Bundle renderer (JS + CSS trong `apps/ui/dist`) ≤ **1,5 MiB** (1 572 864 B). Cách đo giữ nguyên.
4. Trần của các package dịch vụ không đổi. `service-config` (1 197 / 1 200) và `service-review` (~593 / 600) cần quyết định riêng.

## Phương án đã cân nhắc
- **Dời bớt code lõi sang package dịch vụ, giữ 6 000.** Phần còn lại của Phase 2 (cổng Decider, guard script, huỷ bước, budget) cần
  chạy trong lõi hoặc trong transaction, nên dời được ít và làm chậm các task đang chờ. Đòn bẩy dự phòng của ADR-014 §3 (dời
  `events/verify.ts`) vẫn còn.
- **Giảm bundle, giữ 1 MiB** (tách chuỗi locale, chỉ đo chunk khởi động). App chạy cục bộ, không tải qua mạng, nên lợi ích nhỏ so với
  việc mọi PR UI phải chờ. Có thể làm sau.

## Hệ quả
- 01 §3.2, 03 §5, `README.md` và kế hoạch Phase 2 ghi trần mới (cùng PR với ADR này).
- `scripts/size-check.ts` và `scripts/test/gates.test.ts` sửa trong một PR code riêng (03 §7).
- Mức cảnh báo lõi tạm tắt: 5 994 dòng thấp hơn 6 300.
