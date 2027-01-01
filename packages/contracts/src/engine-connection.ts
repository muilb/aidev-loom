// Kết nối tới engine của app desktop (01 §2, §4; 02 §11 "Mất kết nối engine"; F16 R29).
// Không phải topic của `EngineApi`: engine không tự báo được cái chết của chính nó. Main theo dõi tiến trình engine
// và báo qua bridge riêng `window.aidev.engine`. Một bộ tên cho main, preload và UI.
import { z } from 'zod';

/** `reason` của lỗi API `internal` khi không có engine để nhận lời gọi (engine thoát, đang chạy lại; 02 §13). */
export const ENGINE_UNAVAILABLE = 'engine_unavailable';

/**
 * - `starting`: main đang mở engine (lần đầu hoặc chạy lại), chưa nhận lời gọi;
 * - `ready`: engine đã sẵn sàng, topic đã được đăng ký lại;
 * - `down`: engine thoát hoặc báo lỗi không chạy tiếp được; xem `restarting`;
 * - `stopped`: app đang thoát, main đã dừng engine.
 */
export const ENGINE_CONNECTION_STATES = ['starting', 'ready', 'down', 'stopped'] as const;
export type EngineConnectionState = (typeof ENGINE_CONNECTION_STATES)[number];

/** Vì sao engine `down`: tiến trình thoát (`exited`) hay engine báo `fatal` (vd. lúc khởi động). */
export const ENGINE_DOWN_CAUSES = ['exited', 'fatal'] as const;

/** Mã engine báo trong `fatal` khi dữ liệu do bản app mới hơn ghi. Engine không đổi gì trong DB. */
export const STORE_SCHEMA_TOO_NEW = 'store_schema_too_new';

/** Lỗi mà mở lại engine cũng vẫn vậy, và người dùng tự xử lý được. `data_too_new`: dữ liệu do bản app mới hơn ghi, cần cập nhật app. */
export const ENGINE_DOWN_PROBLEMS = ['data_too_new'] as const;

export const EngineConnectionSchema = z
  .strictObject({
    state: z.enum(ENGINE_CONNECTION_STATES),
    /** Lần mở engine của app, từ 1; tăng mỗi lần main mở engine mới. Renderer so số này để biết cần đọc lại. */
    generation: z.number().int().positive(),
    /** Chỉ khi `down`. */
    cause: z.enum(ENGINE_DOWN_CAUSES).optional(),
    /** Chỉ khi `down`: main sẽ tự mở lại (`true`) hay đã thôi, chờ người bấm "Thử lại" (`false`). */
    restarting: z.boolean().optional(),
    /** Chỉ khi `down` vì `fatal` và main không tự mở lại. Vắng = không biết rõ nguyên nhân. */
    problem: z.enum(ENGINE_DOWN_PROBLEMS).optional(),
    /** Chỉ khi `ready`: lúc app nâng dữ liệu mà không giữ được bản cũ (F16 R32). Còn tới khi thoát app; màn hình nhớ giá trị này khi người dùng đã đóng dòng báo. */
    oldDataNotKeptAt: z.number().int().nonnegative().optional(),
    /** Chỉ khi `starting`: đang chép dữ liệu cũ trước khi nâng, và việc này đã lâu (F16 R32). */
    copyingOldData: z.literal(true).optional(),
  })
  .refine((c) => [c.cause, c.restarting].every((v) => (v !== undefined) === (c.state === 'down')), {
    message: 'cause_restarting_only_when_down',
    path: ['state'],
  })
  .refine((c) => c.problem === undefined || (c.cause === 'fatal' && c.restarting === false), { message: 'problem_only_when_given_up', path: ['problem'] })
  .refine((c) => c.oldDataNotKeptAt === undefined || c.state === 'ready', { message: 'old_data_only_when_ready', path: ['oldDataNotKeptAt'] })
  .refine((c) => c.copyingOldData === undefined || c.state === 'starting', { message: 'copying_only_when_starting', path: ['copyingOldData'] });
export type EngineConnection = z.infer<typeof EngineConnectionSchema>;

/**
 * Engine không bị ngắt: đã sẵn sàng, hoặc đang mở lần đầu của app (lời gọi chờ tới khi engine sẵn sàng, như lúc mở app).
 * `down`, `stopped`, hay đang mở lại sau khi bị ngắt (`starting` với `generation` > 1) → `false`.
 */
export function isEngineUp(c: EngineConnection): boolean {
  return c.state === 'ready' || (c.state === 'starting' && c.generation === 1);
}
