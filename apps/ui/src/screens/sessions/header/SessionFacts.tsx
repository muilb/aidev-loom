// Thông tin chỉ đọc ở header (F03 R1, R11): project, mức cô lập, yêu cầu một dòng, thanh budget token / phút, `Jev n/max`.
// Số nào engine chưa trả thì không vẽ, không thay bằng 0.
import type { SessionDetail } from '@aidev/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { intlLocale, isLanguage } from '../../../i18n/i18n.ts';
import { useProjects } from '../../projects/hooks.ts';
import { visibleCode } from '../common/visibleText.ts';

/** Tên project; chưa đọc được danh sách hoặc project không còn → không hiện gì. */
export function ProjectName({ projectId }: { projectId: string }) {
  const name = useProjects().data?.items.find((i) => i.project.id === projectId)?.project.name;
  return name === undefined ? null : <span className="sh-meta">{name}</span>;
}

export function IsolationLabel({ level }: { level: SessionDetail['isolationLevel'] }) {
  const { t } = useTranslation('f03');
  return (
    <span className="sh-meta" title={t(`f02:isolation.${level}`)}>
      {t('f16:statusBar.isolation', { level })}
    </span>
  );
}

/** Yêu cầu: một dòng, bấm để bung. Lúc bung, chữ nằm ngoài nút để bôi đen / chép được. */
export function RequestLine({ request }: { request: string }) {
  const { t } = useTranslation('f03');
  const [open, setOpen] = useState(false);
  const id = useId();
  const text = visibleCode(request);
  return (
    <div className="sh-request">
      <button type="button" className="sh-request-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        <span aria-hidden="true">{open ? '▾' : '▸'}</span> <span className="sh-meta">{t('header.request')}</span>
        {!open && <bdi className="sh-request-line"> {text}</bdi>}
      </button>
      <div id={id} className="sh-request-full" hidden={!open} tabIndex={open ? 0 : undefined}>
        {open && text}
      </div>
    </div>
  );
}

function Meter({ label, used, cap }: { label: string; used: number; cap: number | null }) {
  const { t, i18n } = useTranslation('f03');
  const nf = new Intl.NumberFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi'), { maximumFractionDigits: 0 });
  // Làm tròn xuống: chưa chạm trần thì không hiện như đã chạm.
  const shown = Math.floor(used);
  const text = cap === null ? t('header.usedNoCap', { used: nf.format(shown) }) : t('header.usedOfCap', { used: nf.format(shown), cap: nf.format(cap) });
  return (
    <span className="sh-meter">
      <span className="sh-meta">{label}</span>
      {cap !== null && cap > 0 && (
        <span className="sh-meter-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={cap} aria-valuenow={Math.min(shown, cap)} aria-valuetext={text}>
          <span className="sh-meter-fill" style={{ width: `${Math.min(100, (used / cap) * 100)}%` }} />
        </span>
      )}
      <span className="sh-meter-text">{text}</span>
    </span>
  );
}

export function BudgetMeters({ session: { budget, usage } }: { session: SessionDetail }) {
  const { t } = useTranslation('f03');
  return (
    <>
      <Meter label={t('header.tokens')} used={usage.tokens} cap={budget.tokens} />
      <Meter label={t('header.minutes')} used={usage.minutes} cap={budget.minutes} />
      {budget.decisions !== undefined && usage.decision !== undefined && (
        <span className="sh-meter-text" title={t('header.jevHint')}>
          {t('header.jev', { used: usage.decision.calls, max: budget.decisions.calls })}
        </span>
      )}
    </>
  );
}
