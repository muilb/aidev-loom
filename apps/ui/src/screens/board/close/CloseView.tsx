// Màn "Đóng sprint" ba phần (F17 R52, §5; T-17-102): thẻ chưa xong, bài học, xem trước. Cũng dùng để chọn bài học hay tạo PR sau, cho sprint đã đóng.
// Đóng sprint không chờ bài học: nút đóng có ở cả ba phần.
import { STATION_NOTE_LIMITS } from '@aidev/contracts';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ChoosePanes } from '../../../components/notes/ChoosePanes.tsx';
import { MadeStep } from '../../../components/notes/MadeStep.tsx';
import { PreviewStep } from '../../../components/notes/PreviewStep.tsx';
import { dayText } from '../../../i18n/day.ts';
import { visibleName } from '../../sessions/common/visibleText.ts';
import { deletedAt } from './lessons-model.ts';
import { useCloseView, type ClosePart, type CloseViewProps } from './useCloseView.ts';
import './close.css';

type View = ReturnType<typeof useCloseView>;

function Parts({ v }: { v: View }) {
  const { t } = useTranslation('f17');
  if (v.parts.length < 2) return null;
  return (
    <ol className="bd-close-parts" aria-label={t('close.steps')}>
      {v.parts.map((p: ClosePart, i) => (
        <li key={p}>
          <button type="button" className="sh-btn" aria-current={v.part === p ? 'step' : undefined} disabled={v.busy || (p === 'preview' && !v.state?.canPreview)} onClick={() => v.go(p)}>
            {i + 1}. {t(`close.${p}`)}
          </button>
        </li>
      ))}
    </ol>
  );
}

function CardsPart({ v }: { v: View }) {
  const { t } = useTranslation('f17');
  const count = v.rows.length;
  return (
    <>
      <div className="bd-close-body">
        {v.closing.fields}
        {count > 0 && <p>{t('close.has', { count })}</p>}
        {v.notesFailed && <p className="sh-warn-line">{t('close.noNotes')}</p>}
      </div>
      <footer className="nt-foot">
        <Problems v={v} />
        <div className="nt-foot-row bd-close-end">
          <button type="button" className={count > 0 ? 'sh-btn' : 'sh-btn sh-btn-primary'} disabled={v.blocked} onClick={() => void v.closeOnly()}>
            {t(count > 0 ? 'close.later' : v.closing.opensNext ? 'sprint.closeAndOpen' : 'sprint.closeSubmit')}
          </button>
          {count > 0 && <button type="button" className="sh-btn sh-btn-primary" disabled={v.busy} onClick={() => v.go('lessons')}>{t('close.choose')}</button>}
        </div>
      </footer>
    </>
  );
}

function Problems({ v }: { v: View }) {
  const { t } = useTranslation('f17');
  return (
    <>
      {v.closing.error !== null && <p className="sh-error-line" role="alert">{v.closing.error}</p>}
      {v.part !== 'cards' && v.closing.bad && <p className="sh-warn-line">{t('close.fixNext')}</p>}
      {v.readOnly && <p className="sh-warn-line">{t('refused.station_offline')}</p>}
    </>
  );
}

function LessonsPart({ v }: { v: View }) {
  const { t, i18n } = useTranslation('f17');
  if (!v.pick || !v.state) return null;
  const sum = { count: v.state.chosen, left: v.state.left };
  return (
    <>
      <ChoosePanes notes={v.rows} pick={v.pick} setPick={v.setPick} openId={v.openId} onOpen={v.setOpenId} editing={v.readOnly ? undefined : v.editing} ai={v.ai} />
      <footer className="nt-foot">
        <Problems v={v} />
        <div className="nt-foot-row">
          <p className="nt-summary sh-hint" role="status">{v.closedAt === null ? t('close.sum', { ...sum, days: STATION_NOTE_LIMITS.keepDays }) : t('close.sumClosed', { ...sum, date: dayText(deletedAt(v.closedAt), i18n.language) })}</p>
          {v.closing.todo && <button type="button" className="sh-btn" disabled={v.blocked} onClick={() => void v.closeOnly()}>{t('close.later')}</button>}
          <button type="button" className="sh-btn sh-btn-primary" disabled={v.busy || !v.state.canPreview} onClick={() => v.go('preview')}>{t('close.preview')}</button>
        </div>
      </footer>
    </>
  );
}

function PreviewPart({ projectId, sprintId, v }: { projectId: string; sprintId: string; v: View }) {
  const { t } = useTranslation('f17');
  if (!v.pick) return null;
  const closes = v.closing.todo;
  return (
    <>
      <Problems v={v} />
      <PreviewStep
        projectId={projectId} sprintId={sprintId} notes={v.rows} pick={v.pick} edits={v.edits} onEdits={v.setEdits} drafts={v.editing.drafts} again={v.again} explain={v.explain} locked={v.blocked}
        onBack={v.back} onEditNote={v.held ? undefined : v.editNote}
        later={v.held ? undefined : { label: t(closes ? 'close.prLater' : 'close.decideLater'), run: (now) => v.decide(now, false) }}
        create={{ label: t(v.held ? 'close.makePr' : closes ? 'close.pr' : 'close.decidePr'), run: (now) => v.decide(now, true) }}
      />
    </>
  );
}

export function CloseView(props: CloseViewProps) {
  const { projectId, sprint, what, onClose } = props;
  const { t } = useTranslation('f17');
  const v = useCloseView(props);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => void title.current?.focus({ preventScroll: true }), [v.part]);
  const name = visibleName(sprint.name);
  return (
    <section className="bd-notes bd-close" aria-labelledby="bd-close-title">
      <div className="bd-notes-head">
        <h2 id="bd-close-title" ref={title} tabIndex={-1}>{t(what === 'close' ? 'sprint.closeTitle' : 'close.chooseTitle', { name })}</h2>
        <button type="button" className="sh-btn" disabled={v.busy} onClick={onClose}>{t('accept.back')}</button>
      </div>
      {!v.made && <Parts v={v} />}
      {what === 'close' && !v.closing.todo && <p role="status">{t(v.closing.byOther ? 'close.closedByOther' : 'close.closed', { name })}</p>}
      {v.made ? <MadeStep projectId={projectId} made={v.made} explain={(err) => v.refusal(err, true)} onMade={v.setMade} onDone={onClose} />
        : v.part === 'cards' ? <CardsPart v={v} />
        : v.part === 'lessons' ? <LessonsPart v={v} />
        : v.part === 'preview' ? <PreviewPart projectId={projectId} sprintId={sprint.id} v={v} />
        : v.loading ? <p role="status">{t('common:status.loading')}</p>
        : !v.empty && <p className="sh-warn-line" role="status">{t(v.notesFailed ? 'notes.offline' : 'close.error.already_decided')}</p>}
    </section>
  );
}
