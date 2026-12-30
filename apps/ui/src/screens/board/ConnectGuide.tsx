// Chưa nối trạm (F17 §5, AC-17-35): ba bước nối và nút mở Settings › Trạm.
import { useTranslation } from 'react-i18next';
import { useShell } from '../../shell/context.tsx';

export function ConnectGuide() {
  const { t } = useTranslation('f17');
  const { navigate } = useShell();
  return (
    <section className="sh-card bd-guide" aria-labelledby="bd-guide-title">
      <h2 id="bd-guide-title">{t('guide.title')}</h2>
      <p>{t('guide.intro')}</p>
      <ol>
        {[t('guide.ask'), t('guide.connect'), t('guide.link')].map((step) => <li key={step}>{step}</li>)}
      </ol>
      <button type="button" className="sh-btn sh-btn-primary" onClick={() => navigate('settings', 'station')}>
        {t('guide.openSettings')}
      </button>
    </section>
  );
}
