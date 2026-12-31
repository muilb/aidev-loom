// Hàng đính kèm của một tin đã gửi (F18 R22): ảnh nhỏ, tên file; bấm thì xem. File đã dọn thì ô xám, chỉ còn tên và cỡ.
import type { AttachmentRef } from '@aidev/contracts';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocale } from '../../i18n/useLocale.ts';
import { ButtonIcon } from '../../shell/icons.tsx';
import { formatBytes } from '../bytes.ts';
import { AttachmentViewer } from './AttachmentViewer.tsx';
import { useAttachmentContent } from './useAttachmentContent.ts';
import './attachments.css';

/** Khung giữ chỗ sẵn, để hội thoại không nhảy khi ảnh tải xong. */
function Thumb({ image }: { image: AttachmentRef }) {
  const { data } = useAttachmentContent(image.id);
  return <span className="att-thumb">{data?.kind === 'image' ? <img src={data.src} alt="" /> : <ButtonIcon name="image" />}</span>;
}

function Sent({ file, onOpen }: { file: AttachmentRef; onOpen(button: HTMLElement): void }) {
  const { t } = useTranslation('f18');
  const locale = useLocale();
  const cleaned = file.state === 'cleaned';
  const name = <bdi className="att-name">{file.name}</bdi>;
  return (
    <li className="att-chip" data-status={cleaned ? 'gone' : 'ready'}>
      {cleaned ? (
        <span className="att-open">
          {name}
          <span className="att-facts">{`${formatBytes(file.bytes, locale)} · ${t('gone')}`}</span>
        </span>
      ) : (
        <button type="button" className="att-open" title={t('open', { name: file.name })} onClick={(e) => onOpen(e.currentTarget)}>
          {file.kind === 'image' ? <Thumb image={file} /> : <ButtonIcon name="text" />}
          {name}
          <span className="att-facts">{formatBytes(file.bytes, locale)}</span>
        </button>
      )}
    </li>
  );
}

export function SentAttachments({ files }: { files: readonly AttachmentRef[] }) {
  const { t } = useTranslation('f18');
  const [open, setOpen] = useState<AttachmentRef | null>(null);
  const opener = useRef<HTMLElement>(null);
  return (
    <>
      <ul className="att-list att-sent" aria-label={t('list')}>
        {files.map((f) => (
          <Sent
            key={f.id}
            file={f}
            onOpen={(button) => {
              opener.current = button;
              setOpen(f);
            }}
          />
        ))}
      </ul>
      {open && <AttachmentViewer attachment={open} onClose={() => setOpen(null)} onReturnFocus={() => opener.current?.focus()} />}
    </>
  );
}
