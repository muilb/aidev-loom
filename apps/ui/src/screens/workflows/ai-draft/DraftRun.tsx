// Kết quả chạy thử của bản nháp (F05 R12, AC-05-35; T-05-46): chạy ngay khi đủ tham số, kèm các giá trị đã dùng để biết mới thử nhánh nào.
import type { ParamDecl } from '@aidev/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ParamsForm } from '../../../dialogs/new-session/params.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { visibleCode, visibleName } from '../../sessions/common/visibleText.ts';
import { RunResult } from '../dry-run/RunResult.tsx';
import { typedErrors, type UsedParam } from './sample-params.ts';
import type { DraftReviewState } from './useDraftReview.ts';
import '../../../dialogs/new-session/new-session.css';
import '../dry-run/dry-run.css';

function Asked({ asked, waiting, onRun }: { asked: Record<string, ParamDecl>; waiting: boolean; onRun(typed: Record<string, string>): void }) {
  const { t } = useTranslation('f05');
  const id = useId();
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [tried, setTried] = useState(false);
  const errors = typedErrors(asked, typed);
  const shown = Object.fromEntries(Object.entries(errors).filter(([, code]) => tried || code !== 'required'));
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (Object.keys(errors).length === 0) onRun(typed);
      }}
    >
      {waiting && <p>{t('aiDraft.run.needs', { names: Object.entries(asked).map(([name, d]) => visibleName(d.label ?? name)).join(', ') })}</p>}
      <ParamsForm id={id} decls={asked} values={typed} errors={shown} onChange={(name, v) => setTyped((s) => ({ ...s, [name]: String(v) }))} />
      <button type="submit" className="sh-btn">
        {t('dryRun.run')}
      </button>
    </form>
  );
}

function Used({ used }: { used: readonly UsedParam[] }) {
  const { t } = useTranslation('f05');
  if (used.length === 0) return null;
  const text = ({ value }: UsedParam) => (value === null ? '' : typeof value === 'boolean' ? t(`aiDraft.run.${value ? 'on' : 'off'}`) : Array.isArray(value) ? value.join(', ') : String(value));
  return (
    <div>
      <p>{t('aiDraft.run.used')}</p>
      <ul className="wf-used">
        {used.map((u) => (
          <li key={u.name}>
            <bdi>{visibleName(u.label)}</bdi>: {u.value !== null && <strong><bdi>{visibleCode(text(u))}</bdi></strong>} <span className="sh-hint">({t(`aiDraft.run.from.${u.from}`)})</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Body({ review }: { review: DraftReviewState }) {
  const { t } = useTranslation('f05');
  const { run } = review;
  if (review.checking) return <p role="status">{t('common:status.loading')}</p>;
  if (review.errors.length > 0 && run.output === null) return <p>{t('aiDraft.run.fixFirst')}</p>;
  if (review.checkError !== null) return null;
  return (
    <>
      {Object.keys(run.asked).length > 0 && <Asked asked={run.asked} waiting={run.waiting} onRun={run.start} />}
      {run.error !== null ? (
        <p className="sh-error-line" role="alert">
          {t('aiDraft.run.failed', { code: toApiError(run.error).code })}{' '}
          <button type="button" className="sh-btn" onClick={run.retry}>
            {t('list.retry')}
          </button>
        </p>
      ) : (
        run.running && <p role="status">{t('dryRun.running')}</p>
      )}
      {run.output !== null && (
        <>
          <RunResult output={run.output} old={false} />
          <Used used={run.used} />
        </>
      )}
    </>
  );
}

export function DraftRun({ review }: { review: DraftReviewState }) {
  const { t } = useTranslation('f05');
  const id = useId();
  return (
    <section className="sh-card wf-dry" aria-labelledby={id}>
      <h3 id={id}>{t('aiDraft.run.title')}</h3>
      <p className="sh-hint">{t('aiDraft.run.about')}</p>
      <div className="wf-dry-outcome">
        <Body review={review} />
      </div>
    </section>
  );
}
