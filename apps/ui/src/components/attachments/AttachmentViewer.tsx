// Xem một đính kèm, trước hay sau khi gửi (F18 R2, R22): ảnh phóng to; file chữ hiện đúng chữ sẽ gửi, như dữ liệu, không bao giờ như HTML.
import { ATTACHMENT_CLEANED, ATTACHMENT_LIMITS, type Attachment, type AttachmentRef, type TextEncoding } from '@aidev/contracts';
import { Dialog } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { useLocale } from '../../i18n/useLocale.ts';
import { formatBytes } from '../bytes.ts';
import { DialogFrame } from '../DialogFrame.tsx';
import { Body } from '../HiddenText.tsx';
import { EncodingSelect } from './EncodingSelect.tsx';
import { useAttachmentContent } from './useAttachmentContent.ts';

/** Chữ dài hơn mức này không gửi được, nên chỉ vẽ tới đây để cửa sổ không đứng. */
const SHOWN_CHARS = ATTACHMENT_LIMITS.requestChars;

export interface AttachmentViewerProps {
  /** Bản nháp ở ô nhập, hoặc đính kèm đã gửi. */
  attachment: Attachment | AttachmentRef;
  onClose(): void;
  /** Hộp mở không qua `Dialog.Trigger` nên nơi mở tự nhận lại focus. */
  onReturnFocus(): void;
  /** Vắng = không còn file gốc để đọc lại. */
  onEncoding?: ((encoding: TextEncoding) => void) | undefined;
}

export function AttachmentViewer({ attachment, onClose, onReturnFocus, onEncoding }: AttachmentViewerProps) {
  const { t } = useTranslation('f18');
  const locale = useLocale();
  const { data, error } = useAttachmentContent(attachment.id);
  const full = 'mediaType' in attachment ? attachment : data?.attachment;
  const facts = [
    ...(full?.kind === 'image' ? [`${full.width}×${full.height}`] : full ? [t('chars', { chars: full.chars.toLocaleString(locale) })] : []),
    formatBytes(attachment.bytes, locale),
    ...(full?.kind === 'text' && full.masked > 0 ? [t('masked', { count: full.masked })] : []),
  ];
  const sent = 'state' in attachment;
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogFrame title={attachment.name} description={facts.join(' · ')} cancel={t('close')} wide onReturnFocus={onReturnFocus}>
        {full?.kind === 'text' && onEncoding && <EncodingSelect value={full.encoding} onChange={onEncoding} />}
        {error && (
          <p className="sh-error-line" role="alert">
            {t(toApiError(error).reason === ATTACHMENT_CLEANED ? 'viewCleaned' : sent ? 'viewFailedSent' : 'viewFailed')}
          </p>
        )}
        {data?.kind === 'image' && <img className="att-image" src={data.src} alt={attachment.name} />}
        {data?.kind === 'text' && (
          <>
            {data.text.length > SHOWN_CHARS && <p className="sh-warn-line">{t('viewCut', { chars: SHOWN_CHARS.toLocaleString(locale) })}</p>}
            <Body text={data.text.slice(0, SHOWN_CHARS)} />
          </>
        )}
      </DialogFrame>
    </Dialog.Root>
  );
}
