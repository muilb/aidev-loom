// Kết quả resolve thực tế theo vai trò (F12 R7, 02 §7.2): mục được chọn + lý do bỏ qua từng mục đứng trước.
// Hiển thị nguyên văn `agents.resolve`, không tính lại — UI không bao giờ khác cái chạy thật (AC-12-08).
import type { AgentResolution } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { UnscopedBadge } from '../../components/UnscopedBadge.tsx';

export function ResolveList({ roles }: { roles: readonly AgentResolution[] }) {
  const { t } = useTranslation('f12');
  return (
    <table className="pj-table">
      <thead>
        <tr>
          <th scope="col">{t('agents.role')}</th>
          <th scope="col">{t('agents.selected')}</th>
          <th scope="col">{t('agents.skipped')}</th>
        </tr>
      </thead>
      <tbody>
        {roles.map((r) => (
          <tr key={r.role}>
            <th scope="row">
              {r.role}
              {r.role !== r.base && <span className="pj-hint"> {t('agents.baseOf', { base: r.base })}</span>}
            </th>
            <td>
              {r.selected ? `${r.selected.provider} / ${r.selected.model}` : <span className="pj-error">{t('agents.none')}</span>}
              {r.selected && r.unscoped && <UnscopedBadge />}
            </td>
            <td>
              {r.skipped.length === 0
                ? t('agents.noSkipped')
                : r.skipped.map((s) => (
                    <span key={`${s.ref.provider}/${s.ref.model}`} className="pj-skip">
                      {t('agents.skip', { provider: s.ref.provider, model: s.ref.model, reason: t(`agents.reason.${s.reason}`) })}
                    </span>
                  ))}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
