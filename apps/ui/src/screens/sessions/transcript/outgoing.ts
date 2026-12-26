// Tin chat đã gửi mà engine chưa đưa vào transcript (F04 R4b): hiện ngay ở cuối hội thoại, bỏ đi khi mục `user` thật tới.
// So theo mục mới chứ không so nội dung: engine che secret trong tin (INV-12) nên chữ có thể khác, và gửi hai tin giống
// nhau là hợp lệ.
import { CHAT_WORKFLOW_ID, type SessionDetail } from '@aidev/contracts';
import { useMemo, useState } from 'react';
import type { TranscriptRow } from './model.ts';
import type { TranscriptState } from './useTranscript.ts';

export interface Outgoing {
  /** Tăng mỗi lần gửi. */
  n: number;
  text: string;
  sentAt: number;
  /** `input.submit` chưa trả lời. */
  sending: boolean;
}

type Loaded = Pick<TranscriptState, 'entries' | 'loaded' | 'olderCursor'>;

/** Tin vừa gửi còn phải tự hiện: chưa có mục `user` nào mới hơn mục cuối lúc gửi. */
function useOutgoingShown(outgoing: Outgoing | null, tr: Loaded): boolean {
  // Chưa tải xong trang đầu lúc gửi thì không biết mục nào là mới → `after: null`, để engine tự đưa tin tới.
  const [mark, setMark] = useState<{ n: number; after: string | null } | null>(null);
  if (outgoing && mark?.n !== outgoing.n) setMark({ n: outgoing.n, after: tr.loaded ? (tr.entries.at(-1)?.id ?? '') : null });
  const after = outgoing && mark?.n === outgoing.n ? mark.after : null;
  return after !== null && !tr.entries.some((e) => e.item.type === 'user' && e.id > after);
}

/** Tin đầu của chat mới tạo = yêu cầu của session: hiện ngay chứ không đợi lượt đầu mở. */
function firstMessage(session: SessionDetail | undefined, tr: Loaded): string | null {
  if (session?.workflow.id !== CHAT_WORKFLOW_ID || tr.olderCursor !== null) return null;
  return tr.entries.some((e) => e.item.type === 'user') ? null : session.request;
}

/** Các dòng nối vào cuối hội thoại, sau mục của engine. */
export function useUnsentRows(session: SessionDetail | undefined, outgoing: Outgoing | null, tr: Loaded): TranscriptRow[] {
  const first = firstMessage(session, tr);
  const sent = useOutgoingShown(outgoing, tr) ? outgoing : null;
  const { n, text } = sent ?? { n: 0, text: null };
  return useMemo(() => {
    const row = (key: string, body: string | null): TranscriptRow[] => (body === null ? [] : [{ kind: 'user', key, text: body, unsent: true }]);
    return [...row('unsent-first', first), ...row(`unsent-${n}`, text)];
  }, [first, n, text]);
}
