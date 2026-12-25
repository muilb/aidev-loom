// Phần chung của xác minh chuỗi, xuất JSONL và dọn dữ liệu (F13 R4, R6, R9; T-13-16, T-12-41): tiến độ + Huỷ, đã huỷ, mất job, giờ xong. Tiến độ đổi
// nhiều lần mỗi giây nên nằm ngoài vùng `role="status"`: trình đọc màn hình chỉ đọc lúc bắt đầu và lúc xong.
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';
import type { JobKind, JobRunner, JobView } from './audit-jobs.ts';
import { useUsageFormats } from './useUsageFormats.ts';

function CancelButton({ kind, job, cancelling, back }: { kind: JobKind; job: JobRunner<unknown>; cancelling: boolean; back: RefObject<HTMLButtonElement | null> }) {
  const { t } = useTranslation('f13');
  const ref = useRef<HTMLButtonElement>(null);
  // Job xong thì nút này mất: đang giữ focus thì trả về nút bắt đầu, người dùng bàn phím không bị đưa về đầu trang (NFR-09).
  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      if (el !== null && document.activeElement === el) back.current?.focus();
    };
  }, [back]);
  return (
    <button ref={ref} type="button" className="sh-btn" aria-disabled={cancelling} onClick={() => void job.cancel()}>
      {t(cancelling ? 'job.cancelling' : `${kind}.cancel`)}
    </button>
  );
}

/** Giờ xong: kết quả còn trên màn từ trước không bị hiểu nhầm là vừa chạy. */
function FinishedAt({ at }: { at: number }) {
  const { t, i18n } = useTranslation('f13');
  const fmt = new Intl.DateTimeFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi'), { dateStyle: 'short', timeStyle: 'medium' });
  return (
    <time className="au-note" dateTime={new Date(at).toISOString()} data-volatile>
      {t('job.at', { time: fmt.format(at) })}
    </time>
  );
}

export interface JobStatusProps<R> {
  kind: JobKind;
  job: JobRunner<R>;
  view: JobView<R>;
  /** Nút bắt đầu: nhận lại focus khi nút Huỷ mất. */
  back: RefObject<HTMLButtonElement | null>;
  result(r: R): ReactNode;
  failure(code: string, reason: string | undefined): string;
}

export function JobStatus<R>({ kind, job, view, back, result, failure }: JobStatusProps<R>) {
  const { t } = useTranslation('f13');
  const { count } = useUsageFormats();
  const running = view.phase === 'running' ? view : null;
  const { done, total } = running?.progress ?? { done: 0, total: 0 };
  return (
    <div className="au-job">
      <div role="status">
        {'other' in view && view.other && <p>{t(`${kind}.other`)}</p>}
        {view.phase === 'preparing' && <p>{t('job.preparing')}</p>}
        {running && <p>{t(`${kind}.running`)}</p>}
        {view.phase === 'cancelled' && <p>{t(`${kind}.cancelled`)}</p>}
        {view.phase === 'lost' && <p>{t(`${kind}.lost`)}</p>}
        {view.phase === 'done' && result(view.result)}
      </div>
      {running && (
        <div className="au-progress">
          {/* Chưa biết tổng (`total` 0) → thanh không có giá trị, không vẽ thành 0 % hay 100 %. */}
          <progress aria-label={t(`${kind}.running`)} {...(total > 0 ? { value: done, max: total } : {})} />
          <span>{kind === 'export' && total > 0 && done >= total ? t('export.finishing') : t(kind === 'cleanup' ? 'cleanup.progress' : 'job.progress', { done: count(done), total: count(total) })}</span>
          <CancelButton kind={kind} job={job} cancelling={running.cancelling} back={back} />
        </div>
      )}
      {running?.cancelError && (
        <p className="au-error" role="alert">
          {t('job.cancelFailed', { code: running.cancelError })}
        </p>
      )}
      {view.phase === 'failed' && (
        <p className="au-error" role="alert">
          {failure(view.code, view.reason)}
        </p>
      )}
      {'at' in view && <FinishedAt at={view.at} />}
    </div>
  );
}
