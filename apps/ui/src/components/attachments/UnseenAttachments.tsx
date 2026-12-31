// Phiên mới của hãng chưa thấy đính kèm của các tin cũ (F18 R16): báo, và cho đính kèm lại vào tin đang soạn.
import { ATTACHMENTS_PER_INPUT, type AttachmentRef } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { useReceiverName } from './receiver-name.ts';

export interface UnseenAttachmentsProps {
  provider: string;
  files: readonly AttachmentRef[];
  /** Vắng = không phải lượt mới nhất, hoặc màn này không có ô nhập. */
  onReattach?: ((files: readonly AttachmentRef[]) => void) | undefined;
}

export function UnseenAttachments({ provider, files, onReattach }: UnseenAttachmentsProps) {
  const { t } = useTranslation('f18');
  const name = useReceiverName();
  const kept = files.filter((f) => f.state === 'kept');
  // Nhiều hơn số file một tin nhận được thì chọn từng file, không tự cắt bớt (R7).
  const all = kept.length <= ATTACHMENTS_PER_INPUT;
  return (
    <div className="att-unseen">
      <p>{t('unseen', { name: name(provider), count: files.length })}</p>
      {onReattach && kept.length > 0 && all && (
        <button type="button" className="sh-btn" onClick={() => onReattach(kept)}>
          {t('reattach')}
        </button>
      )}
      {onReattach && !all && (
        <ul className="att-list">
          {kept.map((f) => (
            <li key={f.id}>
              <button type="button" className="sh-btn" onClick={() => onReattach([f])}>
                {t('reattachOne', { name: f.name })}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
