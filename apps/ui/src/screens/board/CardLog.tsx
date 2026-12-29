// Bình luận và lịch sử của thẻ (F17 §5, R34; T-17-23), tải riêng khi mở thẻ. Chữ do thành viên khác viết: hiện như văn bản, ký tự
// vô hình hiện ra.
import { STATION_LIMITS, type ApiOutput, type BoardSnapshot } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { DialogField } from '../../components/DialogField.tsx';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';
import { useDraft } from '../../shell/drafts.ts';
import { visibleCode, visibleName } from '../sessions/common/visibleText.ts';
import { HistoryList } from './HistoryList.tsx';
import { useBoardCommand } from './useBoardCommand.ts';

type Log = NonNullable<ApiOutput<'board.card'>['log']>;
type Members = BoardSnapshot['members'];

function CommentForm({ projectId, cardId, readOnly }: { projectId: string; cardId: string; readOnly: boolean }) {
  const { t, i18n } = useTranslation('f17');
  // Không nằm dưới khoá của form thẻ, để bình luận viết dở không bị tính là thẻ đang sửa.
  const draft = useDraft(`board/${projectId}/comment/${cardId}`, '');
  const text = draft.value;
  const { run, pending, error } = useBoardCommand('board.card.comment', projectId, (sent) => {
    if (text.trim() === sent.text) draft.saved(text);
  });
  const tooLong = text.trim().length > STATION_LIMITS.comment;
  const blocked = readOnly || pending || tooLong || text.trim() === '';
  return (
    <form
      className="bd-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!blocked) run({ projectId, cardId, text: text.trim() });
      }}
    >
      <DialogField label={t('log.write')} error={tooLong ? t('action.reasonError', { max: STATION_LIMITS.comment.toLocaleString(i18n.language) }) : error}>
        {(control) => <textarea {...control} rows={3} value={text} onChange={(e) => draft.set(e.target.value)} />}
      </DialogField>
      <div>
        <button type="submit" className="sh-btn" disabled={blocked}>
          {t('log.send')}
        </button>
        {readOnly && <span className="sh-hint"> {t('action.offline')}</span>}
      </div>
    </form>
  );
}

function Comments({ comments, members, time }: { comments: Log['comments']; members: Members; time: Intl.DateTimeFormat }) {
  const { t } = useTranslation('f17');
  if (comments.length === 0) return <p className="sh-hint">{t('log.noComments')}</p>;
  return (
    <ul className="bd-log">
      {[...comments].sort((a, b) => a.at - b.at).map((c) => (
        <li key={c.id}>
          <div className="sh-hint">
            <bdi>{visibleName(members.find((m) => m.id === c.memberId)?.name ?? t('log.formerMember'))}</bdi> · {time.format(c.at)}
            {c.fromStaleClaim && ` · ${t('log.fromStaleClaim')}`}
          </div>
          <p className="bd-text">{visibleCode(c.text)}</p>
        </li>
      ))}
    </ul>
  );
}

export function CardLog({ projectId, cardId, board, readOnly }: { projectId: string; cardId: string; board: BoardSnapshot; readOnly: boolean }) {
  const { t, i18n } = useTranslation('f17');
  const engine = useEngine();
  const q = useQuery({ queryKey: ['board.card', { projectId, cardId }], queryFn: () => engine.call('board.card', { projectId, cardId }) });
  const time = new Intl.DateTimeFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi'), { dateStyle: 'short', timeStyle: 'short' });
  const log = q.data?.log;
  return (
    <>
      <section>
        <h3>{t('log.comments')}</h3>
        {q.isPending && <p role="status">{t('common:status.loading')}</p>}
        {q.isError && <p className="sh-error-line" role="alert">{t('log.loadError', { code: toApiError(q.error).code })}</p>}
        {log === null && <p className="sh-hint">{t('log.offline')}</p>}
        {log && <Comments comments={log.comments} members={board.members} time={time} />}
      </section>
      <CommentForm projectId={projectId} cardId={cardId} readOnly={readOnly} />
      {log && (
        <details>
          <summary>{t('log.history', { count: log.history.length })}</summary>
          <HistoryList history={log.history} members={board.members} time={time} />
        </details>
      )}
    </>
  );
}
