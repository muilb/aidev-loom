// Các ô đính kèm trong khung ô nhập chat, và lý do khi model đang chọn không nhận ảnh (F18 §5, R11).
import { useTranslation } from 'react-i18next';
import { AttachmentArea } from '../../../components/attachments/index.ts';
import type { ChatAttachments } from './useChatAttachments.ts';

export function ComposerFiles({ files, onRemoved }: { files: ChatAttachments; onRemoved(): void }) {
  const { t } = useTranslation('f18');
  return (
    <>
      <AttachmentArea attachments={files.attachments} input={files.input} receivers={files.receivers} providers={files.providers} tokensLeft={files.tokensLeft} onRemoved={onRemoved} />
      {files.refusedBy !== null && (
        <p className="sh-error-line att-line" role="alert">
          {t('imageUnsupported', { model: files.refusedBy })}
        </p>
      )}
    </>
  );
}
