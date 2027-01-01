// Ai đã thêm, sửa hay chốt một ghi nhớ của sprint (F17 R34, R51). Chỉ đọc khi người dùng mở ra.
import type { BoardSnapshot } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { dateTimeFormat } from '../../../i18n/day.ts';
import { visibleName } from '../../sessions/common/visibleText.ts';

/** Việc tạo PR không đổi ghi nhớ nên không có dòng nào. */
const ACTIONS = { 'note.add': 'add', 'note.save': 'save', 'note.want': 'want', 'notes.decide': 'decide' } as const;
const isShown = (a: string): a is keyof typeof ACTIONS => Object.hasOwn(ACTIONS, a);

export function NoteHistory({ projectId, noteId, members }: { projectId: string; noteId: string; members: BoardSnapshot['members'] }) {
  const { t, i18n } = useTranslation('f17');
  const engine = useEngine();
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['board.note.log', { projectId, noteId }], queryFn: () => engine.call('board.note.log', { projectId, noteId }), enabled: open });
  const time = dateTimeFormat(i18n.language);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{t('notes.history')}</summary>
      {q.isError && <p className="sh-error-line" role="alert">{t('notes.loadError', { code: toApiError(q.error).code })}</p>}
      {q.data && (
        <ol className="bd-note-log">
          {q.data.log.map((e, i) => isShown(e.action) && (
            <li key={i}>
              <span className="sh-hint"><bdi>{visibleName(members.find((m) => m.id === e.memberId)?.name ?? t('log.formerMember'))}</bdi> · {time.format(e.at)}</span> {t(`notes.did.${ACTIONS[e.action]}`)}
            </li>
          ))}
        </ol>
      )}
    </details>
  );
}
