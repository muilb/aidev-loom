// Tab Hội thoại của màn session (F03 R4): nối `useTranscript` (engine) với `TranscriptView` (ảo hoá).
// Dòng mở lượt đầu tiên của mỗi step run (trong phần đã tải) có dòng Memory (R14, `MemoryLine`).
import type { Id, TranscriptEntry } from '@aidev/contracts';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { MemoryLine } from './MemoryLine.tsx';
import { buildRows, type TranscriptRow, type TurnRow } from './model.ts';
import { TranscriptView } from './TranscriptView.tsx';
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

/** `stepRunId`: lọc theo bước chọn ở dải bước (F03 R2). */
export function ConversationTab({ sessionId, stepRunId }: { sessionId: Id; stepRunId?: Id }) {
  const { t } = useTranslation('f03');
  const tr = useTranscript(sessionId, stepRunId);
  const rows = useMemo(() => buildRows(tr.entries), [tr.entries]);
  const firsts = useMemo(() => firstTurnKeys(rows), [rows]);
  const done = useMemo(() => doneCounts(tr.entries), [tr.entries]);
  const turnExtra = useCallback(
    (row: TurnRow) =>
      firsts.has(row.key) ? <MemoryLine sessionId={sessionId} stepRunId={row.stepRunId} version={done.get(row.stepRunId) ?? 0} /> : null,
    [firsts, done, sessionId],
  );

  if (!tr.loaded) return <p role="status">{t('common:status.loading')}</p>;
  return (
    <div className="tr-tab">
      {tr.error && (
        <p className="tr-error" role="alert">
          {t('transcript.loadFailed', { code: tr.error.code })}
        </p>
      )}
      {rows.length === 0 && !tr.error ? (
        <p className="tr-empty">{t('transcript.empty')}</p>
      ) : (
        <TranscriptView
          rows={rows}
          hasOlder={tr.olderCursor !== null}
          loadingOlder={tr.loadingOlder}
          onLoadOlder={tr.loadOlder}
          label={t('transcript.label')}
          turnExtra={turnExtra}
        />
      )}
    </div>
  );
}
