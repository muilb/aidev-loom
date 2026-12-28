// Settings › Bảo mật › Phạm vi đọc cấp app (F12 R15, 02 §7.3; AC-12-11). `worktree` là mặc định; đổi sang `unrestricted`
// phải qua hộp xác nhận nêu hậu quả (nút Huỷ nhận focus sẵn, Enter / Esc không đổi gì); về `worktree` thì đổi ngay.
// Ô chọn luôn theo giá trị engine đang giữ: chưa xác nhận hoặc lưu lỗi thì không đổi. Engine ghi `settings_changed`.
import type { AppSettings } from '@aidev/contracts';
import { AlertDialog } from 'radix-ui';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { useUpdateSettings } from './hooks.ts';

type ReadScope = AppSettings['security']['readScope'];
const SCOPES: readonly ReadScope[] = ['worktree', 'unrestricted'];
/** Số hậu quả nêu trong hộp xác nhận (`security.readScope.confirm.risk.<i>`). */
const RISKS = [1, 2, 3, 4] as const;

function UnrestrictedConfirm({ open, onOpenChange, onConfirm }: { open: boolean; onOpenChange(v: boolean): void; onConfirm(): void }) {
  const { t } = useTranslation('f12');
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="st-overlay" />
        <AlertDialog.Content className="st-dialog">
          <AlertDialog.Title>{t('security.readScope.confirm.title')}</AlertDialog.Title>
          <AlertDialog.Description asChild>
            <div>
              <p>{t('security.readScope.confirm.body')}</p>
              <ul>
                {RISKS.map((i) => (
                  <li key={i}>{t(`security.readScope.confirm.risk.${i}`)}</li>
                ))}
              </ul>
            </div>
          </AlertDialog.Description>
          <div className="st-actions">
            <AlertDialog.Cancel asChild>
              <button type="button">{t('security.readScope.confirm.cancel')}</button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <button type="button" className="st-danger" onClick={onConfirm}>
                {t('security.readScope.confirm.yes')}
              </button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

export function ReadScopeSection({ value }: { value: ReadScope }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const update = useUpdateSettings();
  const [asking, setAsking] = useState(false);
  const save = (readScope: ReadScope) => update.mutate({ security: { readScope } });

  function choose(next: ReadScope) {
    if (next === value) return;
    if (next === 'unrestricted') setAsking(true);
    else save(next);
  }

  return (
    <fieldset className="st-group" aria-describedby={`${id}-hint`} disabled={update.isPending}>
      <legend>{t('security.readScope.title')}</legend>
      {SCOPES.map((s) => (
        <div key={s}>
          <label className="st-option">
            <input type="radio" name={`${id}-scope`} value={s} checked={value === s} aria-describedby={`${id}-${s}`} onChange={() => choose(s)} />
            {t(`security.readScope.value.${s}`)}
          </label>
          <p id={`${id}-${s}`} className="st-hint">
            {t(`security.readScope.explain.${s}`)}
          </p>
        </div>
      ))}
      {value === 'unrestricted' && (
        <p className="st-warn" role="note">
          {t('security.readScope.active')}
        </p>
      )}
      <p id={`${id}-hint`} className="st-hint">
        {t('security.readScope.applies')}
      </p>
      <p className="st-status" role="status">
        {update.isPending ? t('common:status.loading') : update.isSuccess ? t('settings.saved') : ''}
      </p>
      {update.isError && (
        <p className="st-error" role="alert">
          {t('settings.saveError', { code: toApiError(update.error).code })}
        </p>
      )}
      <UnrestrictedConfirm open={asking} onOpenChange={setAsking} onConfirm={() => save('unrestricted')} />
    </fieldset>
  );
}
