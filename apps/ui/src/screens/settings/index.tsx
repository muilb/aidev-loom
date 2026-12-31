// Màn Settings (F12 §4.2–4.5, §5): danh mục trái (Chung · Agent · Jev · Giới hạn · Bảo mật), nội dung phải.
// Chỉ cài đặt cấp app. Chung (T-12-07), Agent (T-12-08), Giới hạn (T-12-36), Bảo mật (T-12-09, T-12-37), Jev (T-12-39).
// Gắn khung (F16): danh mục đang mở = `useScreenLocation()` (khung nhớ, lùi / tiến, lưu `ui.settings`); danh mục
// vào sidebar của màn (F16 R2). Mở từ chỗ khác: `navigate('settings', 'security')` (ví dụ lỗi `audit_unavailable`).
import { SETTINGS_CATEGORIES, type AppSettings } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { RenderGuard } from '../../components/RenderGuard.tsx';
import { ScreenHead } from '../../components/ScreenHead.tsx';
import { UnsavedMark } from '../../components/UnsavedMark.tsx';
import { toApiError } from '../../engine/transport.ts';
import { ScreenSidebar, useScreenLocation } from '../../shell/context.tsx';
import { AgentSettings } from './AgentSettings.tsx';
import { GeneralSettings } from './GeneralSettings.tsx';
import { JevSettings } from './JevSettings.tsx';
import { LimitsSettings } from './LimitsSettings.tsx';
import { SecuritySettings } from './SecuritySettings.tsx';
import { StationSettings } from './StationSettings.tsx';
import { useSettings } from './hooks.ts';
import './settings.css';

export type SettingsCategory = AppSettings['ui']['settings']['category'];

function isCategory(x: string | null): x is SettingsCategory {
  return x !== null && (SETTINGS_CATEGORIES as readonly string[]).includes(x);
}

export default function SettingsScreen() {
  const { t } = useTranslation('f12');
  const settings = useSettings();
  const [location, select] = useScreenLocation();
  const category = isCategory(location) ? location : 'general';

  return (
    <section className="st-screen" aria-labelledby="settings-title">
      {/* Tên màn đã có ở sidebar; đầu trang là tên danh mục (T-12-55). */}
      <ScreenHead id="settings-title" title={t(`settings.category.${category}`)} />
      <div className="st-layout">
        <ScreenSidebar>
          <section className="st-nav" aria-label={t('settings.categories')}>
            <ul className="sh-nav">
              {SETTINGS_CATEGORIES.map((c) => (
                <li key={c}>
                  <button type="button" className="sh-nav-item" aria-current={c === category ? 'page' : undefined} onClick={() => select(c)}>
                    {t(`settings.category.${c}`)}
                    <UnsavedMark prefix={`settings/${c}`} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </ScreenSidebar>
        <div className="st-content">
          <RenderGuard area="main" resetKey={category}>
            {settings.isPending ? (
              <p role="status">{t('common:status.loading')}</p>
            ) : settings.isError ? (
              <p className="st-error" role="alert">
                {t('settings.loadError', { code: toApiError(settings.error).code })}
              </p>
            ) : category === 'agent' ? (
              <AgentSettings view={settings.data} />
            ) : category === 'jev' ? (
              <JevSettings view={settings.data} />
            ) : category === 'limits' ? (
              <LimitsSettings view={settings.data} />
            ) : category === 'security' ? (
              <SecuritySettings security={settings.data.security} />
            ) : category === 'general' ? (
              <GeneralSettings general={settings.data.general} retention={settings.data.retention} />
            ) : (
              <StationSettings view={settings.data} />
            )}
          </RenderGuard>
        </div>
      </div>
    </section>
  );
}
