// Màn Settings (F12 §4.2–4.5, §5): danh mục trái (Chung · Agent · Jev · Giới hạn · Bảo mật), nội dung phải.
// Chỉ cài đặt cấp app. Phase 1: Chung (T-12-07), Agent (T-12-08), Bảo mật (T-12-09); Jev, Giới hạn: "có ở phase sau".
import { SETTINGS_CATEGORIES, type AppSettings } from '@aidev/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { AgentSettings } from './AgentSettings.tsx';
import { GeneralSettings } from './GeneralSettings.tsx';
import { SecuritySettings } from './SecuritySettings.tsx';
import { useSettings, useUpdateSettings } from './hooks.ts';
import './settings.css';

export type SettingsCategory = AppSettings['ui']['settings']['category'];

/** Danh mục chưa có ở Phase 1 (F12 plan §1). */
const LATER_PHASE: ReadonlySet<SettingsCategory> = new Set(['jev', 'limits']);

export interface SettingsScreenProps {
  /** Mở thẳng một danh mục (ví dụ lỗi `audit_unavailable` → Bảo mật, F12 R12b); vắng → danh mục lần trước. */
  category?: SettingsCategory;
}

export default function SettingsScreen({ category: forced }: SettingsScreenProps = {}) {
  const { t } = useTranslation('f12');
  const settings = useSettings();
  const update = useUpdateSettings();
  const [chosen, setChosen] = useState<SettingsCategory | undefined>(forced);
  const category: SettingsCategory = chosen ?? settings.data?.ui.settings.category ?? 'general';

  function select(c: SettingsCategory) {
    setChosen(c);
    // Nhớ danh mục cho lần mở sau (F16 §6 `ui.settings`); lỗi lưu không chặn điều hướng.
    update.mutate({ ui: { settings: { category: c } } });
  }

  return (
    <section className="st-screen" aria-labelledby="settings-title">
      <h1 id="settings-title" className="st-title">
        {t('f16:screen.settings')}
      </h1>
      <div className="st-layout">
        <section className="st-nav" aria-label={t('settings.categories')}>
          <ul>
            {SETTINGS_CATEGORIES.map((c) => (
              <li key={c}>
                <button type="button" aria-current={c === category ? 'page' : undefined} onClick={() => select(c)}>
                  {t(`settings.category.${c}`)}
                </button>
              </li>
            ))}
          </ul>
        </section>
        <div className="st-content">
          <h2>{t(`settings.category.${category}`)}</h2>
          {settings.isPending ? (
            <p role="status">{t('common:status.loading')}</p>
          ) : settings.isError ? (
            <p className="st-error" role="alert">
              {t('settings.loadError', { code: toApiError(settings.error).code })}
            </p>
          ) : LATER_PHASE.has(category) ? (
            <p className="st-hint">{t('common:placeholder.laterPhase')}</p>
          ) : category === 'agent' ? (
            <AgentSettings agents={settings.data.agents} />
          ) : category === 'security' ? (
            <SecuritySettings />
          ) : category === 'general' ? (
            <GeneralSettings general={settings.data.general} />
          ) : (
            <p className="st-hint">{t('common:placeholder.building')}</p>
          )}
        </div>
      </div>
    </section>
  );
}
