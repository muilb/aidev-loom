// Guard hook do người dùng viết (02 §7.3 bước 4, F12 R17). Cùng một shape cho guard cấp app (`security.guards`) và
// mục của `.aidev/guards.yaml` (schema file do T-12-45 khai, dùng lại `GuardDefSchema`).
import { z } from 'zod';
import { GuardNameSchema } from './event-payloads.ts';

export const GUARD_MODES = ['persistent', 'spawn'] as const;
/** Timeout một guard, giây (02 §7.3: tối đa 10). */
export const GUARD_TIMEOUT_MAX_SEC = 10;
/** Số guard tối đa trong một danh sách. */
export const GUARDS_MAX = 32;

/** Một guard: `run` là argv (không qua shell); `match.tools` vắng hoặc rỗng = mọi tool; `mode` mặc định `persistent`. */
export const GuardDefSchema = z.strictObject({
  name: GuardNameSchema,
  match: z.strictObject({ tools: z.array(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/)).max(64).optional() }).optional(),
  run: z.array(z.string().min(1).max(4096)).min(1).max(64),
  mode: z.enum(GUARD_MODES).default('persistent'),
  timeout: z.number().int().min(1).max(GUARD_TIMEOUT_MAX_SEC),
});
export type GuardDef = z.infer<typeof GuardDefSchema>;

/** Guard cấp app (Settings › Bảo mật, F12 R17): thêm cờ bật / tắt. Thứ tự trong mảng = thứ tự chạy. */
export const AppGuardSchema = GuardDefSchema.extend({ enabled: z.boolean() });
export type AppGuard = z.infer<typeof AppGuardSchema>;

/** Danh sách guard: tên không trùng (event `tool_blocked {guard}` cần tên duy nhất). */
export function uniqueGuardNames<T extends { name: string }>(schema: z.ZodType<T>) {
  return z
    .array(schema)
    .max(GUARDS_MAX)
    .refine((gs) => new Set(gs.map((g) => g.name)).size === gs.length, { message: 'tên guard bị trùng' });
}
