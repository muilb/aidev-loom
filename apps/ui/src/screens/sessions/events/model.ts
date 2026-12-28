// Tóm tắt payload của event miền cho tab Sự kiện (F03 R7): một dòng `khoá=giá trị` cho cột Tóm tắt, bản đầy đủ (JSON)
// bung ra khi cần. Payload ≤ 8 KB (F13 R2); việc che bí mật do từng nơi phát event làm,
// UI hiện nguyên giá trị engine trả; chữ do agent đặt hiện qua `visibleCode`.
import { APPROVAL_DECISIONS, APPROVAL_KINDS, type DomainEventView, type EventActor, type InputValues } from '@aidev/contracts';
import { visibleCode } from '../common/visibleText.ts';

const SUMMARY_MAX = 160;
const VALUE_MAX = 48;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function scalar(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return `[${v.length}]`;
  if (typeof v === 'object') return '{…}';
  if (typeof v === 'string') return clip(v.replace(/\s+/g, ' '), VALUE_MAX);
  return String(v);
}

/** `stepId=code · attempt=1 · tools=[2]`, tối đa `max` ký tự; payload không phải object → giá trị của nó; rỗng → ''. */
export function payloadSummary(payload: unknown, max: number = SUMMARY_MAX): string {
  if (payload === undefined || payload === null) return '';
  if (typeof payload !== 'object' || Array.isArray(payload)) return visibleCode(clip(scalar(payload), max));
  const parts = Object.entries(payload).map(([k, v]) => `${k}=${scalar(v)}`);
  return visibleCode(clip(parts.join(' · '), max));
}

export function payloadJson(payload: unknown): string {
  return visibleCode(JSON.stringify(payload, null, 2) ?? '');
}

/** Actor cố định có nhãn dịch; `agent:<role>` hiện nguyên tên vai trò. */
export type ActorLabel = { kind: 'user' | 'system' | 'check' } | { kind: 'agent'; role: string };

export function actorLabel(actor: EventActor): ActorLabel {
  if (actor === 'user' || actor === 'system' || actor === 'check') return { kind: actor };
  return { kind: 'agent', role: actor.slice('agent:'.length) };
}

/**
 * Event `approval_decided` (F09 R8) mang id approval → thẻ đã quyết định đọc lại bằng `approval.get`. Payload thiếu id
 * (bản ghi cũ, dữ liệu lạ) → null: hàng chỉ có tóm tắt như event khác.
 */
export function decidedApprovalId(e: Pick<DomainEventView, 'type' | 'payload'>): string | null {
  if (e.type !== 'approval_decided' || typeof e.payload !== 'object' || e.payload === null) return null;
  const id: unknown = (e.payload as Record<string, unknown>)['approvalId'];
  return typeof id === 'string' && id !== '' ? id : null;
}

/** Một thẻ đã quyết định ở cuối tab Sự kiện; `kind` / `decision` lạ hoặc thiếu (bản ghi cũ) → null, dòng thẻ chỉ hiện thời điểm. */
export interface DecidedCardRef {
  approvalId: string;
  ts: number;
  kind: (typeof APPROVAL_KINDS)[number] | null;
  decision: (typeof APPROVAL_DECISIONS)[number] | 'submit' | null;
}

export function decidedCards(events: readonly DomainEventView[]): DecidedCardRef[] {
  const known = <T extends string>(values: readonly T[], v: unknown): T | null => values.find((x) => x === v) ?? null;
  return events.flatMap((e) => {
    const approvalId = decidedApprovalId(e);
    if (approvalId === null) return [];
    const p = e.payload as Record<string, unknown>;
    return [{ approvalId, ts: e.ts, kind: known(APPROVAL_KINDS, p['kind']), decision: known([...APPROVAL_DECISIONS, 'submit'] as const, p['decision']) }];
  });
}

/**
 * Câu trả lời đã gửi của thẻ `input` / `decision`: `service-review` lưu giá trị form dạng JSON trong cột `comment` của
 * quyết định `submit` (#302, #314). Không đọc được thành object giá trị đơn → null (thẻ hiện "đã được trả lời").
 */
export function submittedValues(comment: string | null): InputValues | null {
  if (comment === null) return null;
  let v: unknown;
  try {
    v = JSON.parse(comment);
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const out: InputValues = {};
  for (const [k, x] of Object.entries(v)) {
    if (typeof x !== 'string' && typeof x !== 'number' && typeof x !== 'boolean') return null;
    out[k] = x;
  }
  return out;
}
