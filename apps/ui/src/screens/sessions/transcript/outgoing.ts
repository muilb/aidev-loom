// Tin chat đã gửi mà engine chưa đưa vào transcript (F04 R4b): hiện ngay ở cuối hội thoại, bỏ đi khi mục `user` thật tới.
// So theo mục mới chứ không so nội dung: engine che secret trong tin (INV-12) nên chữ có thể khác, và gửi hai tin giống
// nhau là hợp lệ. Mở lại màn khi tin còn xếp hàng (F03 R4d): engine trả tin đó kèm trang đầu (`TranscriptState.queued`), hiện
// cùng một dòng theo cùng quy tắc (tới khi có mục `user` mới hơn trang đó, hoặc session thôi xếp hàng / chạy).
import { CHAT_WORKFLOW_ID, type AttachmentRef, type SessionDetail } from '@aidev/contracts';
import { useMemo, useState } from 'react';
import type { LiveInput } from '../live/model.ts';
import type { TranscriptRow } from './model.ts';
import type { TranscriptState } from './useTranscript.ts';

export interface Outgoing {
  /** Tăng mỗi lần gửi. */
  n: number;
  text: string;
  attachments: readonly AttachmentRef[];
  sentAt: number;
  /** `input.submit` chưa trả lời. */
  sending: boolean;
}

/** Một tin chưa vào transcript. */
interface Unsent {
  key: string;
  text: string;
  attachments?: readonly AttachmentRef[] | undefined;
}

type Loaded = Pick<TranscriptState, 'entries' | 'loaded' | 'olderCursor' | 'queued'>;

/** Có mục `user` mới hơn mục `after`: tin đã vào transcript. */
const userAfter = (tr: Loaded, after: string): boolean => tr.entries.some((e) => e.item.type === 'user' && e.id > after);

/** Tin vừa gửi còn phải tự hiện: chưa có mục `user` nào mới hơn mục cuối lúc gửi. */
function useOutgoingShown(outgoing: Outgoing | null, tr: Loaded): boolean {
  // Chưa tải xong trang đầu lúc gửi thì không biết mục nào là mới → `after: null`, để engine tự đưa tin tới.
  const [mark, setMark] = useState<{ n: number; after: string | null } | null>(null);
  if (outgoing && mark?.n !== outgoing.n) setMark({ n: outgoing.n, after: tr.loaded ? (tr.entries.at(-1)?.id ?? '') : null });
  const after = outgoing && mark?.n === outgoing.n ? mark.after : null;
  return after !== null && !userAfter(tr, after);
}

/** Tin engine báo còn xếp hàng lúc đọc trang đầu, chưa vào transcript và session vẫn chờ chạy / đang chạy. */
function queuedInput(session: SessionDetail | undefined, tr: Loaded): Unsent | null {
  const q = tr.queued;
  if (q === null || (session && session.state !== 'queued' && session.state !== 'running') || userAfter(tr, q.after)) return null;
  return { key: `queued-${q.stepRunId}`, text: q.text, attachments: q.attachments };
}

/** Tin đầu của chat mới tạo = yêu cầu của session: hiện ngay chứ không đợi lượt đầu mở. */
function firstMessage(session: SessionDetail | undefined, tr: Loaded): Unsent | null {
  if (session?.workflow.id !== CHAT_WORKFLOW_ID || tr.olderCursor !== null) return null;
  if (session.request === null || tr.entries.some((e) => e.item.type === 'user')) return null;
  return { key: 'unsent-first', text: session.request, attachments: session.attachments };
}

/**
 * Các dòng nối vào cuối hội thoại, sau mục của engine. Tin gửi trong lần mở màn này đứng trước tin engine báo xếp hàng: hai
 * nguồn không cùng có (chỉ gửi được khi session chờ tin, tức tin trước đã chạy), nên luôn đúng một dòng.
 */
export function useUnsentRows(session: SessionDetail | undefined, outgoing: Outgoing | null, tr: Loaded): TranscriptRow[] {
  const first = firstMessage(session, tr);
  const sent = useOutgoingShown(outgoing, tr) && outgoing ? { ...outgoing, key: `unsent-${outgoing.n}` } : queuedInput(session, tr);
  // Các mục của `session` đổi mỗi lần push: so theo giá trị để dòng không vẽ lại khi tin vẫn thế.
  const same = JSON.stringify([first, sent].flatMap((m) => (m ? [[m.key, m.text, m.attachments ?? []]] : [])));
  return useMemo(
    () =>
      (JSON.parse(same) as [string, string, AttachmentRef[]][]).map(([key, text, attachments]): TranscriptRow => ({
        kind: 'user', key, text, unsent: true, ...(attachments.length > 0 && { attachments }),
      })),
    [same],
  );
}

/** Tin chờ lượt cho dòng "đang làm gì" (F03 R4b): tin vừa gửi, hay dòng tin chưa chạy còn trên màn (`rows`). */
export function outgoingLive(outgoing: Outgoing | null, rows: readonly TranscriptRow[]): LiveInput['outgoing'] {
  const shown = rows.length > 0;
  if (outgoing) return { sentAt: outgoing.sentAt, sending: outgoing.sending, shown };
  return shown ? { sentAt: 0, sending: false, shown } : null;
}
