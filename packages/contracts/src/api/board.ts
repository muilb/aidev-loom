// Lệnh, query và topic của bảng việc trong app (F17 §6, plan F17 §5.3, 02 §11). Chỉ màn hình gọi được (INV-10). `projectId` là
// project trên máy này, không phải mã project trên trạm.
import { z } from 'zod';
import { CardDraftSchema, CardReasonSchema, CardSizeSchema, PrUrlInputSchema, SprintDraftSchema, SuggestedCriteriaSchema } from '../board/card.ts';
import { DRAFT_LIMITS, DraftIndexSchema, DraftSourceSchema } from '../board/draft.ts';
import { PLAN_MAX, SprintPlanSchema } from '../board/plan.ts';
import { REWORK_BLOCKS, ReworkChoiceSchema, ReworkPrSchema } from '../board/rework.ts';
import { CertFingerprintSchema, Sha256Schema, StationAddressSchema } from '../board/settings.ts';
import { SprintNotesSchema, STATION_NOTE_COMMANDS, STATION_NOTE_LIMITS, StationNoteLogSchema, StationNoteSchema } from '../board/station-notes.ts';
import { InviteCodeSchema } from '../board/station-api.ts';
import {
  BoardCardSchema, BoardSnapshotSchema, CardLogSchema, ProjectKeySchema, STATION_LIMITS, StationMemberSchema, StationNameSchema,
  StationProjectSchema,
} from '../board/station-view.ts';
import { IdSchema, TimestampSchema } from '../common.ts';
import { MemoryLessonEditSchema, MemoryNoteContentSchema } from '../memory-notes.ts';
import { MAX_REQUEST_CHARS, WorkflowIdSchema } from '../workflow.ts';
import { EmptyInputSchema, OkOutputSchema, ProjectRefSchema, endpoint } from './endpoint.ts';
import { ExpectedWorkflowSchema } from './session.ts';

const count = z.number().int().nonnegative();
const confirmed = { confirmed: z.literal(true) };
const card = { projectId: IdSchema, cardId: IdSchema };
const rev = { expectedRev: z.number().int().positive() };

/**
 * `reason` của lỗi lệnh `board.*` (02 §13): bốn mã đầu đi với `conflict`, `station_version` với `unsupported`.
 * `board_too_large`: bảng trạm gửi dài hơn mức app đọc. `plan_changed`: bản kế hoạch đã đổi sau lần màn hình đọc; `plan_not_ready`: còn thẻ
 * thiếu mục, vừa đổi hoặc đã rời Backlog; `plan_sending`: đang đưa đi nên chưa sửa được (R40). `draft_same_title`: bảng đã có thẻ cùng tiêu đề,
 * phải hỏi người dùng (R45); `drafts_sending`: đang tạo thẻ từ chính danh sách nháp này.
 * `no_open_sprint`: đưa ghi nhớ lên trạm mà project chưa có sprint nào đang mở (R50). `note_changed`, `already_decided`, `too_old`: như
 * `STATION_NOTE_ERRORS`; `station_old`: trạm chưa nhận ghi nhớ, cần cập nhật; `pr_taken`: đang có máy tạo PR bài học
 * (`details.deviceId`), hoặc đã có PR (`details.prUrl`).
 */
export const BOARD_ERROR_REASONS = [
  'card_claimed', 'card_changed', 'claim_expired', 'transition_not_allowed', 'station_version', 'station_offline',
  'not_joined', 'project_not_linked', 'cert_not_confirmed', 'cert_changed', 'invite_invalid', 'too_many_attempts', 'key_storage_unavailable',
  'not_accepted', 'sprint_already_open', 'sprint_cards', 'project_exists', 'limit_reached', 'board_too_large',
  'plan_changed', 'plan_not_ready', 'plan_sending', 'draft_same_title', 'drafts_sending', 'no_open_sprint',
  'note_changed', 'already_decided', 'too_old', 'station_old', 'pr_taken', ...REWORK_BLOCKS,
] as const;

