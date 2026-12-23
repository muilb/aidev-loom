# ADR-016 — Trần `service-memory` 3 000 dòng
Trạng thái: proposed (Owner chọn hướng "nâng trần" ngày 2026-12-23 trong chat Claude Duet; con số 3 000 là đề xuất trong ADR này, accepted khi Owner duyệt và merge PR)      Ngày: 2026-12-23

Thay thế (supersedes): hàng `service-memory` của bảng ADR-014 §4 (trần 2 000). Phần còn lại của ADR-014 và ADR-015 giữ nguyên.
Nội dung ADR-014 không sửa, chỉ dòng trạng thái (03 §4.2).

## Bối cảnh
- ADR-014 §4 giữ trần `service-memory` 2 000 theo plan F15 (dự kiến ~1 720 cuối Phase 2). Plan F15 §4 ghi "đề xuất lại trần bằng
  ADR khi soạn plan Phase 3, không nâng ở Phase 2".
- Đo bằng `scripts/size-check.ts` ngày 2026-12-23: `int/p2-2a` sau #495 là **1 849**; thêm #506 (`score@1`) là 1 969; thêm #508
  (`MemoryService.select`, T-15-10) là **2 185**, nên #508 đỏ ở `pnpm size`.
- So với dự kiến của plan, phần đã làm lớn hơn chủ yếu ở index (~470 so với ~250: tách `index-store` / `index-view`, BM25 tính
  trong tập version đang mở), lint (~370 so với ~150: so glob trong glob có trần số bước, T-15-13) và khe snapshot (~110, plan
  chưa tính riêng).
- Phase 2 còn T-15-07 (cần xác minh, plan ~80), T-15-12 (đo đọc thêm), T-15-15 (eval, ~100), T-15-16 (handler query, ~100). Nếu
  vượt dự kiến như phần đã làm (~25 %), cuối Phase 2 khoảng **2 550–2 650** dòng.

## Quyết định
1. Trần `@aidev/service-memory` là **3 000** dòng. Mức cảnh báo 90 % là **2 700**. Nâng tiếp vẫn cần ADR.
2. Plan Phase 3 của F15 (consolidator, 5 điểm Jev, `wiki`, holdout) vẫn phải ghi số dòng dự kiến; tổng dự kiến vượt 2 700 thì plan
   đó đề xuất tách package (ví dụ phần truy xuất: index, chiến lược, `Packer`, `select`) hoặc ADR mới, quyết ở bước plan.
3. Trần các package khác không đổi.

## Phương án đã cân nhắc
- **Tách package ngay** (phần truy xuất thành package dịch vụ riêng). Đúng hướng lâu dài nhưng cần ADR theo ADR-013 §4 và thêm một
  vòng sửa, review trong lúc T-15-19 (đo memory với Claude thật) đang chờ #508. Để dành cho plan Phase 3.
- **Chuyển `createMemoryGateway` sang `engine-host`** (không có trần). Không cần ADR nhưng đặt logic chọn memory ngoài package
  memory, các task sau (eval, handler query) lại gặp cùng vấn đề.
- **Rút gọn code để vừa 2 000.** Phải bỏ bớt kiểm tra hoặc gộp file chỉ để đếm dòng; không chọn.

## Hệ quả
- 01 §3.2 ghi trần mới (cùng PR với ADR này).
- `scripts/size-check.ts` và `scripts/test/gates.test.ts` sửa trong một PR code riêng như ADR-015 (03 §7).
- Sau khi cả hai PR vào `main` và đồng bộ xuống `int/p2-2a`, #508 hết đỏ ở `pnpm size`.
- Cuối Phase 2 dự kiến ~2 600 / 3 000 (~87 %), dưới mức cảnh báo.
