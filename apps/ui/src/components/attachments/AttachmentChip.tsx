// Một ô đính kèm (F18 R2): tên, cỡ, token của ảnh, nút bỏ ra; bấm vào tên thì xem. Không nhận được thì lỗi hiện ngay ở ô đó.
import type { Attachment, TextEncoding } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { useLocale } from '../../i18n/useLocale.ts';
import { ButtonIcon } from '../../shell/icons.tsx';
import { formatBytes } from '../bytes.ts';
import { IconButton } from '../IconButton.tsx';
import { EncodingSelect } from './EncodingSelect.tsx';
import { fileOf, type AttachmentItem } from './items.ts';
import { problemText } from './problem-text.ts';

export interface AttachmentChipProps {
  item: AttachmentItem;
  /** Ước lượng token; `null` = chưa có cách tính đã đo nên không hiện số (R10). */
  tokens: number | null;
  onOpen(button: HTMLElement): void;
  onRemove(): void;
  onEncoding(encoding: TextEncoding): void;
}

function Facts({ attachment: a, tokens }: { attachment: Attachment; tokens: number | null }) {
  const { t } = useTranslation('f18');
  const locale = useLocale();
  return (
    <span className="att-facts">
      {a.kind === 'image' ? `${a.width}×${a.height}` : formatBytes(a.bytes, locale)}
      {tokens !== null && ` · ${t('tokens', { tokens: tokens.toLocaleString(locale) })}`}
      {a.kind === 'text' && a.masked > 0 && ` · ${t('masked', { count: a.masked })}`}
    </span>
  );
}

function Problem({ item, onEncoding }: { item: AttachmentItem & { status: 'failed' }; onEncoding(encoding: TextEncoding): void }) {
  const { t } = useTranslation('f18');
  const locale = useLocale();
  const { reason, encoding } = item;
  // Chọn nhầm bảng mã thì engine có thể báo "không phải loại nhận được": với người dùng vẫn là đọc không ra chữ, chọn lại được.
  const misread = reason === 'unreadable_text' || (encoding !== undefined && reason === 'unsupported_type');
  return (
    <p className="att-problem" role="alert">
      {problemText(t, misread ? 'unreadable_text' : reason, locale)}
      {(misread || encoding !== undefined) && fileOf(item) && <EncodingSelect value={encoding ?? null} onChange={onEncoding} />}
    </p>
  );
}

export function AttachmentChip({ item, tokens, onOpen, onRemove, onEncoding }: AttachmentChipProps) {
  const { t } = useTranslation('f18');
  return (
    <li className="att-chip" data-status={item.status} aria-busy={item.status === 'working'}>
      {item.status === 'ready' ? (
        <button type="button" className="att-open" title={t('open', { name: item.name })} onClick={(e) => onOpen(e.currentTarget)}>
          <ButtonIcon name={item.attachment.kind === 'image' ? 'image' : 'text'} />
          <bdi className="att-name">{item.name}</bdi>
          <Facts attachment={item.attachment} tokens={tokens} />
        </button>
      ) : (
        <span className="att-open">
          <bdi className="att-name">{item.name}</bdi>
          {item.status === 'working' && <span className="att-facts">{t('reading')}</span>}
          {item.status === 'gone' && <span className="att-facts">{t('gone')}</span>}
        </span>
      )}
      <IconButton icon="close" label={t('remove', { name: item.name })} onClick={onRemove} />
      {item.status === 'failed' && <Problem item={item} onEncoding={onEncoding} />}
    </li>
  );
}