export const STATION_CONNECTIONS = ['not_joined', 'connecting', 'online', 'offline', 'version_mismatch', 'cert_changed', 'revoked'] as const;
/**
 * Lý do máy chưa tự lấy thẻ (R13, R14), theo thứ tự hiện. `needs_accept`: các thẻ đã nhận đều "Cần nhận lại" (R11), `value` là số thẻ.
 * `board_unavailable`: đang nối nhưng không tải được bảng của project nào, ví dụ trạm trả sai dạng.
 * `card_refused`: thẻ máy không bắt đầu được và đã bỏ qua, `value` là số thẻ; lý do của từng thẻ ở `CardLocal.startRefused`.
 */
export const WAIT_REASONS = [
  'offline', 'version_mismatch', 'board_unavailable', 'paused', 'outside_hours', 'needs_accept', 'card_refused', 'project_untrusted', 'workflow_untrusted',
  'agent_not_ready', ...REWORK_BLOCKS, 'sessions_full', 'approvals_full', 'failed_streak', 'daily_tokens',
] as const;
export const BoardStatusSchema = z.strictObject({
  connection: z.enum(STATION_CONNECTIONS),
  /** Bên cần cập nhật khi `version_mismatch` (R33). */
  outdated: z.enum(['app', 'station']).nullable(),
  stationVersion: z.string().max(64).nullable(),
  /** Lần cuối nhận được dữ liệu từ trạm (R24). */
  syncedAt: TimestampSchema.nullable(),
  /** Số tin còn trong hàng chờ gửi (R25). */
  unsent: count,
  /** Số thẻ máy này đang giữ ở mọi project đã ghép, để hộp ngắt trạm cảnh báo (R4); vắng = engine chưa đếm được. */
  held: count.optional(),
  /**
   * Hai số "Dừng hết" hỏi xác nhận (R17), gồm session từ thẻ và session sửa theo góp ý trên PR: đang chờ người dùng hoặc chờ session con
   * thì giữ lại, đang chạy hoặc xếp hàng thì huỷ. Vắng = engine chưa đếm được.
   */
  waitingSessions: count.optional(),
  runningSessions: count.optional(),
  /** Vì sao chưa lấy việc; `value` là con số đi kèm, ví dụ 3 việc đang đợi duyệt. */
  waiting: z.array(z.strictObject({ reason: z.enum(WAIT_REASONS), value: count.optional() })).max(WAIT_REASONS.length),
});
export type BoardStatus = z.infer<typeof BoardStatusSchema>;

/** Phần của một thẻ chỉ máy này biết. */
export const CardLocalSchema = z.strictObject({
  cardId: IdSchema,
  /** `stale` = "Cần nhận lại" (R11). */
  accept: z.enum(['none', 'accepted', 'stale']),
  /** Lần nhận hết hiệu lực vì PR đang review đã khác lúc nhận (R23): commit của người khác, hoặc không còn sửa tiếp được. */
  prChanged: z.literal(true).optional(),
  /** Phải nhận lại vì lần nhận từ bản app trước chưa ghi nơi sửa; PR không đổi. */
  placeMissing: z.literal(true).optional(),
  /** Session của thẻ trên máy này; `null` thì không có nút "Mở session". */
  sessionId: IdSchema.nullable(),
  /** Máy không tự tạo được PR: nhắc dán link (R19). */
  needsPrLink: z.boolean(),
  /** Vì sao máy bỏ qua thẻ này khi tự lấy việc (R14); `other` = lý do không có trong danh sách. Vắng = không bị bỏ qua. */
  startRefused: z.enum([...BOARD_ERROR_REASONS, 'other']).optional(),
});

/** `board: null` = chưa ghép, hoặc chưa tải được lần nào. */
export const BoardGetOutputSchema = z.strictObject({
  board: BoardSnapshotSchema.nullable(),
  local: z.array(CardLocalSchema).max(STATION_LIMITS.cards),
  /** Lần cuối bản sao bảng của project này được cập nhật (R24); `null` = chưa tải lần nào. */
  syncedAt: TimestampSchema.nullable().default(null),
});
/** `log: null` = đang mất kết nối nên chưa tải được bình luận và lịch sử. */
export const BoardCardOutputSchema = BoardCardSchema.extend({ local: CardLocalSchema, log: CardLogSchema.nullable() });

