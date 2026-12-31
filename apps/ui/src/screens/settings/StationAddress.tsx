// Địa chỉ trạm khi đã nối (F12 R26, F17 R2b; T-17-22): xem và sửa ở một chỗ, lưu riêng. Đổi địa chỉ không đổi dấu đã xác nhận.
import type { BoardSettings } from '@aidev/contracts';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogField } from '../../components/DialogField.tsx';
import { SaveBar } from '../../components/SaveBar.tsx';
import { toApiError } from '../../engine/transport.ts';
import { useDraft } from '../../shell/drafts.ts';
import { useUpdateSettings } from './hooks.ts';
import { parseAddress } from './station-model.ts';

export function StationAddress({ board }: { board: BoardSettings }) {
  const { t } = useTranslation('f17');
  const update = useUpdateSettings();
  const edit = useDraft('settings/station/address', board.address ?? '');
  const address = parseAddress(edit.value);
  // Đang nối trạm thì địa chỉ không được trống; muốn bỏ trạm thì dùng "Ngắt trạm".
  const invalid = edit.dirty && address === null;
  const blocked = !edit.dirty || address === null || update.isPending;
  const save = (e: FormEvent) => {
    e.preventDefault();
    const sent = edit.value;
    // Lỗi hiện qua `update.isError`; bản nháp giữ nguyên.
    if (!blocked) update.mutateAsync({ board: { address } }).then(() => edit.saved(sent), () => undefined);
  };
  return (
    <form className="st-address" noValidate onSubmit={save}>
      <DialogField label={t('station.address')} hint={t('station.addressKeepsCert')} error={invalid ? t('station.addressInvalid') : undefined}>
        {(control) => (
          <input
            {...control}
            type="url"
            data-volatile
            autoComplete="off"
            spellCheck={false}
            value={edit.value}
            onChange={(e) => {
              update.reset();
              edit.set(e.target.value);
            }}
          />
        )}
      </DialogField>
      <SaveBar
        changes={edit.dirty ? 1 : 0}
        saving={update.isPending}
        valid={!blocked}
        onUndo={() => {
          update.reset();
          edit.reset();
        }}
      >
        {update.isError ? <span className="st-error">{t('f12:settings.saveError', { code: toApiError(update.error).code })}</span> : update.isSuccess && <span className="st-hint">{t('f12:settings.saved')}</span>}
      </SaveBar>
    </form>
  );
}
