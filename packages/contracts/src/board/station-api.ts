// Giao thức app ⇄ trạm qua HTTPS (plan F17 §5.1). Mọi thứ app gửi đi đều là schema kín khai báo ở file này: thêm một trường là
// thêm một loại dữ liệu rời máy (INV-23), phải có trong F17 §6 và trong danh sách ở `station-fields.test.ts`.
import { z } from 'zod';
import { IdSchema } from '../common.ts';
import { CardDraftSchema, CardReasonSchema, CardSchema, PrUrlInputSchema, SprintDraftSchema, SuggestedCriteriaSchema } from './card.ts';
import { MOVE_REFUSALS, READY_GAPS } from './moves.ts';
import {
  ClaimProgressSchema, ProjectKeySchema, RepoUrlSchema, SeqSchema, STATION_LIMITS, StationMemberSchema, StationNameSchema,
} from './station-view.ts';

/**
 * Phiên bản kết nối. Tăng khi đổi bất kỳ schema nào ở đây hoặc ở `station-view.ts`. Thêm tham số vào đường dẫn thì không phải
 * tăng, nếu trạm cũ bỏ qua tham số đó mà app vẫn chạy đúng. Thêm trường không bắt buộc vào một lệnh cũng vậy, nếu trạm cũ từ chối
 * (`invalid_input`) thì app gửi lại không kèm trường đó.
 */
export const STATION_PROTOCOL = 1;
/** App gửi phiên bản của mình ở header này trong mọi yêu cầu; khoá máy đi ở `Authorization: Bearer`. */
export const STATION_PROTOCOL_HEADER = 'x-aidev-station-protocol';
export const STATION_PATHS = {
  hello: '/v1/hello', join: '/v1/join', projects: '/v1/projects', commands: '/v1/commands',
  board: (projectId: string) => `/v1/projects/${projectId}/board`,
  /** Giữ mở (Server-Sent Events); `epoch` khác đợt hiện tại → lỗi `epoch_changed`. */
  changes: (projectId: string, epoch: string, after: number) => `/v1/projects/${projectId}/changes?epoch=${epoch}&after=${after}`,
  /**
   * Không có `historyAfter`: bình luận và 500 dòng lịch sử mới nhất. Có thì bình luận rỗng, lịch sử là tối đa 500 dòng **ngay sau**
   * `seq` đó, cũ trước mới sau; app hỏi tiếp từ `seq` cuối cùng nhận được tới khi trạm trả ít hơn 500 dòng.
   * Trạm cũ bỏ qua tham số, trả bình luận và 500 dòng mới nhất: nhận ra khi có dòng `seq` không lớn hơn số đã hỏi. Khi đó app dừng, và
   * chỉ biết được 500 dòng mới nhất. Số không phải `SeqSchema` thì ném lỗi ngay ở app.
   */
  cardLog: (cardId: string, historyAfter?: number) =>
    `/v1/cards/${cardId}/log${historyAfter === undefined ? '' : `?historyAfter=${SeqSchema.parse(historyAfter)}`}`,
} as const;

/** `hello` không kín: trạm bản mới có thêm trường thì app cũ vẫn đọc được phiên bản để nói rõ bên nào cần cập nhật (R33). */
export const StationHelloSchema = z.object({ protocol: z.number().int().positive(), name: StationNameSchema, version: z.string().min(1).max(64),
  /** Phần trạm có thêm mà không đổi phiên bản kết nối (`STATION_NOTES_FEATURE`). Vắng = trạm cũ. */
  features: z.array(z.string().max(40)).max(50).optional(),
});
export type StationHello = z.infer<typeof StationHelloSchema>;
/** Bên cần cập nhật khi lệch phiên bản; `null` = khớp. */
export function outdatedSide(stationProtocol: number, appProtocol: number = STATION_PROTOCOL): 'app' | 'station' | null {
  if (stationProtocol === appProtocol) return null;
  return stationProtocol > appProtocol ? 'app' : 'station';
}

/** Mã mời: 26 ký tự Crockford base32 (plan F17 §7). */
export const InviteCodeSchema = z.string().trim().toUpperCase().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, 'invite_code');
/** Tiền tố cố định để `redactSecrets` nhận ra khoá ở bất kỳ đâu (R30, R31). */
export const DeviceKeySchema = z.string().regex(/^aidst_[0-9a-f]{64}$/);
export const ClaimTokenSchema = IdSchema;
/** Người giữ trạm đặt tên thành viên lúc tạo mã mời; app chỉ gửi tên máy, nên không ai tự nhận là người khác được (R21). */
export const JoinInputSchema = z.strictObject({ code: InviteCodeSchema, deviceName: StationNameSchema });
export const JoinOutputSchema = z.strictObject({
  member: StationMemberSchema.pick({ id: true, name: true }), deviceId: IdSchema, deviceKey: DeviceKeySchema,
});

const card = { cardId: IdSchema };
const rev = { expectedRev: z.number().int().positive() };
const claim = { claimToken: ClaimTokenSchema };

/**
 * Lệnh ghi. `expectedRev`: số bản app đang thấy, khác thì `card_changed` (R28). `claimToken`: mã giữ, hết hiệu lực thì
 * `claim_expired` và trạm ghi nội dung thành bình luận (R27).
 */
