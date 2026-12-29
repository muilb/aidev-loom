// Tab Kiểm tra của màn session (F03 R6, F08 §5; T-03-19): mỗi lần chạy check / policy (một step run) là một khối —
// từng check ✓ / ✕ / ⟳ cache, thời lượng, summary, findings (file:line, mức độ), đuôi output bung được; khối policy
// là bảng vi phạm. Lần chạy cũ của một bước thu thành một dòng, bấm để mở (T-03-35). Danh sách đến từ `useSessionChecks` ở `SessionView` (lọc theo bước chọn ở dải bước).
import type { CheckResultView, CheckRunView, PolicyStepOutput } from '@aidev/contracts';
import type { UseInfiniteQueryResult } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { formatElapsed } from '../common/useNow.ts';
import { STEP_SYMBOL } from '../steps/model.ts';
import { visibleCode, visibleName } from '../common/visibleText.ts';
import { checkSymbol, findingLocation, latestRuns } from './model.ts';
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
        <table className="ck-table">
          <caption className="visually-hidden">{t('checks.findings', { count: r.findings.length })}</caption>
          <thead>
            <tr>
              <th scope="col">{t('f09:findings.severity')}</th>
              <th scope="col">{t('f09:findings.location')}</th>
              <th scope="col">{t('f09:findings.message')}</th>
            </tr>
          </thead>
          <tbody>
            {r.findings.map((f, i) => (
              <tr key={i}>
                <td className={`ck-sev ck-sev-${f.severity}`}>{t(`checks.severity.${f.severity}`)}</td>
                <td className="ck-loc">{findingLocation(f) === null ? '—' : <code><bdi>{findingLocation(f)}</bdi></code>}</td>
                <td className="ck-msg">{visibleCode(f.message)}</td>
              </tr>
            ))}
          </tbody>
        </table>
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
        <table className="ck-table">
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

function RunBody({ run }: { run: CheckRunView }) {
  const { t } = useTranslation('f03');
  if (run.output === null) return <p className="ck-note">{t('checks.noOutput')}</p>;
  if (run.uses !== 'check') return <PolicyBody out={run.output} />;
  return (
    <ul className="ck-list">
      {run.output.results.map((r) => (
        <CheckRow key={r.name} r={r} />
      ))}
    </ul>
  );
}

/** `latest` = lần mới nhất của bước: luôn mở. Lần cũ thu thành một dòng; đang đọc mà có lần mới thì cũng thu lại. */
function RunBlock({ run, latest }: { run: CheckRunView; latest: boolean }) {
  const { t } = useTranslation('f03');
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const duration = run.startedAt !== null && run.endedAt !== null ? formatElapsed(run.endedAt - run.startedAt) : null;
  const heading = t('checks.run', { step: run.stepId, attempt: run.attempt });
  const title = (
    <>
      <span className="ss-symbol" aria-hidden>
        {STEP_SYMBOL[run.state]}
      </span>{' '}
      {heading}
      <span className="visually-hidden">: {t(`steps.state.${run.state}`)}</span>
      {run.auto && <span className="ck-tag">{t('steps.auto')}</span>}
      {duration !== null && <span className="ck-meta">{duration}</span>}
      {run.output !== null && <span className="ck-meta">{t('checks.checkedSha', { sha: short(run.output.checkedSha) })}</span>}
    </>
  );
  return (
    <section className={`ck-run step-${run.state}`} aria-label={heading}>
      <h3 className="ck-head">
        {latest ? (
          title
        ) : (
          <button type="button" className="ck-toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>
            {title}
          </button>
        )}
      </h3>
      {(latest || open) && (
        <div id={bodyId} className="ck-body">
          <RunBody run={run} />
        </div>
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
  const latest = latestRuns(q.data);
  // Làm mới lỗi mà đã có dữ liệu: giữ kết quả cũ, báo lỗi phía trên như tab Thay đổi / Sự kiện.
  return (
    <div className="ck">
      {error}
      {q.data.length === 0 && <p className="ck-note">{t(filtered ? 'checks.emptyStep' : 'checks.empty')}</p>}
      {q.data.map((run) => (
        <RunBlock key={run.stepRunId} run={run} latest={latest.has(run.stepRunId)} />
      ))}
      {q.hasNextPage && (
        <button type="button" className="ck-more" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
          {t('checks.loadMore')}
        </button>
      )}
    </div>
  );
}
