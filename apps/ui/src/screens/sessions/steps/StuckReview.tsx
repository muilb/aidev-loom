// Review kẹt (F07 R6, AC-07-05): hai vòng liên tiếp còn đúng những finding đó nên lõi dừng, không sửa thêm vòng nữa. Lý do của session
// chỉ là "bước thất bại", nên nói rõ vì sao, liệt kê các finding lặp lại và cách đi tiếp. Bước `agent` tự báo chưa đạt (`fail_when`, F06 §5)
// cũng vậy, kèm nút Bỏ qua: bỏ qua hết lỗi rồi chạy tiếp thì bước đạt.
import type { Id, ReviewFindingView, SelfReportView, SessionDetail, StepView } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId } from 'react';
import { useTranslation } from 'react-i18next';
import { FindingsBox } from '../../../components/approval/FindingsBox.tsx';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { reread } from '../../../engine/reread.ts';
import { visibleCode, visibleName } from '../common/visibleText.ts';

/** Lần chạy của bước `review`, hay bước `agent` có thể đã tự báo chưa đạt, làm session dừng; null = dừng vì chuyện khác. Có kẹt hay không thì xem `reason` của lần chạy đó. */
export function failedReview(session: SessionDetail, steps: readonly StepView[] | undefined): { stepId: string; stepRunId: Id } | null {
  if (session.state !== 'failed' || session.stateReason !== 'step_failed') return null;
  const at = steps?.find((s) => s.stepId === session.currentStepId);
  return (at?.uses === 'review' || at?.uses === 'agent') && at.state === 'failed' && at.lastStepRunId !== null ? { stepId: at.stepId, stepRunId: at.lastStepRunId } : null;
}

/** Finding lặp lại, mỗi finding một dòng dù nhiều reviewer cùng báo; finding người dùng đã bỏ qua thì thôi. */
export function repeatedFindings(reviewers: readonly { findings: readonly ReviewFindingView[] }[]): ReviewFindingView[] {
  const byId = new Map<Id, ReviewFindingView>();
  for (const f of reviewers.flatMap((r) => r.findings)) if (f.state !== 'dismissed' && !byId.has(f.id)) byId.set(f.id, f);
  return [...byId.values()];
}

const REFRESH = new Set(['finding_dismissed', 'finding_reopened']);

function NextSteps({ stepId }: { stepId: string }) {
  const { t } = useTranslation('f03');
  return (
    <>
      <p>{t('changesLimit.next', { action: t('header.resumeFrom') })}</p>
      <ul>
        <li>{t('stuck.fix', { note: t('resume.note') })}</li>
        <li>{t('stuck.manual', { step: visibleName(stepId) })}</li>
      </ul>
    </>
  );
}

function SelfFailed({ session, stepId, stepRunId, self, stuck }: { session: SessionDetail; stepId: string; stepRunId: Id; self: SelfReportView; stuck: boolean }) {
  const { t } = useTranslation('f03');
  const title = useId();
  return (
    <section className="st-limit" aria-labelledby={title}>
      <h3 id={title}>{t('selfReport.failed')}</h3>
      {stuck && <p>{t('stuck.title', { step: visibleName(stepId) })}</p>}
      <FindingsBox sessionId={session.id} cardId={stepRunId} only={self.findings.map((f) => f.id)} />
      {self.fallback && session.resumable && <p>{t('selfReport.accept', { action: t('header.resumeFrom') })}</p>}
      {session.resumable && <NextSteps stepId={stepId} />}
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
  const q = useQuery({ queryKey: ['session.reviews', input], queryFn: () => engine.call('session.reviews', input), refetchOnMount: 'always' });
  const run = q.data?.items[0];
  if (run?.self) return <SelfFailed session={session} stepId={stepId} stepRunId={stepRunId} self={run.self} stuck={run.reason === 'stuck'} />;
  if (run?.reason !== 'stuck') return null;
  const findings = repeatedFindings(run.output?.reviewers ?? []);
  return (
    <section className="st-limit" aria-labelledby={title}>
      <h3 id={title}>{t('stuck.title', { step: visibleName(stepId) })}</h3>
      <p>{t(findings.length > 0 ? 'stuck.stopped' : 'stuck.allDismissed')}</p>
      {findings.length > 0 && (
        <ul className="st-stuck">
          {findings.map((f) => (
            <li key={f.id}>
              {t(`checks.severity.${f.severity}`)}
              {f.file !== null && <code> {visibleName(f.line === null ? f.file : `${f.file}:${f.line}`)}</code>}: {visibleCode(f.message)}
            </li>
          ))}
        </ul>
      )}
      {session.resumable && <NextSteps stepId={stepId} />}
    </section>
  );
}

export function StuckReview({ session, steps }: { session: SessionDetail; steps: readonly StepView[] | undefined }) {
  const at = failedReview(session, steps);
  return at === null ? null : <Stuck key={at.stepRunId} session={session} {...at} />;
}