export const STATION_COMMANDS = {
  'project.create': z.strictObject({ key: ProjectKeySchema, name: StationNameSchema, repoUrl: RepoUrlSchema.nullable() }),
  'card.create': z.strictObject({ projectId: IdSchema, draft: CardDraftSchema }),
  /** `suggested`: dòng nào trong `draft.criteria` lấy từ gợi ý của AI (R49); trạm từ chối dòng không có ở đó. Trạm cũ chưa biết trường này. */
  'card.update': z.strictObject({ ...card, ...rev, draft: CardDraftSchema, suggested: SuggestedCriteriaSchema.optional() }),
  /** Đặt ngay sau thẻ `afterId` cùng cột; `null` = lên đầu cột. Không đổi số bản. */
  'card.order': z.strictObject({ ...card, afterId: IdSchema.nullable() }),
  'card.comment': z.strictObject({ ...card, text: z.string().trim().min(1).max(STATION_LIMITS.comment) }),
  /** Chuyển không cần giữ thẻ; các chuyển khác của R9 có lệnh riêng. App hỏi xác nhận trước khi gửi `cancelled`. */
  'card.move': z.strictObject({ ...card, ...rev, to: z.enum(['ready', 'cancelled']) }),
  /** "Sẵn sàng" → "Đang làm" (R15). App đã so mã băm của đúng bản `expectedRev` (INV-22). */
  'card.claim': z.strictObject({ ...card, ...rev }),
  /** R18, R20: cả tiến độ mỗi lần; `blocked` có lý do = bật cờ "bị chặn". */
  'card.progress': ClaimProgressSchema.extend({ ...card, ...claim, blocked: CardReasonSchema.nullable() }),
  /** Có PR → "Chờ review" (R19). */
  'card.submit': ClaimProgressSchema.pick({ branch: true, commit: true, checks: true }).extend({ ...card, ...claim, prUrl: PrUrlInputSchema }),
  /** Trả lại (R9, R26): máy đang giữ gửi `claimToken`; bấm trên bảng ở máy khác gửi `expectedRev`. */
  'card.release': z.union([
    z.strictObject({ ...card, ...claim, reason: CardReasonSchema }), z.strictObject({ ...card, ...rev, reason: CardReasonSchema }),
  ]),
  /** R21, R22: có `rework` = "Cần sửa" kèm phần cần sửa; `null` = "Xác nhận xong". */
  'card.review': z.strictObject({ ...card, ...rev, rework: CardReasonSchema.nullable() }),
  'sprint.open': z.strictObject({ projectId: IdSchema, sprint: SprintDraftSchema }),
  /**
   * R8: nêu đủ mọi thẻ chưa xong của sprint, thiếu thì `sprint_cards`. "Sang sprint sau" là mở luôn `next` trong cùng lệnh, vì mỗi
   * project chỉ có một sprint mở.
   */
  'sprint.close': z.strictObject({
    sprintId: IdSchema, toBacklog: z.array(IdSchema).max(STATION_LIMITS.cards), toNext: z.array(IdSchema).max(STATION_LIMITS.cards),
    next: SprintDraftSchema.nullable(),
  }).refine((c) => c.toNext.length === 0 || c.next !== null, { message: 'next_required', path: ['next'] }),
} as const;
export type StationCommandName = keyof typeof STATION_COMMANDS;
export type StationCommandInput<N extends StationCommandName> = z.infer<(typeof STATION_COMMANDS)[N]>;

/** Vỏ của `POST /v1/commands`; `input` kiểm tiếp bằng `STATION_COMMANDS[name]`. Gửi lại cùng `commandId` → kết quả cũ (R25). */
export const StationRequestSchema = z.strictObject({
  commandId: IdSchema, name: z.enum(Object.keys(STATION_COMMANDS) as [StationCommandName, ...StationCommandName[]]), input: z.unknown(),
});

export const STATION_ERRORS = [
  'invalid_input', 'too_large', 'not_found', 'internal', 'station_version', 'epoch_changed',
  /** Khoá sai; `revoked`: khoá đã bị thu hồi, app xoá khoá và ngừng lấy việc (R4). */
  'unauthorized', 'revoked',
  /** Mã mời sai, đã dùng hoặc hết hạn (không nói rõ trường hợp nào); sai quá nhiều lần. */
  'invite_invalid', 'too_many_attempts',
  'card_changed', 'claim_expired', 'move_refused', 'sprint_already_open', 'sprint_cards', 'project_exists',
  /** Đã đủ số thẻ của một project (`STATION_LIMITS.cards`) hoặc số project của trạm. `too_large` chỉ nói về một yêu cầu quá dài. */
  'limit_reached',
] as const;
export const StationErrorSchema = z.strictObject({
  code: z.enum(STATION_ERRORS),
  /** Có với `move_refused`: kết quả của `checkMove` chạy ở trạm. */
  refusal: z.enum(MOVE_REFUSALS).optional(),
  gaps: z.array(z.enum(READY_GAPS)).max(READY_GAPS.length).optional(),
  /** Có với `card_changed`: bản hiện tại để đặt cạnh chữ đang viết (R28). */
  card: CardSchema.optional(),
});
export type StationError = z.infer<typeof StationErrorSchema>;

/** Trả lời một lệnh. Lỗi HTTP khác (đọc bảng, tham gia) cũng dùng dạng `{ok: false, error}`. */
export const StationReplySchema = z.discriminatedUnion('ok', [
  z.strictObject({
    ok: z.literal(true),
    /** Thay đổi của lệnh này, để app biết bản sao đã có nó chưa. */
    seq: SeqSchema,
    /** Thứ vừa tạo (project, thẻ, sprint). */
    createdId: IdSchema.optional(),
    card: CardSchema.optional(),
    /** Chỉ có với `card.claim`, và chỉ trả cho máy đã gửi lệnh. */
    claimToken: ClaimTokenSchema.optional(),
  }),
  z.strictObject({ ok: z.literal(false), error: StationErrorSchema }),
]);
export type StationReply = z.infer<typeof StationReplySchema>;
