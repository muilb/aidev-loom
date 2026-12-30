// Dữ liệu trạm trả cho app: ảnh chụp bảng, dòng thay đổi, chi tiết thẻ (F17 §6, plan F17 §5.1). Mã giữ và khoá máy không
// bao giờ nằm ở đây: mã giữ chỉ trả cho đúng máy vừa giữ thẻ (`station-api.ts`).
import { z } from 'zod';
import { IdSchema, TimestampSchema } from '../common.ts';
import { CARD_LIMITS, CardSchema, CardStateSchema, SprintSchema } from './card.ts';

export const STATION_LIMITS = {
  name: 100, comment: 4000, step: 100, members: 50, devices: 20, projects: 200, cards: 5000, sprints: 200,
  /** Bình luận và dòng lịch sử mới nhất của một thẻ (INV-11). */
  cardLog: 500,
} as const;

/** Tên người, máy, project, trạm: một dòng, không trống. */
export const StationNameSchema = z.string().trim().min(1).max(STATION_LIMITS.name).regex(/^[^\r\n]*$/, 'single_line');

/** Phần trước `@` chỉ được là `git` của ssh: chỗ đó có thể là tên người, mật khẩu hoặc token. */
function hasLogin(url: string): boolean {
  const m = /^(?:([a-z][a-z0-9+.-]*):\/\/)?([^/?#]*)@/i.exec(url);
  return m !== null && (m[2] !== 'git' || /^https?$/i.test(m[1] ?? ''));
}
/** Địa chỉ repo đã bỏ thông tin đăng nhập (F17 §6). */
export const RepoUrlSchema = z.string().trim().min(1).max(2048).refine((u) => !hasLogin(u), { message: 'credentials' });

/** Ký hiệu project ở đầu số việc: `WS` của `WS-12`. */
export const ProjectKeySchema = z.string().regex(/^[A-Z][A-Z0-9]{1,9}$/);
export const StationProjectSchema = z.strictObject({
  id: IdSchema, key: ProjectKeySchema, name: StationNameSchema, repoUrl: RepoUrlSchema.nullable(),
});
export type StationProject = z.infer<typeof StationProjectSchema>;

export const StationMemberSchema = z.strictObject({
  id: IdSchema,
  name: StationNameSchema,
  devices: z.array(z.strictObject({ id: IdSchema, name: StationNameSchema })).max(STATION_LIMITS.devices),
});

export const CommitIdSchema = z.string().regex(/^[0-9a-f]{40,64}$/);
/** Máy đang giữ thẻ và tiến độ nó báo (R15, R18). */
export const ClaimProgressSchema = z.strictObject({
  /** Tên bước hiện tại; `null` = chưa tới bước nào, hoặc việc tự làm. */
  step: z.string().min(1).max(STATION_LIMITS.step).nullable(),
  waitingApproval: z.boolean(),
  branch: z.string().min(1).max(255).nullable(),
  commit: CommitIdSchema.nullable(),
  /** Kết quả check: chỉ đạt hay trượt, không có đầu ra. */
  checks: z.enum(['passed', 'failed']).nullable(),
});
export const ClaimViewSchema = ClaimProgressSchema.extend({
  memberId: IdSchema,
  deviceId: IdSchema,
  claimedAt: TimestampSchema,
  lastSeenAt: TimestampSchema,
  /** Quá 30 phút không nối và không gửi gì (R26). Trạm tính, vì chỉ trạm biết máy đó còn nối hay không. */
  lost: z.boolean(),
});
export type ClaimView = z.infer<typeof ClaimViewSchema>;

/** Thẻ kèm máy đang giữ; `claim: null` = không máy nào giữ (INV-24: tối đa một). */
export const BoardCardSchema = z.strictObject({ card: CardSchema, claim: ClaimViewSchema.nullable() });
export type BoardCard = z.infer<typeof BoardCardSchema>;

/** Mã đợt dữ liệu, đổi mỗi lần khôi phục bản sao lưu: khác mã đang có thì app tải lại cả bảng (R32). */
export const EpochSchema = IdSchema;
/** Số thứ tự thay đổi, tăng dần trong một project. */
export const SeqSchema = z.number().int().nonnegative();

/** `GET /v1/projects/:id/board`. */
export const BoardSnapshotSchema = z.strictObject({
  epoch: EpochSchema,
  /** Thay đổi cuối đã nằm trong ảnh chụp; nghe tiếp từ số này. */
  seq: SeqSchema,
  project: StationProjectSchema,
  members: z.array(StationMemberSchema).max(STATION_LIMITS.members),
  sprints: z.array(SprintSchema).max(STATION_LIMITS.sprints),
  cards: z.array(BoardCardSchema).max(STATION_LIMITS.cards),
});
export type BoardSnapshot = z.infer<typeof BoardSnapshotSchema>;

export const CardCommentSchema = z.strictObject({
  id: IdSchema, cardId: IdSchema, memberId: IdSchema, at: TimestampSchema, text: z.string().min(1).max(STATION_LIMITS.comment),
  /** Trạm ghi từ kết quả gửi bằng mã giữ cũ (R27), không phải người gõ. */
  fromStaleClaim: z.boolean(),
});

/** Có trong `fields` của `card.update` khi điều kiện xong vừa thêm là do AI đề xuất (R49). Là một tên trong `fields` để app cũ vẫn đọc được lịch sử. */
export const SUGGESTED_CRITERIA_FIELD = 'criteria.suggested';

/** Một dòng lịch sử (R34): ai, máy nào, lúc nào, đổi gì. */
export const HistoryEntrySchema = z.strictObject({
  seq: SeqSchema, at: TimestampSchema, memberId: IdSchema, deviceId: IdSchema,
  /** Tên lệnh đã đổi thẻ, ví dụ `card.update`. */
  action: z.string().regex(/^[a-z]+\.[a-z]+$/).max(64),
  /** Tên các trường đã đổi, không kèm nội dung. */
  fields: z.array(z.string().min(1).max(40)).max(20),
  moved: z.strictObject({ from: CardStateSchema, to: CardStateSchema }).nullable(),
  reason: z.string().max(CARD_LIMITS.reason).nullable(),
});

/** `GET /v1/cards/:id/log`: tải riêng khi mở thẻ, để ảnh chụp bảng không phình theo số bình luận. */
export const CardLogSchema = z.strictObject({
  comments: z.array(CardCommentSchema).max(STATION_LIMITS.cardLog),
  history: z.array(HistoryEntrySchema).max(STATION_LIMITS.cardLog),
});
export type CardLog = z.infer<typeof CardLogSchema>;
/** Tham số của `GET /v1/cards/:id/log`, đọc từ chữ trong đường dẫn. Sai dạng, kể cả rỗng → trạm trả `invalid_input`. */
export const CardLogQuerySchema = z.object({ historyAfter: z.string().regex(/^\d+$/).transform(Number).pipe(SeqSchema).optional() });

/** Một thay đổi trạm đẩy xuống. Mỗi dòng mang trọn bản mới, nên áp lại hai lần vẫn đúng. */
export const StationChangeSchema = z.strictObject({
  seq: SeqSchema,
  change: z.discriminatedUnion('type', [
    BoardCardSchema.extend({ type: z.literal('card') }),
    z.strictObject({ type: z.literal('sprint'), sprint: SprintSchema }),
    z.strictObject({ type: z.literal('members'), members: BoardSnapshotSchema.shape.members }),
    /** Thẻ có bình luận mới: ai đang mở thẻ đó thì tải lại `log`. */
    z.strictObject({ type: z.literal('comment'), cardId: IdSchema }),
  ]),
});
export type StationChange = z.infer<typeof StationChangeSchema>;
