// Tab Kiểm tra của màn session (F03 R6, F08 §5; T-03-19): mỗi lần chạy check / policy (một step run) là một khối —
// từng check ✓ / ✕ / ⟳ cache, thời lượng, summary, findings (file:line, mức độ), đuôi output bung được; khối policy
// là bảng vi phạm. Danh sách đến từ `useSessionChecks` ở `SessionView` (lọc theo bước chọn ở dải bước).
import type { CheckResultView, CheckRunView, PolicyStepOutput } from '@aidev/contracts';
import type { UseInfiniteQueryResult } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { formatElapsed } from '../common/useNow.ts';
import { STEP_SYMBOL } from '../steps/model.ts';
import { visibleCode, visibleName } from '../common/visibleText.ts';
import { checkSymbol, findingLocation } from './model.ts';
import './checks.css';

const short = (sha: string) => sha.slice(0, 7);

/** Một kết quả check; tab Checks của project (Self-test, T-12-31) dùng lại. */
export function CheckRow({ r }: { r: CheckResultView }) {
  const { t } = useTranslation('f03');
  return (
    <li className={`ck-check ck-${r.status}`}>
      <div className="ck-line">
        <span className="ck-symbol" aria-hidden>
          {checkSymbol(r)}
        </span>
        <span className="visually-hidden">{t(r.cached ? 'checks.cachedStatus' : `checks.status.${r.status}`)}: </span>
        <span className="ck-name">{r.name}</span>
        <span className="ck-meta">{formatElapsed(r.durationMs)}</span>
        {r.cached && <span className="ck-tag">{t('checks.cached')}</span>}
        {r.flaky && <span className="ck-tag">{t('checks.flaky')}</span>}
        {r.reason && <span className="ck-tag">{t(`checks.reason.${r.reason}`)}</span>}
        {r.exitCode !== null && r.status !== 'passed' && <span className="ck-meta">{t('checks.exitCode', { code: r.exitCode })}</span>}
      </div>
      {r.summary && <p className="ck-summary">{visibleCode(r.summary)}</p>}
      {r.findings.length > 0 && (
        <ul className="ck-findings" aria-label={t('checks.findings', { count: r.findings.length })}>
          {r.findings.map((f, i) => (
            <li key={i}>
              <span className={`ck-sev ck-sev-${f.severity}`}>{t(`checks.severity.${f.severity}`)}</span>{' '}
              {findingLocation(f) !== null && <><code className="ck-loc"><bdi>{findingLocation(f)}</bdi></code>{' '}</>}
              <span className="ck-msg">{visibleCode(f.message)}</span>
            </li>
          ))}
        </ul>
      )}
      {r.outputTail !== null && (
        <details className="ck-output">
          <summary>{t(r.outputTruncated ? 'checks.outputTail' : 'checks.output')}</summary>
          <pre>{visibleCode(r.outputTail)}</pre>
        </details>
      )}
    </li>
  );
}

function PolicyBody({ out }: { out: PolicyStepOutput }) {
  const { t } = useTranslation('f03');
  return (
    <>
      {out.overridden && <p className="ck-note">{t('checks.overridden')}</p>}
      {out.violations.length === 0 ? (
        <p className="ck-note">{t('checks.noViolations')}</p>
      ) : (
        <table className="ck-violations">
          <caption className="visually-hidden">{t('checks.violations', { count: out.violations.length })}</caption>
          <thead>
            <tr>
              <th scope="col">{t('checks.rule')}</th>
              <th scope="col">{t('checks.file')}</th>
              <th scope="col">{t('checks.detail')}</th>
            </tr>
          </thead>
          <tbody>
            {out.violations.map((v, i) => (
              <tr key={i}>
                <td>
                  <code>{v.rule}</code>
                  {v.heuristic && <span className="ck-tag">{t('checks.heuristic')}</span>}
                </td>
                <td>{v.file === null ? '—' : <code><bdi>{visibleName(v.file)}</bdi></code>}</td>
                <td>{visibleCode(v.detail)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function RunBlock({ run }: { run: CheckRunView }) {
  const { t } = useTranslation('f03');
  const duration = run.startedAt !== null && run.endedAt !== null ? formatElapsed(run.endedAt - run.startedAt) : null;
  const heading = t('checks.run', { step: run.stepId, attempt: run.attempt });
  return (
    <section className={`ck-run step-${run.state}`} aria-label={heading}>
      <h3 className="ck-head">
        <span className="ss-symbol" aria-hidden>
          {STEP_SYMBOL[run.state]}
        </span>{' '}
        {heading}
        <span className="visually-hidden">: {t(`steps.state.${run.state}`)}</span>
        {run.auto && <span className="ck-tag">{t('steps.auto')}</span>}
        {duration !== null && <span className="ck-meta">{duration}</span>}
        {run.output !== null && <span className="ck-meta">{t('checks.checkedSha', { sha: short(run.output.checkedSha) })}</span>}
      </h3>
      {run.output === null ? (
        <p className="ck-note">{t('checks.noOutput')}</p>
      ) : run.uses === 'check' ? (
        <ul className="ck-list">
          {run.output.results.map((r) => (
            <CheckRow key={r.name} r={r} />
          ))}
        </ul>
      ) : (
        <PolicyBody out={run.output} />
      )}
    </section>
  );
}

export function ChecksTab({ q, filtered }: { q: UseInfiniteQueryResult<readonly CheckRunView[]>; filtered: boolean }) {
  const { t } = useTranslation('f03');
  const error = q.error ? (
    <p className="ck-error" role="alert">
      {t('checks.loadFailed', { code: toApiError(q.error).code })}
    </p>
  ) : null;
  // Dữ liệu tạm của bộ lọc cũ không được hiện như kết quả của bộ lọc mới, kể cả khi tải bộ lọc mới lỗi.
  if (!q.data || q.isPlaceholderData) return error ?? <p role="status">{t('common:status.loading')}</p>;
  // Làm mới lỗi mà đã có dữ liệu: giữ kết quả cũ, báo lỗi phía trên như tab Thay đổi / Sự kiện.
  return (
    <div className="ck">
      {error}
      {q.data.length === 0 && <p className="ck-note">{t(filtered ? 'checks.emptyStep' : 'checks.empty')}</p>}
      {q.data.map((run) => (
        <RunBlock key={run.stepRunId} run={run} />
      ))}
      {q.hasNextPage && (
        <button type="button" className="ck-more" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
          {t('checks.loadMore')}
        </button>
      )}
    </div>
  );
}
