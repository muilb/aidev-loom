// Kết quả "Xác minh chuỗi" (F13 R4, §5; T-13-16, T-13-27; AC-13-01, AC-13-02, AC-13-12 phần UI): nguyên vẹn / khớp nhưng có
// event chưa kiểm được chữ ký (kèm số event) / gãy tại `#id` + lý do / bị cắt sau `#id`. Kết luận nằm trong chữ, ký hiệu và màu chỉ thêm vào.
import type { VerifyResult } from '@aidev/contracts';
import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { JobRunner, JobView } from './audit-jobs.ts';
import { JobStatus } from './JobStatus.tsx';
import { useUsageFormats } from './useUsageFormats.ts';

function Result({ r }: { r: VerifyResult }) {
  const { t } = useTranslation('f13');
  const { count } = useUsageFormats();
  const n = count(r.count);
  if (r.status === 'ok') {
    const hashOnly = r.macUnverified > 0;
    return (
      <>
        <p className={hashOnly ? 'au-warn' : 'au-ok'}>
          <span aria-hidden="true">{hashOnly ? '⚠ ' : '✓ '}</span>
          {r.count === 0 ? t('verify.empty') : t(hashOnly ? 'verify.okHash' : 'verify.ok', { n, id: r.lastId })}
        </p>
        {r.count > 0 && <p>{t('verify.macUnverified', { n: count(r.macUnverified) })}</p>}
      </>
    );
  }
  return (
    <>
      <p className="au-bad">
        <span aria-hidden="true">✕ </span>
        {r.status === 'broken' && t('verify.broken', { id: r.brokenAt })}
        {r.status === 'truncated' && (r.count === 0 ? t('verify.truncatedAll', { anchor: r.anchorId }) : t('verify.truncated', { id: r.lastId, anchor: r.anchorId }))}
      </p>
      {r.status === 'broken' && (
        <p>
          {t('row.reason')} {t(`verify.reason.${r.reason}`)} (<code>{r.reason}</code>)
        </p>
      )}
      <p>{t('verify.checked', { n })}</p>
    </>
  );
}

export function VerifyStatus({ job, view, back }: { job: JobRunner<VerifyResult>; view: JobView<VerifyResult>; back: RefObject<HTMLButtonElement | null> }) {
  const { t } = useTranslation('f13');
  return (
    <section className="au-panel" aria-label={t('verify.action')}>
      <JobStatus
        kind="verify"
        job={job}
        view={view}
        back={back}
        result={(r) => <Result r={r} />}
        failure={(code) => (code === 'audit_unavailable' ? t('verify.noKey') : t('verify.failed', { code }))}
      />
    </section>
  );
}