/** Project trên trạm để ghép (R3). `suggestedId`: project cùng địa chỉ repo, chỉ là gợi ý. */
export const BoardProjectsOutputSchema = z.strictObject({
  items: z.array(StationProjectSchema).max(STATION_LIMITS.projects), linkedId: IdSchema.nullable(), suggestedId: IdSchema.nullable(),
});

/** Số thẻ hiện và nhận trong một lần. */
export const ACCEPT_MAX = 100;
/** Vì sao chưa nhận được thẻ này. `not_ready`: vừa bị sửa nên thiếu mục (`readyGaps`); `workflow_missing`: commit base không có. */
export const ACCEPT_BLOCKS = ['not_ready', 'workflow_missing', 'workflow_invalid', 'workflow_untrusted', 'project_untrusted'] as const;
/** Vì sao phải làm lại từ branch base (R23b). `no_session`: máy này không có session của PR vừa bị yêu cầu sửa; `commit_lost`: có, nhưng commit cuối của nó không còn trong repo, hoặc nó không chạy trong worktree. Worktree bị xoá mà commit còn thì vẫn tách như thường. */
export const FROM_BASE_REASONS = ['no_session', 'commit_lost'] as const;
export const AcceptPreviewItemSchema = z.strictObject({
  cardId: IdSchema,
  contentHash: Sha256Schema,
  /** Đúng chữ sẽ đưa cho agent, không cắt bớt (R10b); dài hơn trần của session thì `blocked: 'not_ready'`. */
  agentRequest: z.string().max(10 * MAX_REQUEST_CHARS),
  workflow: ExpectedWorkflowSchema.nullable(),
  /** Lần sửa mà không tách được từ session trước: sẽ làm lại từ branch base (R23b). */
  fromBase: z.boolean(),
  /** Chỉ có khi `fromBase`; vắng = engine chưa nói lý do. Không phải phần người dùng gửi lại lúc nhận. */
  fromBaseReason: z.enum(FROM_BASE_REASONS).optional(),
  /** PR đang review mà lần sửa này nối tiếp; `null` = không phải lần sửa, hoặc làm lại từ branch base (R23). */
  pr: ReworkPrSchema.nullable().default(null),
  blocked: z.enum(ACCEPT_BLOCKS).nullable(),
  /** Cỡ và workflow của đúng bản thẻ đang hiện; `null` = engine chưa trả. */
  size: CardSizeSchema.nullable().default(null),
  workflowId: WorkflowIdSchema.nullable().default(null),
});
/** Gửi lại đúng những gì đã hiện; khác bản hiện tại thì thẻ đó vào `changed`, không được nhận (INV-22). */
export const AcceptItemSchema = AcceptPreviewItemSchema.pick({ cardId: true, contentHash: true, fromBase: true }).extend({
  workflow: ExpectedWorkflowSchema,
  /** Bắt buộc có khi mục đã hiện có `pr`. */
  pr: ReworkChoiceSchema.nullable().default(null),
});
const cardIds = z.array(IdSchema).max(ACCEPT_MAX);

const IdOutputSchema = z.strictObject({ id: IdSchema });

const boardReason = z.enum([...BOARD_ERROR_REASONS, 'other']);
/**
 * Một thẻ trong lần đưa đi. `assigned`: đã ghi người và cỡ, chưa sang "Sẵn sàng"; `ready`: đã sang; `refused`: trạm từ chối, `reason` nói vì sao.
 * `before`: người và cỡ trước lần này, để trả lại khi người lập bỏ thẻ ra (R41).
 */
