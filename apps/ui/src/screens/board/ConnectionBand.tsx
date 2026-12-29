// Dải báo vì sao bảng chỉ xem được (F17 R24, R33; T-17-23): mất kết nối, lệch phiên bản và bên cần cập nhật, chứng chỉ lạ, máy bị thu hồi.
import type { BoardStatus } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';
import { useShell } from '../../shell/context.tsx';

export function ConnectionBand({ status }: { status: BoardStatus }) {
  const { t, i18n } = useTranslation('f17');
  const { navigate } = useShell();
  const { connection, outdated, syncedAt } = status;
  if (connection === 'online' || connection === 'not_joined') return null;
  const why = {
    offline: t('band.offline'),
    connecting: t('band.connecting'),
    version_mismatch: outdated === null ? t('band.version') : t(`band.${outdated}`),
    cert_changed: t('band.cert'),
    revoked: t('band.revoked'),
  }[connection];
  const time = new Intl.DateTimeFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi'), { dateStyle: 'short', timeStyle: 'short' });
  return (
    <div className="bd-band" role="status">
      <span>
        {why} {syncedAt === null ? t('band.readOnly') : t('band.synced', { time: time.format(syncedAt) })}
      </span>
      {(connection === 'cert_changed' || connection === 'revoked') && (
        <button type="button" className="sh-btn" onClick={() => navigate('settings', 'station')}>
          {t('guide.openSettings')}
        </button>
      )}
    </div>
  );
}
