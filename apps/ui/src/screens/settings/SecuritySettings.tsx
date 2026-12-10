// Settings › Bảo mật — Phase 1 (F12 R10; T-12-09): mức cô lập đang dùng (`isolation.status`, v1: Mức A) với giải thích
// ngắn: ngăn được gì, không ngăn được gì, quy tắc sử dụng (README §9). Chưa có lựa chọn mức khác ở v1.
// Khoá audit (R12b, T-12-13): `AuditKeySection`. "Xuất gói chẩn đoán" (R12): `DiagnosticsSection`.
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { AuditKeySection } from './AuditKeySection.tsx';
import { DiagnosticsSection } from './DiagnosticsSection.tsx';

/** Số mục của từng danh sách giải thích (khoá `security.isolation.<danh sách>.<i>`). */
const ITEMS = { prevents: 4, notPrevented: 2, rules: 3 } as const;

function ExplainList({ list }: { list: keyof typeof ITEMS }) {
  const { t } = useTranslation('f12');
  return (
    <>
      <h4>{t(`security.isolation.${list}.title`)}</h4>
      <ul>
        {Array.from({ length: ITEMS[list] }, (_, i) => (
          <li key={i}>{t(`security.isolation.${list}.${i + 1}`)}</li>
        ))}
      </ul>
    </>
  );
}

export function SecuritySettings() {
  const { t } = useTranslation('f12');
  const engine = useEngine();
  const iso = useQuery({ queryKey: ['isolation.status', {}], queryFn: () => engine.call('isolation.status', {}) });
  if (iso.isPending) return <p role="status">{t('common:status.loading')}</p>;
  if (iso.isError) return <p className="st-error">{t('settings.loadError', { code: toApiError(iso.error).code })}</p>;
  const level = iso.data.level;
  return (
    <div className="st-form">
      <section className="st-group" aria-labelledby="st-iso-title">
        <h3 id="st-iso-title">{t('security.isolation.title')}</h3>
        <p>
          <strong>{t(`security.isolation.level.${level}`)}</strong>
        </p>
        <p className="st-hint">{t('security.isolation.onlyA')}</p>
        {level === 'A' && (
          <>
            <ExplainList list="prevents" />
            <ExplainList list="notPrevented" />
            <ExplainList list="rules" />
          </>
        )}
      </section>
      <AuditKeySection />
      <DiagnosticsSection />
    </div>
  );
}
