// Khung tối thiểu (T-16-03): thanh điều hướng theo `screens/registry.ts` + khung chính.
// Luồng C1 thay bằng bố cục 4 vùng, thanh icon + tooltip, sidebar, thanh trạng thái (T-16-05…T-16-08).
import { Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_SCREEN, SCREENS, getScreen, type ScreenId } from '../screens/registry.ts';
import './shell.css';

export function Shell({ initialScreen = DEFAULT_SCREEN }: { initialScreen?: ScreenId }) {
  const { t } = useTranslation();
  const [active, setActive] = useState<ScreenId>(initialScreen);
  const Screen = getScreen(active).component;

  return (
    <div className="shell">
      <nav className="shell-nav" aria-label={t('f16:iconBar.label')}>
        {(['top', 'bottom'] as const).map((placement) => (
          <ul key={placement} className={`shell-nav-group shell-nav-${placement}`}>
            {SCREENS.filter((s) => s.placement === placement).map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  aria-current={s.id === active ? 'page' : undefined}
                  onClick={() => setActive(s.id)}
                >
                  {t(s.labelKey)}
                </button>
              </li>
            ))}
          </ul>
        ))}
      </nav>
      <main className="shell-main">
        <Suspense fallback={<p role="status">{t('common:status.loading')}</p>}>
          <Screen />
        </Suspense>
      </main>
    </div>
  );
}
