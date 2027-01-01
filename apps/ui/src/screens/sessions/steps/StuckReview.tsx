// Review kẹt (F07 R6, AC-07-05): hai vòng liên tiếp còn đúng những finding đó nên lõi dừng, không sửa thêm vòng nữa. Lý do của session
// chỉ là "bước thất bại", nên nói rõ vì sao, liệt kê các finding lặp lại kèm nút Bỏ qua (T-07-26) và cách đi tiếp. Bước `agent` tự báo chưa đạt (`fail_when`, F06 §5)
// cũng vậy.
import type { Id, SelfReportView, SessionDetail, StepView } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId } from 'react';
import { useTranslation } from 'react-i18next';
import { FindingsBox } from '../../../components/approval/FindingsBox.tsx';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { reread } from '../../../engine/reread.ts';
import { whileOpen } from '../../../engine/while-open.ts';
import { visibleName } from '../common/visibleText.ts';

/** Lần chạy của bước `review`, hay bước `agent` có thể đã tự báo chưa đạt, làm session dừng; null = dừng vì chuyện khác. Có kẹt hay không thì xem `reason` của lần chạy đó. */
export function failedReview(session: SessionDetail, steps: readonly StepView[] | undefined): { stepId: string; stepRunId: Id } | null {
  if (session.state !== 'failed' || session.stateReason !== 'step_failed') return null;
  const at = steps?.find((s) => s.stepId === session.currentStepId);
  return (at?.uses === 'review' || at?.uses === 'agent') && at.state === 'failed' && at.lastStepRunId !== null ? { stepId: at.stepId, stepRunId: at.lastStepRunId } : null;
}

const REFRESH = new Set(['finding_dismissed', 'finding_reopened']);

/** `left`: còn finding chưa bỏ qua; hết rồi thì chỉ cần chạy tiếp. `dismiss`: nêu thêm cách bỏ qua; thẻ đã có câu riêng về việc đó thì thôi. */
function NextSteps({ stepId, left, dismiss = true }: { stepId: string; left: boolean; dismiss?: boolean }) {
  const { t } = useTranslation('f03');
  if (!left) return <p>{t('stuck.continue', { action: t('header.resumeFrom'), step: visibleName(stepId) })}</p>;
  return (
    <>
      <p>{t('changesLimit.next', { action: t('header.resumeFrom') })}</p>
      <ul>
        <li>{t('stuck.fix', { note: t('resume.note') })}</li>
        <li>{t('stuck.manual')}</li>
        {dismiss && <li>{t('stuck.dismiss', { step: visibleName(stepId) })}</li>}
      </ul>
    </>
  );
}

/** Không có finding nào thì không phải là đã bỏ qua hết. */
const anyLeft = (findings: readonly { state: string }[]) => findings.length === 0 || findings.some((f) => f.state !== 'dismissed');

function SelfFailed({ session, stepId, stepRunId, self, stuck }: { session: SessionDetail; stepId: string; stepRunId: Id; self: SelfReportView; stuck: boolean }) {
  const { t } = useTranslation('f03');
  const title = useId();
  const left = anyLeft(self.findings);
  return (
    <section className="st-limit" aria-labelledby={title}>
      <h3 id={title}>{t('selfReport.failed')}</h3>
      {stuck && <p>{t('stuck.title', { step: visibleName(stepId) })}</p>}
      <FindingsBox sessionId={session.id} cardId={stepRunId} only={self.findings.map((f) => f.id)} />
      {self.fallback && left && session.resumable && <p>{t('selfReport.accept', { action: t('header.resumeFrom') })}</p>}
      {session.resumable && <NextSteps stepId={stepId} left={left} dismiss={!self.fallback} />}
    </section>
  );
}

function Stuck({ session, stepId, stepRunId }: { session: SessionDetail; stepId: string; stepRunId: Id }) {
  const { t } = useTranslation('f03');
  const engine = useEngine();
  const qc = useQueryClient();
  const title = useId();
  const input = { sessionId: session.id, stepRunId };
  useEffect(
    () =>
      engine.subscribe(`session:${session.id}`, (events) => {
        if (events.some((e) => e.type === 'event' && REFRESH.has(e.event.type))) void reread(qc, ['session.reviews', { sessionId: session.id, stepRunId }]);
      }),
    [engine, qc, session.id, stepRunId],
  );
  const q = useQuery({ queryKey: ['session.reviews', input], ...whileOpen(() => engine.call('session.reviews', input)) });
  const run = q.data?.items[0];
  if (run?.self) return <SelfFailed session={session} stepId={stepId} stepRunId={stepRunId} self={run.self} stuck={run.reason === 'stuck'} />;
  // Chưa chấm được (R3b): lý do của session chỉ là "bước thất bại", nên nói rõ ở đây.
  if (run?.cutOff) {
    return (
      <div className="st-limit">
        <p>{t(`checks.review.cutOff.${run.cutOff}`)}</p>
        {session.resumable && <p>{t('stuck.continue', { action: t('header.resumeFrom'), step: visibleName(stepId) })}</p>}
      </div>
    );
  }
  // Không có gì để review (R1e): lý do của session chỉ là "bước thất bại", nên nói rõ ở đây.
  if (run?.reason === 'no_changes' || run?.reason === 'dirty_tree') return <div className="st-limit"><p>{t(`checks.review.${run.reason}`)}</p></div>;
  if (run?.reason !== 'stuck') return null;
  const findings = (run.output?.reviewers ?? []).flatMap((r) => r.findings);
  const left = anyLeft(findings);
  return (
    <section className="st-limit" aria-labelledby={title}>
      <h3 id={title}>{t('stuck.title', { step: visibleName(stepId) })}</h3>
      <p>{t(left ? 'stuck.stopped' : 'stuck.allDismissed')}</p>
      <FindingsBox sessionId={session.id} cardId={stepRunId} only={findings.map((f) => f.id)} />
      {session.resumable && <NextSteps stepId={stepId} left={left} />}
    </section>
  );
}

export function StuckReview({ session, steps }: { session: SessionDetail; steps: readonly StepView[] | undefined }) {
  const at = failedReview(session, steps);
  return at === null ? null : <Stuck key={at.stepRunId} session={session} {...at} />;
}