export const PlanSendItemSchema = z.strictObject({
  cardId: IdSchema,
  step: z.enum(['waiting', 'assigned', 'ready', 'refused']),
  reason: boardReason.optional(),
  before: z.strictObject({ assigneeId: IdSchema.nullable(), size: CardSizeSchema.nullable() }),
});
/**
 * Lần đưa đi gần nhất, còn sau khi mở lại app (R41). `stopped`: dừng giữa chừng vì `reason`, "Đưa tiếp" được. `finished`: đã gửi hết, có thể
 * có thẻ bị từ chối. `sprintId: null` = chưa mở được sprint, chưa thẻ nào đi.
 */
export const PlanSendSchema = z.strictObject({
  state: z.enum(['sending', 'stopped', 'finished']),
  reason: boardReason.optional(),
  sprintId: IdSchema.nullable(),
  items: z.array(PlanSendItemSchema).max(PLAN_MAX),
});
export type PlanSend = z.infer<typeof PlanSendSchema>;
/** `rev`: số bản của kế hoạch, 0 = chưa lưu lần nào. Thẻ đã sang "Sẵn sàng" không còn trong `plan`, vẫn còn trong `send`. */
export const BoardPlanSchema = z.strictObject({ rev: count, plan: SprintPlanSchema, send: PlanSendSchema.nullable() });
export type BoardPlan = z.infer<typeof BoardPlanSchema>;
const plan = { projectId: IdSchema, planRev: count };

/**
 * Một thẻ nháp trong lần tạo. `sent`: đã gửi mà chưa rõ kết quả, nên màn hình khoá phần sửa và "Tạo tiếp" gửi lại đúng bản đó trước khi so tiêu
 * đề. `same`: các thẻ cùng tiêu đề đang có trên bảng, khi lần tạo dừng ở thẻ này vì `draft_same_title`.
 */
export const DraftSendItemSchema = z.discriminatedUnion('step', [
  z.strictObject({ index: DraftIndexSchema, step: z.enum(['waiting', 'sent']), same: z.array(IdSchema).min(1).max(STATION_LIMITS.cards).optional() }),
  z.strictObject({ index: DraftIndexSchema, step: z.literal('created'), cardId: IdSchema, number: z.number().int().positive() }),
]);
/** Kết quả tạo thẻ từ một danh sách nháp, gộp mọi lần bấm. `stopped`: dừng ở thẻ đầu tiên chưa `created` vì `reason`; thẻ đã tạo giữ nguyên. */
export const DraftSendSchema = z.strictObject({
  state: z.enum(['sending', 'stopped', 'finished']),
  reason: boardReason.optional(),
  items: z.array(DraftSendItemSchema).max(DRAFT_LIMITS.file),
});
export type DraftSend = z.infer<typeof DraftSendSchema>;
const drafts = { projectId: IdSchema, source: DraftSourceSchema };
/** Phần của `sprint.close` người lập chọn cho sprint đang mở; tên và ngày của sprint sau lấy từ kế hoạch. */
const closing = z.strictObject({ sprintId: IdSchema, toBacklog: z.array(IdSchema).max(STATION_LIMITS.cards), toNext: z.array(IdSchema).max(STATION_LIMITS.cards) });

const note = { projectId: IdSchema, noteId: IdSchema };
const NoteOutputSchema = z.strictObject({ note: StationNoteSchema });

