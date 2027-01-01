// Việc đóng sprint (F17 R8, R52; T-17-102): chỗ cho thẻ chưa xong, sprint sau, và lệnh đóng. Tách khỏi bài học vì đóng sprint không chờ bài học.
import type { BoardSnapshot, Sprint } from '@aidev/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { dayKey } from '../../../i18n/day.ts';
import { invalidSprint, suggestSprint } from '../sprint-model.ts';
import { SprintFields } from '../SprintFields.tsx';
import { useSprintPlaces } from '../SprintPlaces.tsx';
import { refreshBoard } from '../useBoard.ts';
import { refusedText } from '../useBoardCommand.ts';

/** `closes` false: màn chỉ chọn bài học, không đóng sprint. */
export function useClosing(projectId: string, board: BoardSnapshot, sprint: Sprint, closes: boolean) {
  const { t } = useTranslation('f17');
  const engine = useEngine();
  const qc = useQueryClient();
  const [wantNext, setWantNext] = useState(false);
  const [draft, setDraft] = useState(() => suggestSprint(sprint, dayKey(new Date())));
  /** Lệnh đóng của máy này đang gửi, đã xong, hoặc không rõ đã xong chưa vì mất câu trả lời. */
  const [mine, setMine] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { cards, places, list } = useSprintPlaces(board, sprint.id);
  const mustOpen = places.toNext.length > 0;
  const next = mustOpen || wantNext ? draft : null;
  const todo = closes && sprint.state === 'open';
  return {
    /** Còn phải đóng sprint. */
    todo,
    bad: todo && next !== null && invalidSprint(next).size > 0,
    opensNext: next !== null,
    /** Sprint đã đóng, dù do máy nào, thì lỗi của lần bấm đóng không còn nghĩa. */
    /** Sprint đã đóng mà không phải do lần bấm ở màn này. */
    byOther: !mine,
    error: todo ? error : null,
    /** true = sprint đã đóng. Đóng rồi thì không gửi lần hai: bước sau đó hỏng thì chỉ làm lại bước ấy. */
    run: async (): Promise<boolean> => {
      if (!todo) return true;
      setError(null);
      setMine(true); // tin báo đã đóng có thể tới trước câu trả lời
      try {
        await engine.call('board.sprint.close', { projectId, sprintId: sprint.id, next, ...places });
        return true;
      } catch (err) {
        const e = toApiError(err);
        setMine(mine || e.code === 'internal' || e.reason === 'station_offline');
        setError(refusedText(t, e));
        return false;
      } finally {
        await refreshBoard(qc, projectId);
      }
    },
    fields: (
      <div className="bd-close-cards">
        <p>{t(cards.length > 0 ? 'sprint.closeHint' : 'sprint.closeEmpty')}</p>
        {list}
        <label>
          <input type="checkbox" checked={next !== null} disabled={mustOpen} onChange={(e) => setWantNext(e.target.checked)} /> {t('sprint.openNext')}
        </label>
        {next && <div className="bd-close-next"><SprintFields value={draft} onChange={setDraft} /></div>}
      </div>
    ),
  };
}
