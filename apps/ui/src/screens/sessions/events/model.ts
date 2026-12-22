// Tóm tắt payload của event miền cho tab Sự kiện (F03 R7): một dòng `khoá=giá trị` cho cột Tóm tắt, bản đầy đủ (JSON)
// bung ra khi cần. Payload ≤ 8 KB (F13 R2); việc che bí mật do từng nơi phát event làm,
// UI hiện nguyên giá trị engine trả; chữ do agent đặt hiện qua `visibleCode`.
import type { EventActor } from '@aidev/contracts';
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
