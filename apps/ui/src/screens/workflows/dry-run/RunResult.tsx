// Kết quả chạy thử (F05 R7, AC-05-05, AC-05-11; T-05-32): kết cục trước, rồi trình tự bước. Trình tự có thể tới 500 dòng nên cuộn trong khung.
import type { DryRunOutput } from '@aidev/contracts';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../../sessions/common/visibleText.ts';

const MARK = { passed: '✓', failed: '✕', skipped: '–' } as const;

function Run({ r, index }: { r: DryRunOutput['runs'][number]; index: number }) {
  const { t } = useTranslation('f05');
  return (
    <tr data-result={r.result}>
      <td className="wf-step-no">{index}</td>
      <th scope="row">
        <bdi>{visibleName(r.stepId)}</bdi>
      </th>
      <td>{t('dryRun.attempt', { count: r.attempt })}</td>
      <td>
        <span className="wf-dry-mark">
          <span aria-hidden="true">{MARK[r.result]}</span> {t(`dryRun.result.${r.result}`)}
        </span>
        {r.label !== undefined && (
          <div>
            {t('dryRun.label')}:{' '}
            {r.label === null ? (
              t('dryRun.labelUnsure')
            ) : (
              <code>
                <bdi>{visibleName(r.label)}</bdi>
              </code>
            )}
          </div>
        )}
        {r.dependsOnResult && <div className="wf-dry-depends">{t('dryRun.depends')}</div>}
      </td>
    </tr>
  );
}

/** Kết cục thành một câu; `t` của khối chữ `f05`. */
export function endText(t: TFunction<'f05'>, { end, runs }: DryRunOutput): string {
  if (end.state === 'truncated') return t('dryRun.end.truncated', { count: runs.length });
  if (end.state === 'succeeded') return t('dryRun.end.succeeded', { count: runs.length });
  const last = runs.at(-1);
  const reason = end.reason === null ? t('dryRun.end.noReason') : t(`f03:failReason.${end.reason}`, { defaultValue: end.reason });
  return last ? t('dryRun.end.failed', { step: visibleName(last.stepId), reason }) : t('dryRun.end.failedEarly', { reason });
}

export function RunResult({ output, old }: { output: DryRunOutput; old: boolean }) {
  const { t } = useTranslation('f05');
  const end = endText(t, output);
  return (
    <div className="wf-dry-result" data-old={old ? 'true' : undefined}>
      <div role="status">
        {old && <p className="sh-warn-line">⚠ {t('dryRun.old')}</p>}
        <p className="wf-dry-end" data-state={output.end.state}>
          {end}
        </p>
      </div>
      {output.runs.length > 0 && (
        <div className="wf-dry-scroll" role="region" tabIndex={0} aria-label={t('dryRun.runs')}>
          <table className="sh-table" aria-label={t('dryRun.runs')}>
            <thead>
              <tr>
                {(['no', 'step', 'attempt', 'result'] as const).map((c) => (
                  <th key={c} scope="col">
                    <span className={c === 'no' ? 'visually-hidden' : undefined}>{t(`dryRun.col.${c}`)}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {output.runs.map((r, i) => (
                <Run key={i} r={r} index={i + 1} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
