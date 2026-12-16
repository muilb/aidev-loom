// @aidev/service-audit — audit (F13 R4, R6, R9): xác minh chuỗi, xuất JSONL đã che secret, giữ và dọn dữ liệu.
// Khung do T-06-44 tạo (ADR-014 §2, §4: trần `size-check` 1 000 dòng, mức rủi ro 2). Task sau chỉ thêm code vào package này,
// không tạo lại khung; `engine-host` chỉ đăng ký handler khi task của feature chủ cần.
import type { KernelRouter } from '@aidev/kernel';

/** Đăng ký handler của `service-audit` lên router. Chưa có handler nào (khung rỗng, T-06-44). */
export function registerAuditHandlers(_router: KernelRouter): void {
  // Chưa có handler: `audit.verify` và job xuất / dọn do task F13 thêm.
}
