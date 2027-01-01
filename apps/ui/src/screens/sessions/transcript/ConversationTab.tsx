// Tab Hội thoại của màn session (F03 R4): nối `useTranscript` (engine) với `TranscriptView` (ảo hoá).
// Cuối hội thoại: tin vừa gửi / còn xếp hàng mà engine chưa trả về (F04 R4b, F03 R4d), chữ dở đang viết (R4c, `usePartialText`), rồi dòng
// "đang làm gì" (R4b, `live/`). Engine bị ngắt (F16 R29): khối đang viết thành bị ngắt, dòng "đang làm gì" báo engine đã dừng. Khối chữ dở bị ngắt nằm trong hội thoại, trước dòng dừng / lỗi của lượt (`withInterrupted`).
// Dòng mở lượt đầu tiên của mỗi step run (trong phần đã tải) có dòng Memory (R14, `MemoryLine`).
import type { AttachmentRef, Id, SessionDetail, StepView, TranscriptEntry } from '@aidev/contracts';
import { useCallback, useContext, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { UnseenAttachments } from '../../../components/attachments/index.ts';
import { useEngineConnection } from '../../../engine/connection.tsx';
import { LiveStatus } from '../live/LiveStatus.tsx';
import { liveOf } from '../live/model.ts';
import { NotesLines } from './NotesLines.tsx';
import { SkippedLines } from './SkippedLines.tsx';
import { MemoryLine } from './MemoryLine.tsx';
import { buildRows, type TranscriptRow, type TurnRow } from './model.ts';
import { withInterrupted } from './partial.ts';
import { PartialRow } from './PartialRow.tsx';
import { ReplyReadersContext, withReplyBlocks, writingBlock } from './reply-blocks.ts';
import { TranscriptView } from './TranscriptView.tsx';
import { type Outgoing, outgoingLive, useUnsentRows } from './outgoing.ts';
import { usePartialText } from './usePartialText.ts';
import { useTranscript } from './useTranscript.ts';
import './transcript.css';

/** Khoá dòng mở lượt đầu tiên của mỗi step run. */
export function firstTurnKeys(rows: readonly TranscriptRow[]): Set<string> {
  const seen = new Set<string>();
  const keys = new Set<string>();
  for (const r of rows) {
    if (r.kind !== 'turn' || seen.has(r.stepRunId)) continue;
    seen.add(r.stepRunId);
    keys.add(r.key);
  }
  return keys;
}

/** Số lượt đã kết thúc (`done`) của mỗi step run: đổi → dòng Memory tải lại (mục tự đọc ghi trong lúc lượt chạy). */
export function doneCounts(entries: readonly TranscriptEntry[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const e of entries) if (e.item.type === 'done') m.set(e.stepRunId, (m.get(e.stepRunId) ?? 0) + 1);
  return m;
}

export interface ConversationTabProps {
  sessionId: Id;
  /** Lọc theo bước chọn ở dải bước (F03 R2). */
  stepRunId?: Id;
  /** Vắng → không có dòng "đang làm gì". */
  session?: SessionDetail;
  /** Dải bước (session workflow), để biết bước nào đang chạy. */
  steps?: readonly StepView[] | undefined;
  /** Tin chat vừa gửi (F04 R4b). */
  outgoing?: Outgoing | null;
  /** Đính kèm lại vào tin đang soạn (F18 R16); vắng = màn không có ô nhập. */
  onReattach?(files: readonly AttachmentRef[]): void;
}

export function ConversationTab({ sessionId, stepRunId, session, steps, outgoing = null, onReattach }: ConversationTabProps) {
  const { t } = useTranslation('f03');
  const { up } = useEngineConnection();
  // Engine bị ngắt → khối đang mở thành bị ngắt, như session rời `running` (F03 R4c).
  const { partial, feed, seed } = usePartialText(sessionId, stepRunId, session && session.state === 'running' && up);
  const tr = useTranscript(sessionId, stepRunId, { onPush: feed, onLive: (live) => seed(live.partial) });
  const unsent = useUnsentRows(session, outgoing, tr);
  const readers = useContext(ReplyReadersContext);
  const engineRows = useMemo(() => withReplyBlocks(buildRows(tr.entries), tr.entries, readers), [tr.entries, readers]);
  // Đọc cả hội thoại nên chỉ tính khi có mục mới, không theo từng khúc chữ đang viết.
  const writing = useMemo(() => writingBlock(tr.entries, readers), [tr.entries, readers]);
  const rows = useMemo(() => [...withInterrupted(engineRows, tr.entries, partial.interrupted), ...unsent], [engineRows, tr.entries, partial.interrupted, unsent]);
  const firsts = useMemo(() => firstTurnKeys(engineRows), [engineRows]);
  const done = useMemo(() => doneCounts(tr.entries), [tr.entries]);
  const lastTurn = engineRows.findLast((r) => r.kind === 'turn')?.key;
  const reattach = useRef(onReattach);
  reattach.current = onReattach;
  const turnExtra = useCallback(
    (row: TurnRow) => (
      <>
        {row.unseen && <UnseenAttachments provider={row.agent.provider} files={row.unseen} onReattach={row.key === lastTurn && reattach.current ? (files) => reattach.current?.(files) : undefined} />}
        {firsts.has(row.key) && <MemoryLine sessionId={sessionId} stepRunId={row.stepRunId} version={done.get(row.stepRunId) ?? 0} />}
      </>
    ),
    [firsts, done, sessionId, lastTurn],
  );

  if (!tr.loaded) return <p role="status">{t('common:status.loading')}</p>;
  // Đang lọc theo bước khác bước đang chạy → không có mục của bước đang chạy, chỉ báo tới mức bước.
  const seen = stepRunId === undefined || steps?.find((s) => s.state === 'running')?.lastStepRunId === stepRunId;
  const live = session ? liveOf({ session, steps, entries: seen ? tr.entries : null, outgoing: outgoingLive(outgoing, unsent), engineDown: !up }) : null;
  return (
    <div className={live ? 'tr-tab tr-tab-live' : 'tr-tab'}>
      {tr.error && (
        <p className="tr-error" role="alert">
          {t('transcript.loadFailed', { code: tr.error.code })}
        </p>
      )}
      {rows.length === 0 && partial.open === null && !tr.error ? (
        <p className="tr-empty">{t('transcript.empty')}</p>
      ) : (
        <TranscriptView
          rows={rows}
          hasOlder={tr.olderCursor !== null}
          loadingOlder={tr.loadingOlder}
          onLoadOlder={tr.loadOlder}
          label={t('transcript.label')}
          turnExtra={turnExtra}
          tail={partial.open && <PartialRow key={partial.open.key} text={partial.open.text} writing={writing} />}
        />
      )}
      <SkippedLines steps={steps} stepRunId={stepRunId} />
      <NotesLines steps={steps} stepRunId={stepRunId} />
      <LiveStatus live={live} />
    </div>
  );
}
