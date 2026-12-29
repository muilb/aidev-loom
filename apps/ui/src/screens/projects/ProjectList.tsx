// Danh sách project (F12 R22): tên, đường dẫn, số session chạy / chờ, badge sức khoẻ. Bấm ⚠ → mở đúng tab (R24).
import type { ApiOutput } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { healthInfos, healthIssues, type ProjectTab } from './model.ts';

type Item = ApiOutput<'projects.list'>['items'][number];

export interface ProjectListProps {
  items: readonly Item[];
  selectedId: string | null;
  onSelect(projectId: string, tab?: ProjectTab): void;
  /** Vắng = không có nút thêm (cửa sổ project, F16 R24). */
  onAdd: (() => void) | undefined;
}

export function ProjectList({ items, selectedId, onSelect, onAdd }: ProjectListProps) {
  const { t } = useTranslation('f12');
  return (
    <section className="pj-list" aria-label={t('projects.listLabel')}>
      {onAdd && (
        <button type="button" className="pj-add" onClick={onAdd}>
          {t('projects.add')}
        </button>
      )}
      {items.length === 0 && <p className="pj-hint">{t('projects.empty')}</p>}
      <ul>
        {items.map(({ project: p, running, waiting }) => (
          <li key={p.id} className="pj-item">
            <button type="button" className="pj-item-main" aria-current={p.id === selectedId ? 'true' : undefined} onClick={() => onSelect(p.id)}>
              <span className="pj-name">{p.name}</span>
              <span className="pj-path">{p.path}</span>
              <span className="pj-hint">{t('projects.counts', { running, waiting })}</span>
            </button>
            {healthIssues(p.health, p.trust).map((i) => (
              <button
                key={i.key}
                type="button"
                className="pj-badge"
                aria-label={t('projects.badgeAction', { name: p.name, issue: t(`projects.health.${i.key}`) })}
                onClick={() => onSelect(p.id, i.tab)}
              >
                <span aria-hidden="true">{t('projects.warnIcon')}</span> {t(`projects.health.${i.key}`)}
              </button>
            ))}
            {healthInfos(p.health).map((i) => (
              <button
                key={i.key}
                type="button"
                className="pj-badge pj-badge-info"
                aria-label={t('projects.infoAction', { name: p.name, info: t(`projects.health.${i.key}`) })}
                onClick={() => onSelect(p.id, i.tab)}
              >
                <span aria-hidden="true">{t('projects.infoIcon')}</span> {t(`projects.health.${i.key}`)}
              </button>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
