// Khung bao ô yêu cầu: dán, thả, chọn file; các ô đính kèm; file của chat để chọn khi "Chạy workflow từ chat" (F18 R1–R3, R20).
import type { AttachmentRef } from '@aidev/contracts';
import { useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AttachButton, AttachmentArea, copiedFrom, type Attachments } from '../../components/attachments/index.ts';
import { formatBytes } from '../../components/bytes.ts';
import { useLocale } from '../../i18n/useLocale.ts';
import type { RequestAttachments } from './request-attachments.ts';

/** Mặc định chưa chọn file nào: chat có thể có nhiều file không liên quan tới việc sắp chạy. */
function ChatFiles({ files, attachments }: { files: readonly AttachmentRef[]; attachments: Attachments }) {
  const { t } = useTranslation('f18');
  const locale = useLocale();
  return (
    <fieldset className="ns-chat-files">
      <legend>{t('chatFiles')}</legend>
      {files.map((f) => {
        const item = attachments.items.find((i) => copiedFrom(i) === f.id);
        const cleaned = f.state === 'cleaned';
        return (
          <label key={f.id} className={cleaned ? 'ns-hint' : undefined}>
            <input type="checkbox" checked={item !== undefined} disabled={cleaned} onChange={() => (item ? attachments.remove(item.key) : attachments.copy(f))} />
            <bdi>{f.name}</bdi> <span className="ns-hint">{cleaned ? `${formatBytes(f.bytes, locale)} · ${t('gone')}` : formatBytes(f.bytes, locale)}</span>
          </label>
        );
      })}
    </fieldset>
  );
}

export interface RequestAttachmentAreaProps {
  request: RequestAttachments;
  chatFiles: readonly AttachmentRef[];
  /** Token của session; ảnh chiếm phần lớn thì nhắc (R10). */
  tokensLeft: number | undefined;
  children: ReactNode;
}

export function RequestAttachmentArea({ request, chatFiles, tokensLeft, children }: RequestAttachmentAreaProps) {
  const box = useRef<HTMLDivElement>(null);
  const { attachments, input, receivers, providers } = request;
  return (
    <div ref={box} className="ns-attach" data-dragging={input.dragging} {...input.bind}>
      {children}
      <AttachmentArea attachments={attachments} input={input} receivers={receivers} providers={providers} tokensLeft={tokensLeft} onRemoved={() => box.current?.querySelector('textarea')?.focus()} />
      {chatFiles.length > 0 && <ChatFiles files={chatFiles} attachments={attachments} />}
      <AttachButton onFiles={attachments.add} />
    </div>
  );
}
