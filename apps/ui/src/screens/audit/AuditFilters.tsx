// Bộ lọc màn Audit (F13 R5, §5; nằm ở sidebar, `FilterSidebar.tsx`): project (ô đổi project của màn, T-16-19, hoặc mọi project), session (chọn từ một dòng),
// loại event, actor, khoảng ngày. Đổi ô nào là lọc lại ngay, không có nút "Áp dụng".
import { DOMAIN_EVENT_TYPES } from '@aidev/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { ScreenProjectSwitcher } from '../../shell/screen-project/ScreenProjectSwitcher.tsx';
import { visibleName } from '../sessions/common/visibleText.ts';
import { ACTOR_CHOICES, EMPTY_DRAFT, isActorChoice, isTypeChoice, type AuditDraft } from './filter.ts';

export interface AuditFiltersProps {
  draft: AuditDraft;
  onChange(next: AuditDraft): void;
  rangeInvalid: boolean;
}

export function AuditFilters({ draft, onChange, rangeInvalid }: AuditFiltersProps) {
  const { t } = useTranslation('f13');
  const id = useId();
  const set = (patch: Partial<AuditDraft>) => onChange({ ...draft, ...patch });
  const dirty = JSON.stringify(draft) !== JSON.stringify(EMPTY_DRAFT);
  return (
    <div className="au-filters" role="group" aria-label={t('filter.label')}>
      <ScreenProjectSwitcher />
      <label className="au-check">
        <input type="checkbox" checked={draft.allProjects} onChange={(e) => set({ allProjects: e.target.checked })} />
        {t('filter.allProjects')}
      </label>
      <span className="au-field">
        <label htmlFor={`${id}-type`}>{t('filter.type')}</label>
        <select id={`${id}-type`} value={draft.type} onChange={(e) => isTypeChoice(e.target.value) && set({ type: e.target.value })}>
          <option value="">{t('filter.any')}</option>
          <option value="decision">{t('filter.decisionGroup')}</option>
          {DOMAIN_EVENT_TYPES.map((ty) => (
            <option key={ty} value={ty}>
              {ty}
            </option>
          ))}
        </select>
      </span>
      <span className="au-field">
        <label htmlFor={`${id}-actor`}>{t('filter.actor')}</label>
        <select id={`${id}-actor`} value={draft.actor} onChange={(e) => isActorChoice(e.target.value) && set({ actor: e.target.value })}>
          <option value="">{t('filter.any')}</option>
          {ACTOR_CHOICES.map((a) => (
            <option key={a} value={a}>
              {t(`actor.${a}`)}
            </option>
          ))}
        </select>
      </span>
      <span className="au-field">
        <label htmlFor={`${id}-from`}>{t('filter.from')}</label>
        <input id={`${id}-from`} type="date" value={draft.from} onChange={(e) => set({ from: e.target.value })} />
        <label htmlFor={`${id}-to`}>{t('filter.to')}</label>
        <input
          id={`${id}-to`}
          type="date"
          value={draft.to}
          aria-invalid={rangeInvalid || undefined}
          aria-describedby={rangeInvalid ? `${id}-range` : undefined}
          onChange={(e) => set({ to: e.target.value })}
        />
      </span>
      {draft.session && (
        <span className="au-chip">
          {t('filter.session', { seq: draft.session.seq })} <bdi>{visibleName(draft.session.title)}</bdi>{' '}
          <button type="button" className="sh-btn" onClick={() => set({ session: null })}>
            {t('filter.clearSession')}
          </button>
        </span>
      )}
      {dirty && (
        <button type="button" className="sh-btn" onClick={() => onChange(EMPTY_DRAFT)}>
          {t('filter.reset')}
        </button>
      )}
      {rangeInvalid && (
        <p id={`${id}-range`} role="alert" className="au-error">
          {t('filter.rangeInvalid')}
        </p>
      )}
    </div>
  );
}
