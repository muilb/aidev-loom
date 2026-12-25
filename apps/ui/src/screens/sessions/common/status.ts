// Ký hiệu + nhãn trạng thái session dùng chung cho cây (F01 R6) và chip header (F03 R1b).
// Hình dạng là chính, màu chỉ bổ trợ (NFR-09, AC-01-12, AC-03-15); trình đọc màn hình đọc tên trạng thái.
import { CHAT_WORKFLOW_ID, type QueueReason, type SessionState, type WaitingFor } from '@aidev/contracts';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { intlLocale, isLanguage } from '../../../i18n/i18n.ts';
import { tKey } from '../../../i18n/keys.ts';
import './status.css';

/** Trạng thái hiển thị: 7 state + `idle` (chat chờ lượt sau, F04 R2b). */
export type DisplayState = SessionState | 'idle';

export const STATE_SYMBOL: Record<DisplayState, string> = {
  queued: '◌',
  running: '▶',
  waiting: '●',
  paused: '⏸',
  succeeded: '✓',
  failed: '✕',
  cancelled: '⊘',
  idle: '○',
};

export const STATE_LABEL: Record<DisplayState, string> = {
  queued: tKey('f01:state.queued'),
  running: tKey('f01:state.running'),
  waiting: tKey('f01:state.waiting'),
  paused: tKey('f01:state.paused'),
  succeeded: tKey('f01:state.succeeded'),
  failed: tKey('f01:state.failed'),
  cancelled: tKey('f01:state.cancelled'),
  idle: tKey('f01:state.idle'),
};

/** Chat ở `waiting(input)` là "rảnh" (`○`), không phải "cần bạn" (F04 R2b, F01 R6 ngoại lệ chat). */
export function displayState(s: { state: SessionState; waitingFor: WaitingFor | null; workflowId: string }): DisplayState {
  if (s.state === 'waiting' && s.waitingFor === 'input' && s.workflowId === CHAT_WORKFLOW_ID) return 'idle';
  return s.state;
}

/** Giờ:phút theo ngôn ngữ giao diện ("thử lại lúc …"). */
export function useClockText(): (ts: number) => string {
  const { i18n } = useTranslation();
  const lng = isLanguage(i18n.language) ? i18n.language : 'vi';
  return (ts) => new Date(ts).toLocaleTimeString(intlLocale(lng), { hour: '2-digit', minute: '2-digit' });
}

/** Lý do chờ của session `queued` / `running` chờ lượt agent hoặc khoá của check (F01 R6 tooltip, F03 R1b cạnh chip, F03 R2 dải bước), cùng một chuỗi ở mọi nơi. */
export function queueReasonText(t: TFunction, r: QueueReason, formatTime: (ts: number) => string): string {
  switch (r.kind) {
    case 'slots':
      return t('f01:queue.slots', { running: r.running, max: r.max });
    case 'project_slots':
      return t('f01:queue.projectSlots', { running: r.running, max: r.max });
    case 'fanout':
      return t('f01:queue.fanout', { running: r.running, max: r.max });
    case 'provider':
      return t('f01:queue.provider', { provider: r.provider, running: r.running, max: r.max });
    case 'exclusive_check':
      return r.sessionSeq === null ? t('f01:queue.exclusiveSelfTest', { check: r.check }) : t('f01:queue.exclusiveCheck', { check: r.check, seq: r.sessionSeq });
    case 'rate_limited':
      return t('f01:queue.rateLimited', { provider: r.provider, time: formatTime(r.retryAt) });
  }
}
