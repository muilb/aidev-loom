// Tab Kiểm tra của màn session (F03 R6, F08 §5; T-03-19): mỗi lần chạy check / policy (một step run) là một khối —
// từng check ✓ / ✕ / ⟳ cache, thời lượng, summary, findings (file:line, mức độ), đuôi output bung được; khối policy
// là bảng vi phạm, khối review là các thẻ reviewer (F07 §5). Lần chạy cũ của một bước thu thành một dòng, bấm để mở (T-03-35). Danh sách đến từ `useSessionChecks` ở `SessionView` (lọc theo bước chọn ở dải bước).
import type { CheckRunView, PolicyStepOutput, ReviewRunView, SessionDetail } from '@aidev/contracts';
import type { UseInfiniteQueryResult } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckRow } from '../../../components/CheckRow.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { formatElapsed } from '../common/useNow.ts';
import { STEP_SYMBOL } from '../steps/model.ts';
import { visibleCode, visibleName } from '../common/visibleText.ts';
import { latestRuns, mergeRuns, type AnyRun } from './model.ts';
import { ReviewBody, type OpenDiff } from './ReviewCards.tsx';

const short = (sha: string) => sha.slice(0, 7);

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

type FromPr = SessionDetail['fromPr'];

function RunBody({ run, diff, fromPr }: { run: AnyRun; diff: OpenDiff; fromPr: FromPr }) {
  const { t } = useTranslation('f03');
  if (run.uses === 'review') return <ReviewBody run={run} diff={diff} fromPr={fromPr} />;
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
function RunBlock({ run, latest, diff, fromPr }: { run: AnyRun; latest: boolean; diff: OpenDiff; fromPr: FromPr }) {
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
      <span className="visually-hidden">: {run.uses === 'review' && run.cutOff ? t('steps.noResult') : t(`steps.state.${run.state}`)}</span>
      {run.uses !== 'review' && run.auto && <span className="ck-tag">{t('steps.auto')}</span>}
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
          <RunBody run={run} diff={diff} fromPr={fromPr} />
        </div>
      )}
    </section>
  );
}

export interface ChecksTabProps {
  q: UseInfiniteQueryResult<readonly CheckRunView[]>;
  reviews: UseInfiniteQueryResult<readonly ReviewRunView[]>;
  filtered: boolean;
  diff: OpenDiff;
  /** Session bắt đầu từ PR: cách ghi kết quả review khác (F10 R20). */
  fromPr?: FromPr;
}

export function ChecksTab({ q, reviews, filtered, diff, fromPr }: ChecksTabProps) {
  const { t } = useTranslation('f03');
  // Engine chưa có `session.reviews` → không có gì để nói, tab như trước.
  const failed = q.error ?? (reviews.error && toApiError(reviews.error).code !== 'unsupported' ? reviews.error : null);
  const error = failed ? (
    <p className="ck-error" role="alert">
      {t('checks.loadFailed', { code: toApiError(failed).code })}
    </p>
  ) : null;
  // Dữ liệu tạm của bộ lọc cũ không được hiện như kết quả của bộ lọc mới, kể cả khi tải bộ lọc mới lỗi.
  if (!q.data || q.isPlaceholderData || reviews.isPending || reviews.isPlaceholderData) return error ?? <p role="status">{t('common:status.loading')}</p>;
  const runs = mergeRuns({ items: q.data, more: q.hasNextPage }, { items: reviews.data ?? [], more: reviews.hasNextPage });
  const latest = latestRuns(runs);
  const loadMore = () => {
    if (q.hasNextPage) void q.fetchNextPage();
    if (reviews.hasNextPage) void reviews.fetchNextPage();
  };
  // Làm mới lỗi mà đã có dữ liệu: giữ kết quả cũ, báo lỗi phía trên như tab Thay đổi / Sự kiện.
  return (
    <div className="ck">
      {error}
      {runs.length === 0 && <p className="ck-note">{t(filtered ? 'checks.emptyStep' : 'checks.empty')}</p>}
      {runs.map((run) => (
        <RunBlock key={run.stepRunId} run={run} latest={latest.has(run.stepRunId)} diff={diff} fromPr={fromPr} />
      ))}
      {(q.hasNextPage || reviews.hasNextPage) && (
        <button type="button" className="ck-more" disabled={q.isFetchingNextPage || reviews.isFetchingNextPage} onClick={loadMore}>
          {t('checks.loadMore')}
        </button>
      )}
    </div>
  );
}
