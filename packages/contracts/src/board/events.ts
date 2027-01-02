// Payload các event audit của bảng việc (F13 R1, F17 §6): chỉ mã thẻ, mã session, mã băm và lý do dạng mã. Không có yêu cầu của
// thẻ, lý do người dùng gõ, mã giữ hay khoá.
import { z } from 'zod';
import { IdSchema } from '../common.ts';
import { DRAFT_LIMITS, DraftIndexSchema, DraftSourceSchema } from './draft.ts';
import { CertFingerprintSchema, Sha256Schema } from './settings.ts';

const count = z.number().int().nonnegative();
const card = { projectId: IdSchema, cardId: IdSchema };

export const STATION_CHANGES = ['cert_confirmed', 'joined', 'left', 'revoked', 'project_linked', 'project_unlinked'] as const;
export const RELEASE_CAUSES = ['user', 'session_not_created', 'card_cancelled', 'claim_expired'] as const;

export const BOARD_EVENT_PAYLOAD_SCHEMAS = {
  board_card_accepted: z.strictObject({ ...card, contentHash: Sha256Schema, workflowHash: Sha256Schema }),
  /** `sessionId: null` = việc tự làm (R19). */
  board_card_claimed: z.strictObject({ ...card, sessionId: IdSchema.nullable() }),
  board_card_released: z.strictObject({ ...card, sessionId: IdSchema.nullable(), cause: z.enum(RELEASE_CAUSES) }),
  board_station_changed: z.strictObject({
    change: z.enum(STATION_CHANGES),
    fingerprint: CertFingerprintSchema.optional(),
    projectId: IdSchema.optional(),
    stationProjectId: IdSchema.optional(),
  }),
  /** Ghi trước khi gửi (R45, plan §12.2): từng cặp vị trí và mã lệnh của lần tạo này. Nguồn là chat thì event gắn với session đó. */
  board_drafts_sent: z.strictObject({ projectId: IdSchema, source: DraftSourceSchema, items: z.array(z.tuple([DraftIndexSchema, IdSchema])).min(1).max(DRAFT_LIMITS.file) }),
  /** Trạm đã tạo thẻ; `number` là số việc, ví dụ 21 của `WS-21`. */
  board_draft_created: z.strictObject({ ...card, source: DraftSourceSchema, index: DraftIndexSchema, commandId: IdSchema, number: z.number().int().positive() }),
  /** Trạm đã nhận ghi nhớ của máy này (R50). `actor`: `system` = app tự gửi, `user` = người dùng bấm. */
  board_notes_sent: z.strictObject({ count: z.number().int().positive() }),
  /** Trạm đã nhận lần chốt ghi nhớ của sprint (R52); `chosen` gồm cả các ghi nhớ gộp vào bài học. */
  board_lessons_chosen: z.strictObject({ sprintId: IdSchema, chosen: count, dropped: count }),
} as const;
