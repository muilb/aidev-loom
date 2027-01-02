// Banner toàn app khi khoá audit hỏng (F12 R12b, F13 R4b, AC-13-11 UI, AC-12-42; T-16-17):
//   - `active_key_lost`: báo engine ngừng ghi event + nút "Tạo khoá mới" → hộp xác nhận nói rõ hậu quả, lý do bắt buộc
//     (không rỗng sau khi bỏ khoảng trắng, ≤ 500 ký tự) → `resetKey(lý do)`. Hộp dùng chung: AuditKeyProvider.
//   - `no_safe_storage`: chỉ báo lỗi + hướng xử lý (không có nút tạo khoá) + mở Settings › Bảo mật.
//   - Command trả `audit_unavailable` → mở Settings › Bảo mật, đọc lại trạng thái.
import { useTranslation } from 'react-i18next';
import { useShell } from '../context.tsx';
import { useAuditKeyRefresh, useAuditKeyReset, useAuditKeyState } from './AuditKeyProvider.tsx';
import { useAuditUnavailableListener } from './useAuditKey.ts';

const SECURITY = 'security';

export function AuditKeyBanner() {
  const { t } = useTranslation('f16');
  const shell = useShell();
  const state = useAuditKeyState();
  const refresh = useAuditKeyRefresh();
  const reset = useAuditKeyReset();
  useAuditUnavailableListener(() => {
    shell.navigate('settings', SECURITY);
    refresh();
  });

  const status = state?.status;
  if (status !== 'active_key_lost' && status !== 'no_safe_storage') return null;
  const lost = status === 'active_key_lost';
  return (
    <section className="shell-banner shell-banner-error" aria-labelledby="shell-banner-audit">
      <span className="shell-banner-mark" aria-hidden="true">
        {'⛔'}
      </span>
      <p id="shell-banner-audit" className="shell-banner-text" role="alert">
        {t(lost ? 'auditKey.lost' : state?.help === 'linux' ? 'auditKey.noSafeStorageLinux' : 'auditKey.noSafeStorage')}
      </p>
      {lost ? (
        <button type="button" className="shell-banner-action" onClick={reset.open}>
          {t('auditKey.reset')}
        </button>
      ) : null}
      <button type="button" className="shell-banner-action" onClick={() => shell.navigate('settings', SECURITY)}>
        {t('auditKey.openSettings')}
      </button>
    </section>
  );
}
