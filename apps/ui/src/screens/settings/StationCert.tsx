// Dấu nhận dạng của chứng chỉ trạm (F17 R2, R2b; T-17-22): hiện dấu đọc được để người dùng so rồi xác nhận. Dấu khác bản đã
// xác nhận thì hiện cả hai; không có đường nào nối mà bỏ qua bước này.
import { groupFingerprint } from '@aidev/contracts';
import { useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useStationCommand, useStationError } from './useStation.ts';

/** Chia nhóm giống lệnh của trạm, để so bằng mắt. */
export function Fingerprint({ value }: { value: string }) {
  return <code className="st-cert">{groupFingerprint(value)}</code>;
}

export interface StationCertProps {
  address: string;
  /** Dấu trạm đang dùng, vừa đọc bằng `board.probe`. */
  fingerprint: string;
  /** Dấu khác đã xác nhận trước đây trên máy này. */
  previous: string | null;
  onConfirmed(): void;
  onReject(): void;
}

export function StationCert({ address, fingerprint, previous, onConfirmed, onReject }: StationCertProps) {
  const { t } = useTranslation('f17');
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const confirm = useStationCommand('board.confirmCert');
  const errorText = useStationError();
  // Bước mới hiện ra: trình đọc màn hình đọc dấu, Tab đi tiếp vào hai nút.
  useEffect(() => void box.current?.focus(), []);
  return (
    <div ref={box} className="st-cert-check" role="group" aria-labelledby={`${id}-title`} aria-describedby={`${id}-now ${id}-hint`} tabIndex={-1}>
      <h4 id={`${id}-title`}>{t('station.cert.title')}</h4>
      <div id={`${id}-now`}>
        <Fingerprint value={fingerprint} />
      </div>
      <p id={`${id}-hint`} className="st-hint">
        {t('station.cert.compare')}
      </p>
      {previous !== null && (
        <>
          <p className="st-warn">{t('station.cert.different')}</p>
          <p className="st-hint">{t('station.cert.previous')}</p>
          <Fingerprint value={previous} />
        </>
      )}
      {confirm.isError && (
        <p className="st-error" role="alert">
          {errorText(confirm.error)}
        </p>
      )}
      <div className="st-buttons">
        <button type="button" className="sh-btn sh-btn-primary" disabled={confirm.isPending} onClick={() => void confirm.mutateAsync({ address, fingerprint }).then(onConfirmed, () => undefined)}>
          {t('station.cert.confirm')}
        </button>
        <button type="button" className="sh-btn" disabled={confirm.isPending} onClick={onReject}>
          {t('station.cert.reject')}
        </button>
      </div>
    </div>
  );
}
