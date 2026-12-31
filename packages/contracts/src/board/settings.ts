// `settings.board`: trạm và giới hạn nhận việc của máy này (F12 R26, F17 R12, R13, R17). Khoá máy không nằm ở đây: main cất riêng
// (R31), nên `settings.get` và gói chẩn đoán không có nó.
import { z } from 'zod';
import { IdSchema, TimestampSchema } from '../common.ts';
import { StationNameSchema } from './station-view.ts';

/** Chỉ HTTPS, chỉ máy và cổng: không đường dẫn, không tên hay mật khẩu (R2). */
export const StationAddressSchema = z.url().max(300).regex(/^https:\/\/[^\s/?#@]+$/i, 'station_address');
/** SHA-256 dạng hex viết thường, không dấu ngăn. */
export const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);
/** Dấu nhận dạng của chứng chỉ. */
export const CertFingerprintSchema = Sha256Schema;
/** Chia nhóm bốn ký tự cho dễ so bằng mắt: trạm và app phải hiện giống nhau. */
export const groupFingerprint = (fingerprint: string): string => fingerprint.replace(/.{4}(?=.)/g, '$& ');

/** Mức 0: chỉ chạy khi bấm "Bắt đầu"; mức 1: máy tự lấy thẻ đã nhận (R12). */
export const TakeLevelSchema = z.union([z.literal(0), z.literal(1)]);
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
/** Giờ của máy; `from` sau `to` là chạy qua nửa đêm. */
export const RunHoursSchema = z.strictObject({ from: clock, to: clock }).refine((h) => h.from !== h.to, { message: 'empty_hours', path: ['to'] });

/** Phần người dùng sửa ở Settings › Trạm, qua `settings.update`. */
const editable = {
  address: StationAddressSchema.nullable(),
  level: TakeLevelSchema,
  /** `null` = cả ngày. */
  hours: RunHoursSchema.nullable(),
  /** Số session từ thẻ cùng chạy hoặc xếp hàng. */
  maxSessions: z.number().int().min(1).max(8),
  /** Trần token mỗi ngày của các session từ thẻ. */
  dailyTokens: z.number().int().min(100_000).max(1_000_000_000),
};
export const BoardSettingsSchema = z.strictObject({
  ...editable,
  /** Chứng chỉ đã xác nhận. Chỉ `board.confirmCert` ghi; đổi địa chỉ thì vẫn giữ, nên trạm lạ ở địa chỉ mới bị từ chối (R2b). */
  cert: z.strictObject({ pem: z.string().min(1).max(8192), fingerprint: CertFingerprintSchema }).nullable(),
  /** Danh tính trạm cấp khi tham gia. Chỉ `board.join` / `board.leave` ghi. */
  joined: z.strictObject({ stationName: StationNameSchema, memberId: IdSchema, memberName: StationNameSchema, deviceId: IdSchema }).nullable(),
  /** Chỉ `board.pause` / `board.resume` ghi; còn sau khi mở lại app (R17). */
  paused: z.boolean(),
  /** Lần cuối bấm "Nhận tiếp": việc lỗi trước lúc này không tính nữa (R13). Chỉ `board.resume` ghi. */
  resumedAt: TimestampSchema.nullable().default(null),
});
export type BoardSettings = z.infer<typeof BoardSettingsSchema>;
/** `settings.update` nhóm `board`: không có `cert`, `joined`, `paused`, `resumedAt` nên gửi chúng là `invalid_input`. */
export const BoardSettingsPatchSchema = z.strictObject(editable).partial();

export const DEFAULT_BOARD_SETTINGS: BoardSettings = {
  address: null, level: 1, hours: null, maxSessions: 1, dailyTokens: 10_000_000, cert: null, joined: null, paused: false, resumedAt: null,
};

/** Project tương ứng trên trạm (`projects.settings_json.board`, R3); `null` = chưa ghép. */
export const ProjectBoardSettingsSchema = z.strictObject({ stationProjectId: IdSchema });
