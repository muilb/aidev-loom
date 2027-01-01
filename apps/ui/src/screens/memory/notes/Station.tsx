// Ghi nhớ của máy này và trạm (F15 R37): vì sao chưa lên, và nút "Đưa lên trạm". Engine chỉ trả `hold` khi project đã ghép với trạm.
import type { MemoryNote, MemoryNoteHold } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';

/** Nhiều mã nói cùng một ý thì chung một câu: người dùng cần biết phải làm gì, không cần biết từng điều kiện. */
const WHY = {
  queued: 'queued', station_old: 'stationOld', limit_reached: 'full', too_old: 'closed', refused: 'refused',
  typed: 'written', edited: 'written', no_card: 'noSprint', no_sprint: 'noSprint',
  from_pr: 'read', memory: 'read', repo: 'read', output: 'read', feedback: 'read', attachments: 'read', disabled: 'off', unknown: 'unknown',
} as const satisfies Record<MemoryNoteHold, string>;

/** Đang chờ gửi thì bấm nữa cũng vậy; sprint đóng quá lâu thì gửi lại vẫn bị từ chối. */
const WAITING: ReadonlySet<MemoryNoteHold> = new Set(['queued', 'station_old', 'too_old']);

export function StationLine({ note, busy, onSend }: { note: MemoryNote; busy: boolean; onSend(): void }) {
  const { t } = useTranslation('f15');
  if (note.onStation) return <p className="mm-station sh-hint">{t('notes.station.sent')}</p>;
  if (note.hold === undefined || note.state !== 'open') return null;
  return (
    <p className="mm-station">
      <span className="sh-hint">{t(`notes.station.why.${WHY[note.hold]}`)}</span>
      {!WAITING.has(note.hold) && <button type="button" className="sh-btn" disabled={busy} onClick={onSend}>{t('notes.station.send')}</button>}
    </p>
  );
}