export const boardQueries = {
  'board.status': endpoint(EmptyInputSchema, BoardStatusSchema),
  'board.projects': endpoint(ProjectRefSchema, BoardProjectsOutputSchema),
  /**
   * `opened`: `true` = người dùng vừa mở bảng này, nên nó được ưu tiên nghe trực tiếp; `false` = màn hình đang mở hỏi lại, ví dụ sau tin
   * `changed` (R24). Vắng = màn hình chưa nói, engine tự đoán.
   */
  'board.get': endpoint(ProjectRefSchema.extend({ opened: z.boolean().optional() }), BoardGetOutputSchema),
  'board.card': endpoint(z.strictObject(card), BoardCardOutputSchema),
  /** Các thẻ của tôi đang chờ nhận hoặc cần nhận lại (R10). */
  'board.acceptPreview': endpoint(ProjectRefSchema, z.strictObject({ items: z.array(AcceptPreviewItemSchema).max(ACCEPT_MAX) })),
  /** Bản kế hoạch sprint đang soạn trên máy này (R36); `null` = chưa soạn. */
  'board.plan.get': endpoint(ProjectRefSchema, z.strictObject({ current: BoardPlanSchema.nullable() })),
  /** Thẻ nháp nào đã thành thẻ nào, còn sau khi mở lại app khi nguồn là chat (R45); `null` = chưa tạo lần nào. */
  'board.drafts.get': endpoint(z.strictObject(drafts), z.strictObject({ send: DraftSendSchema.nullable() })),
  /** Ghi nhớ của một sprint trên trạm (R51), đọc thẳng từ trạm. `null` = trạm cũ chưa giữ ghi nhớ (R50). */
  'board.notes': endpoint(z.strictObject({ projectId: IdSchema, sprintId: IdSchema }), z.strictObject({ sprint: SprintNotesSchema.nullable() })),
  /** Ai sửa ghi nhớ này, mới nhất trước (R51). */
  'board.note.log': endpoint(z.strictObject(note), z.strictObject({ log: StationNoteLogSchema })),
} as const;

