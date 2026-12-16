// @aidev/service-decisions — Decider (F14): dựng state, bảng điểm built-in, điều phối 02 §5b.
// Khung do T-06-44 tạo (ADR-014 §2, §4: trần `size-check` 900 dòng, mức rủi ro 2). Task sau chỉ thêm code vào package này,
// không tạo lại khung; `engine-host` chỉ đăng ký handler khi task của feature chủ cần.
import type { KernelRouter } from '@aidev/kernel';

/** Đăng ký handler của `service-decisions` lên router. Chưa có handler nào (khung rỗng, T-06-44). */
export function registerDecisionsHandlers(_router: KernelRouter): void {
  // Chưa có handler: `decisions.list`, `decisions.status`, `decision.test` do task F14 thêm.
}
