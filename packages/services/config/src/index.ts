// @aidev/service-config — config: đọc `.aidev/` ở commit cấu hình, tin cậy lệnh INV-21, plugin snapshot.
// Khung do T-06-44 tạo (ADR-014 §2, §4: trần `size-check` 1 200 dòng, mức rủi ro 2). Task sau chỉ thêm code vào package này,
// không tạo lại khung; `engine-host` chỉ đăng ký handler khi task của feature chủ cần.
import type { KernelRouter } from '@aidev/kernel';

/** Đăng ký handler của `service-config` lên router. Chưa có handler nào (khung rỗng, T-06-44). */
export function registerConfigHandlers(_router: KernelRouter): void {
  // Chưa có handler: đọc `.aidev/`, tin cậy lệnh và plugin snapshot do task F08, F10, F12, F06 thêm.
}