export const boardCommands = {
  /** Chỉ đọc chứng chỉ, chưa gửi yêu cầu nào tới trạm (AC-17-20). `known`: so với chứng chỉ đã xác nhận trên máy này. */
  'board.probe': endpoint(
    z.strictObject({ address: StationAddressSchema }),
    z.strictObject({ fingerprint: CertFingerprintSchema, known: z.enum(['none', 'same', 'different']) }),
  ),
  /** Gửi lại dấu đã hiện; trạm đang dùng chứng chỉ khác dấu này → `cert_changed`, không lưu gì. */
  'board.confirmCert': endpoint(z.strictObject({ address: StationAddressSchema, fingerprint: CertFingerprintSchema }), OkOutputSchema),
  'board.join': endpoint(z.strictObject({ code: InviteCodeSchema, deviceName: StationNameSchema }), z.strictObject({ member: StationMemberSchema.pick({ id: true, name: true }) })),
  'board.leave': endpoint(z.strictObject(confirmed), OkOutputSchema),
  /** Ghép với project có sẵn, tạo project mới trên trạm rồi ghép, hoặc bỏ ghép (`null`). */
  'board.linkProject': endpoint(
    z.strictObject({
      projectId: IdSchema,
      target: z.union([z.strictObject({ stationProjectId: IdSchema }), z.strictObject({ newKey: ProjectKeySchema, name: StationNameSchema })]).nullable(),
    }),
    OkOutputSchema,
  ),
  /** `suggested`: các dòng điều kiện xong vừa nhận từ gợi ý của AI (R49), để trạm ghi vào lịch sử. Trạm cũ không nhận thì thẻ vẫn lưu, chỉ thiếu dấu này. */
  'board.card.save': endpoint(
    z.union([z.strictObject({ projectId: IdSchema, draft: CardDraftSchema }), z.strictObject({ ...card, ...rev, draft: CardDraftSchema, suggested: SuggestedCriteriaSchema.optional() })]),
    IdOutputSchema,
  ),
  /** Sang "Sẵn sàng", huỷ, hoặc đổi thứ tự trong cột (`afterId: null` = lên đầu). Các chuyển khác của R9 có lệnh riêng. */
  'board.card.move': endpoint(
    z.union([
      z.strictObject({ ...card, ...rev, to: z.literal('ready') }), z.strictObject({ ...card, ...rev, to: z.literal('cancelled'), ...confirmed }),
      z.strictObject({ ...card, afterId: IdSchema.nullable() }),
    ]),
    OkOutputSchema,
  ),
  'board.card.comment': endpoint(z.strictObject({ ...card, text: z.string().trim().min(1).max(STATION_LIMITS.comment) }), OkOutputSchema),
  'board.card.accept': endpoint(
    z.strictObject({ projectId: IdSchema, items: z.array(AcceptItemSchema).min(1).max(ACCEPT_MAX) }),
    z.strictObject({ accepted: cardIds, changed: cardIds }),
  ),
  /** `sessionId: null` = việc tự làm (R19). */
  'board.card.start': endpoint(z.strictObject({ ...card, ...rev }), z.strictObject({ sessionId: IdSchema.nullable() })),
  'board.card.release': endpoint(z.strictObject({ ...card, ...rev, reason: CardReasonSchema }), OkOutputSchema),
  'board.card.setPrLink': endpoint(z.strictObject({ ...card, prUrl: PrUrlInputSchema }), OkOutputSchema),
  'board.card.review': endpoint(
    z.discriminatedUnion('verdict', [
      z.strictObject({ ...card, ...rev, verdict: z.literal('done'), ...confirmed }),
      z.strictObject({ ...card, ...rev, verdict: z.literal('rework'), reason: CardReasonSchema }),
    ]),
    OkOutputSchema,
  ),
  'board.sprint.open': endpoint(z.strictObject({ projectId: IdSchema, sprint: SprintDraftSchema }), IdOutputSchema),
  /** Nêu đủ mọi thẻ chưa xong; có thẻ sang sprint sau thì phải kèm `next` (R8). */
  'board.sprint.close': endpoint(
    z.strictObject({
      projectId: IdSchema, sprintId: IdSchema, next: SprintDraftSchema.nullable(),
      toBacklog: z.array(IdSchema).max(STATION_LIMITS.cards), toNext: z.array(IdSchema).max(STATION_LIMITS.cards),
    }).refine((c) => c.toNext.length === 0 || c.next !== null, { message: 'next_required', path: ['next'] }),
    OkOutputSchema,
  ),
  /** Thêm một ghi nhớ bằng tay vào sprint (R51). */
  'board.note.add': endpoint(z.strictObject({ projectId: IdSchema, sprintId: IdSchema, content: MemoryNoteContentSchema }), NoteOutputSchema),
  /** Trạm đã có bản mới hơn `expectedRev` → `note_changed`, không lưu gì (R52). `lesson`: phần sửa ở màn xem trước; vắng = giữ nguyên, null = bỏ. */
  'board.note.save': endpoint(z.strictObject({ ...note, ...rev, content: MemoryNoteContentSchema, lesson: MemoryLessonEditSchema.nullable().optional() }), NoteOutputSchema),
  /** "Muốn giữ" của người đang dùng máy này; không tính là sửa. */
  'board.note.want': endpoint(z.strictObject({ ...note, want: z.boolean() }), NoteOutputSchema),
  /**
   * Chốt bài học của sprint (R52): trạm nhận cả lần hoặc không nhận gì. Có ghi nhớ đã đổi sau bản `rev` đang xem → `note_changed`; đã chốt ở máy
   * khác → `already_decided`. PR bài học tạo sau, bằng `memory.lessons.preview` với `sprintId`.
   */
  'board.notes.decide': endpoint(STATION_NOTE_COMMANDS['notes.decide'].safeExtend({ projectId: IdSchema }), z.strictObject({ notes: z.array(StationNoteSchema).max(STATION_NOTE_LIMITS.sprint) })),
  /** Thay cả bản đang soạn. `planRev` khác bản đang lưu → `plan_changed`. */
  'board.plan.save': endpoint(z.strictObject({ ...plan, plan: SprintPlanSchema }), BoardPlanSchema),
  /** Bỏ bản đang soạn; không đổi gì trên bảng. */
  'board.plan.discard': endpoint(z.strictObject({ ...plan, ...confirmed }), OkOutputSchema),
  /**
   * Đưa cả nhóm sang "Sẵn sàng" (R40). Trả về ngay khi đã ghi mã của từng lệnh, tiến độ báo qua tin `plan`. `into`: mở sprint mới (kèm đóng
   * sprint đang mở, nếu có), hoặc thêm vào sprint đang mở.
   */
  'board.plan.send': endpoint(
    z.strictObject({
      ...plan, ...confirmed,
      into: z.discriminatedUnion('sprint', [
        z.strictObject({ sprint: z.literal('new'), close: closing.nullable() }), z.strictObject({ sprint: z.literal('open'), sprintId: IdSchema }),
      ]),
    }),
    BoardPlanSchema,
  ),
  /** Gửi tiếp lần đang `stopped` bằng đúng mã cũ; thẻ người lập đã sửa hoặc thêm từ lúc dừng thì có mã mới (R41). */
  'board.plan.resume': endpoint(z.strictObject({ ...plan, ...confirmed }), BoardPlanSchema),
  /**
   * Tạo thẻ ở cuối Backlog theo thứ tự của `cards` (R45), cho cả "Tạo tiếp". Trả về ngay khi đã ghi mã của từng lệnh, tiến độ báo qua tin `drafts`.
   * `allowSameTitle`: người dùng đã thấy thẻ cùng tiêu đề và vẫn muốn tạo, kể cả khi tự chọn lại thẻ mang nhãn "Giống …" từ trước (R44). Không đủ chỗ trong trần của project → `limit_reached`, không tạo thẻ nào.
   */
  'board.drafts.create': endpoint(
    z.strictObject({
      ...drafts, ...confirmed,
      cards: z.array(z.strictObject({ index: DraftIndexSchema, draft: CardDraftSchema, allowSameTitle: z.boolean().default(false) })).min(1).max(DRAFT_LIMITS.file)
        .refine((cards) => cards.every((c, i) => i === 0 || c.index > (cards[i - 1]?.index ?? -1)), { message: 'index_order' }),
    }).refine((c) => c.source.kind === 'file' || c.cards.every((x) => x.index < DRAFT_LIMITS.chat), { message: 'too_many_cards', path: ['cards'] }),
    DraftSendSchema,
  ),
  'board.pause': endpoint(EmptyInputSchema, OkOutputSchema),
  /** Cũng đưa số việc lỗi liên tiếp về 0 (R13). */
  'board.resume': endpoint(EmptyInputSchema, OkOutputSchema),
  /** Tạm dừng và huỷ các session từ thẻ, session sửa theo góp ý đang chạy hoặc xếp hàng; session đang chờ giữ nguyên. Hai số ở `board.status` (R17). */
  'board.stopAll': endpoint(z.strictObject(confirmed), z.strictObject({ cancelled: count })),
} as const;

