// Dòng nhắc trước khi gửi (F18 R3, R9): nêu đủ hãng sẽ nhận; có ảnh thì nhắc app không đọc được chữ trong ảnh.
import { useTranslation } from 'react-i18next';
import { useReceiverName } from './receiver-name.ts';

export function AttachmentNotice({ receivers, hasImage }: { receivers: readonly string[]; hasImage: boolean }) {
  const { t } = useTranslation('f18');
  const names = receivers.map(useReceiverName());
  return (
    <p className="sh-hint att-notice" role="status">
      {hasImage && `${t('imageNotice')} `}
      {receivers.length === 0 ? t('receiversUnknown') : t('receivers', { names: names.join(t('separator')) })}
    </p>
  );
}
