// kernel/session — vòng đời session, state machine 02 §2.2. Luồng A điền (docs/plans/phase1 README §4); làn 0 chỉ tạo sẵn để export và đăng ký.
import type { KernelRouter } from '../services.ts';

/** Đăng ký handler command / query của module (README §5). Chưa có handler nào ở làn 0. */
export function registerSessionHandlers(_router: KernelRouter): void {}
