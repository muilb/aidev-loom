// Xem một đính kèm trước khi gửi (F18 R2): ảnh phóng to; file chữ hiện đúng chữ sẽ gửi, như dữ liệu, không bao giờ như HTML.
import { ATTACHMENT_LIMITS, type Attachment, type TextEncoding } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { Dialog } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { useLocale } from '../../i18n/useLocale.ts';
import { formatBytes } from '../bytes.ts';
import { DialogFrame } from '../DialogFrame.tsx';
import { Body } from '../HiddenText.tsx';
import { EncodingSelect } from './EncodingSelect.tsx';

/** CSP của app chỉ cho ảnh `data:`. */
const dataUrl = (blob: Blob): Promise<string> =>
  new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.onerror = () => fail(reader.error ?? new Error('read'));
    reader.readAsDataURL(blob);
  });

/** Chữ dài hơn mức này không gửi được, nên chỉ vẽ tới đây để cửa sổ không đứng. */
const SHOWN_CHARS = ATTACHMENT_LIMITS.requestChars;

export interface AttachmentViewerProps {
  attachment: Attachment;
  onClose(): void;
  /** Hộp mở không qua `Dialog.Trigger` nên nơi mở tự nhận lại focus. */
  onReturnFocus(): void;
  /** Vắng = không còn file gốc để đọc lại. */
  onEncoding?: ((encoding: TextEncoding) => void) | undefined;
}

export function AttachmentViewer({ attachment, onClose, onReturnFocus, onEncoding }: AttachmentViewerProps) {
  const { t } = useTranslation('f18');
  const locale = useLocale();
  const engine = useEngine();
  const { data, isError } = useQuery({
    queryKey: ['attachment', attachment.id],
    queryFn: async () => {
      const got = await engine.call('attachment.get', { id: attachment.id });
      return got.kind === 'text' ? { kind: got.kind, text: got.text } : { kind: got.kind, src: await dataUrl(new Blob([got.data], { type: attachment.mediaType })) };
    },
    gcTime: 0,
  });
  const facts = [
    ...(attachment.kind === 'image' ? [`${attachment.width}×${attachment.height}`] : [t('chars', { chars: attachment.chars.toLocaleString(locale) })]),
    formatBytes(attachment.bytes, locale),
    ...(attachment.kind === 'text' && attachment.masked > 0 ? [t('masked', { count: attachment.masked })] : []),
  ];
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogFrame title={attachment.name} description={facts.join(' · ')} cancel={t('close')} wide onReturnFocus={onReturnFocus}>
        {attachment.kind === 'text' && onEncoding && <EncodingSelect value={attachment.encoding} onChange={onEncoding} />}
        {isError && (
          <p className="sh-error-line" role="alert">
            {t('viewFailed')}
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
