// Dòng nhắc trước khi gửi (F18 R3, R9): nêu đủ hãng sẽ nhận; có ảnh thì nhắc app không đọc được chữ trong ảnh.
import { useTranslation } from 'react-i18next';
import { tKey } from '../../i18n/keys.ts';

/** Tên hãng kèm công ty. Provider lạ hiện mã của nó, để không bao giờ thiếu một bên nhận. */
const NAMES: Record<string, string> = { claude: tKey('f18:receiver.claude'), codex: tKey('f18:receiver.codex') };

export function AttachmentNotice({ receivers, hasImage }: { receivers: readonly string[]; hasImage: boolean }) {
  const { t } = useTranslation('f18');
  const names = receivers.map((id) => (NAMES[id] ? t(NAMES[id]) : id));
  return (
    <p className="sh-hint att-notice" role="status">
      {hasImage && `${t('imageNotice')} `}
      {receivers.length === 0 ? t('receiversUnknown') : t('receivers', { names: names.join(t('separator')) })}
    </p>
  );
}
