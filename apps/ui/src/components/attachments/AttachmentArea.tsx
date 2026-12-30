// Phần đính kèm dưới chữ đang gõ (F18 R1–R3, §5): nút đính kèm ảnh đi cùng chữ vừa dán, các ô, lời báo vượt trần, dòng nhắc hãng nhận.
import { ATTACHMENT_LIMITS, type AgentChoice, type ProviderStatus } from '@aidev/contracts';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocale } from '../../i18n/useLocale.ts';
import { AttachmentChip } from './AttachmentChip.tsx';
import { AttachmentNotice } from './AttachmentNotice.tsx';
import { AttachmentViewer } from './AttachmentViewer.tsx';
import { limitText, tooManyText } from './problem-text.ts';
import { fileOf } from './items.ts';
import { imageEstimate, imagesEstimate, receiverIds } from './recipients.ts';
import type { Attachments } from './useAttachments.ts';
import type { FileInput } from './useFileInput.ts';
import './attachments.css';

export interface AttachmentAreaProps {
  attachments: Attachments;
  input: FileInput;
  receivers: readonly AgentChoice[];
  providers: readonly ProviderStatus[];
  /** Token còn lại của session; có thì nhắc khi ảnh chiếm phần lớn (R10). */
  tokensLeft?: number | undefined;
  /** Bỏ một ô ra xong thì nút vừa bấm mất: đưa focus về ô nhập. */
  onRemoved?(): void;
}

export function AttachmentArea({ attachments, input, receivers, providers, tokensLeft, onRemoved }: AttachmentAreaProps) {
  const { t } = useTranslation('f18');
  const locale = useLocale();
  const [open, setOpen] = useState<number | null>(null);
  const opener = useRef<HTMLElement>(null);
  const { items, limit, tooMany } = attachments;
  const ready = items.flatMap((i) => (i.status === 'ready' ? [i] : []));
  const viewed = ready.find((i) => i.key === open);
  const tokens = imagesEstimate(ready.map((i) => i.attachment), receivers, providers) ?? 0;
  const problem = tooMany ? tooManyText(t) : limit && limitText(t, limit, locale);
  return (
    <>
      {input.dragging && <p className="att-drop">{t('dropHere')}</p>}
      {input.extra.length > 0 && (
        <button type="button" className="sh-btn att-extra" onClick={input.attachExtra}>
          {t('attachExtra')}
        </button>
      )}
      {items.length > 0 && (
        <ul className="att-list" aria-label={t('list')}>
          {items.map((item) => (
            <AttachmentChip
              key={item.key}
              item={item}
              tokens={item.status === 'ready' ? imageEstimate(item.attachment, receivers, providers) : null}
              onOpen={(button) => {
                opener.current = button;
                setOpen(item.key);
              }}
              onRemove={() => {
                attachments.remove(item.key);
                onRemoved?.();
              }}
              onEncoding={(encoding) => attachments.reread(item.key, encoding)}
            />
          ))}
        </ul>
      )}
      {problem && (
        <p className="sh-error-line att-line" role="alert">
          {problem}
        </p>
      )}
      {tokensLeft !== undefined && tokens > tokensLeft * ATTACHMENT_LIMITS.tokenWarnRatio && (
        <p className="sh-warn-line att-line" role="status">
          {t('tokenWarning', { tokens: tokens.toLocaleString(locale), left: tokensLeft.toLocaleString(locale) })}
        </p>
      )}
      {ready.length > 0 && <AttachmentNotice receivers={receiverIds(receivers)} hasImage={ready.some((i) => i.attachment.kind === 'image')} />}
      {viewed && (
        <AttachmentViewer
          attachment={viewed.attachment}
          onClose={() => setOpen(null)}
          onReturnFocus={() => opener.current?.focus()}
          onEncoding={fileOf(viewed) ? (encoding) => attachments.reread(viewed.key, encoding) : undefined}
        />
      )}
    </>
  );
}