/** Tin báo cho người dùng khi thẻ của máy này đổi từ phía trạm. */
export const BOARD_NOTICES = ['key_revoked', 'claim_expired', 'card_cancelled'] as const;
/** Topic `board`: `changed` chỉ báo bảng của project đã đổi, màn hình gọi lại `board.get`. `cardId`: chỉ thẻ này đổi; `null` = cả bảng. */
export const BoardTopicEventSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('changed'), projectId: IdSchema, cardId: IdSchema.nullable().default(null) }),
  z.strictObject({ type: z.literal('status'), status: BoardStatusSchema }),
  /** Lần đưa kế hoạch đi có tiến độ mới; màn hình gọi lại `board.plan.get`. */
  z.strictObject({ type: z.literal('plan'), projectId: IdSchema }),
  /** Lần tạo thẻ từ danh sách nháp này có tiến độ mới; màn hình gọi lại `board.drafts.get`. */
  z.strictObject({ type: z.literal('drafts'), ...drafts }),
  /** Ghi nhớ của project trên trạm vừa đổi; màn hình gọi lại `board.notes`. */
  z.strictObject({ type: z.literal('notes'), projectId: IdSchema }),
  z.strictObject({ type: z.literal('notice'), notice: z.enum(BOARD_NOTICES), projectId: IdSchema.nullable(), cardId: IdSchema.nullable() }),
]);
export type BoardTopicEvent = z.infer<typeof BoardTopicEventSchema>;
