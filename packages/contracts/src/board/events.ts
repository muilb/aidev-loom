// Payload bốn event audit của bảng việc (F13 R1, F17 §6): chỉ mã thẻ, mã session, mã băm và lý do dạng mã. Không có yêu cầu của
// thẻ, lý do người dùng gõ, mã giữ hay khoá.
import { z } from 'zod';
import { IdSchema } from '../common.ts';
import { CertFingerprintSchema } from './settings.ts';

const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const card = { projectId: IdSchema, cardId: IdSchema };

export const STATION_CHANGES = ['cert_confirmed', 'joined', 'left', 'revoked', 'project_linked', 'project_unlinked'] as const;
export const RELEASE_CAUSES = ['user', 'session_not_created', 'card_cancelled', 'claim_expired'] as const;

export const BOARD_EVENT_PAYLOAD_SCHEMAS = {
  board_card_accepted: z.strictObject({ ...card, contentHash: sha256, workflowHash: sha256 }),
  /** `sessionId: null` = việc tự làm (R19). */
  board_card_claimed: z.strictObject({ ...card, sessionId: IdSchema.nullable() }),
  board_card_released: z.strictObject({ ...card, sessionId: IdSchema.nullable(), cause: z.enum(RELEASE_CAUSES) }),
  board_station_changed: z.strictObject({
    change: z.enum(STATION_CHANGES),
    fingerprint: CertFingerprintSchema.optional(),
    projectId: IdSchema.optional(),
    stationProjectId: IdSchema.optional(),
  }),
} as const;
