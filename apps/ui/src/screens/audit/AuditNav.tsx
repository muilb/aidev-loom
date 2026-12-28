// Hai mục của màn Audit ở đầu sidebar (F13 §5, T-13-26): danh sách event, báo cáo usage. Kiểu dùng chung `.sh-nav`.
import { useTranslation } from 'react-i18next';

export type AuditView = 'events' | 'usage';

const LABELS = { events: 'nav.events', usage: 'usage.open' } as const;

export function AuditNav({ view, onSelect }: { view: AuditView; onSelect(view: AuditView): void }) {
  const { t } = useTranslation('f13');
  return (
    // Không dùng <nav>: thanh icon của khung là vùng điều hướng duy nhất, như danh mục của Settings.
    <section aria-label={t('nav.label')}>
      <ul className="sh-nav">
        {(['events', 'usage'] as const).map((v) => (
          <li key={v}>
            <button type="button" className="sh-nav-item" aria-current={v === view ? 'page' : undefined} onClick={() => onSelect(v)}>
              {t(LABELS[v])}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
