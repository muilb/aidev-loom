// @aidev/service-memory — memory dự án (F15): nguồn `team` / `episodes` / `personal`, index, `score@1` / `navigate@1`,
// `Packer`, đo `memory_usage`, lint, eval; cài đặt interface của ADR-011 (khai ở `contracts`).
// Khung do T-15-02 tạo (ADR-013 §2, §4: trần `size-check` 2 000 dòng, mức rủi ro 2). Phụ thuộc theo Q1-F15-1: chỉ
// `@aidev/contracts`, `@aidev/kernel` (API công khai), npm `yaml`; không import package dịch vụ nào (`services-dag`).
import type { KernelRouter } from '@aidev/kernel';

/**
 * Cổng engine-host nối cho `service-memory`. Chưa có cổng nào (khung T-15-02); task sau thêm trường tuỳ chọn:
 * `MemoryTreeReader` (T-15-03, cài bằng `adapters/git`), DB / `ProjectLookup` (T-15-04 trở đi).
 */
export interface MemoryDeps {
  /** Lỗi không làm hỏng request (ví dụ mục memory sai định dạng, F15 R18): engine-host ghi log. */
  readonly onError?: (err: unknown) => void;
}

/** Đăng ký handler của `service-memory` lên router. Chưa có handler nào (khung rỗng, T-15-02). */
export function registerMemoryHandlers(_router: KernelRouter, _deps: MemoryDeps = {}): void {
  // Chưa có handler: `memory.list / get / usage / tryRetrieve / metrics / lint`, `memory.eval.run` do task F15 thêm.
}
