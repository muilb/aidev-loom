// Ô nhập chat (F04 R4): `Enter` gửi, `Shift+Enter` xuống dòng — phím lấy từ `contracts/shortcuts.ts` (vùng `composer`).
// `@` gợi ý đường dẫn file trong project (`project.files`, xem useMention).
// Chỉ gửi được khi chat đang rảnh (`waiting(input)`). Bấm gửi là ô trống ngay (R4b); lỗi hiện theo mã (không dùng
// `message`) và nội dung trở lại ô, đứng trước phần người dùng đã gõ thêm.
import { findShortcut, type ApiError, type Id } from '@aidev/contracts';
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import type { DraftComposer } from '../../board/drafts/useDraftMessage.ts';
import { DraftButton } from './DraftButton.tsx';
import { MENTION_LIST_ID, MentionList, mentionOptionId } from './MentionList.tsx';
import { useMention } from './useMention.ts';

export interface ComposerProps {
  /** Gửi tin; ném lỗi engine khi không gửi được. */
  send(text: string | (() => Promise<string>)): Promise<void>;
  /** Chat đang rảnh, nhận tin mới. */
  canSend: boolean;
  /** Project của chat; `null` → không có gợi ý `@` (chat không truy cập file, AC-04-05). */
  projectId?: Id | null;
  /** Chat có project: nút "Soạn thẻ" (R11). */
  draft?: DraftComposer;
  /** Ô chọn provider + model, đứng trong khung ô nhập cạnh nút Gửi (R6, §5). */
  agent?: ReactNode;
}

export function Composer({ send: submit, canSend, projectId = null, draft, agent }: ComposerProps) {
  const { t } = useTranslation('f04');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const mention = useMention(projectId, text, setText, inputRef);
  const idle = canSend && !sending;
  const ready = idle && text.trim() !== '';
  const left = draft && text.trim() !== '' ? draft.left(text) : null;

  const send = async (asDraft = false) => {
    if (!(asDraft ? idle : ready)) return;
    setSending(true);
    setError(null);
    try {
      setText('');
      await submit(asDraft && draft ? () => draft.build(text) : text);
    } catch (err) {
      setText((cur) => (cur.trim() === '' ? text : `${text}\n${cur}`));
      setError(toApiError(err));
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return; // IME tiếng Nhật: Enter xác nhận chữ, không gửi.
    if (mention.onKeyDown(e)) return;
    if (findShortcut(e, ['composer'])?.id === 'composer.send') {
      e.preventDefault();
      void send();
    }
  };

  return (
    <form
      className="ch-composer"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <MentionList mention={mention} label={t('mention.label')} />
      <div className="ch-box">
        <textarea
          ref={inputRef}
          className="ch-input"
          aria-autocomplete="list"
          aria-controls={mention.open ? MENTION_LIST_ID : undefined}
          aria-activedescendant={mention.open ? mentionOptionId(mention.active) : undefined}
          aria-label={t('composer.label')}
          placeholder={t('composer.placeholder')}
          value={text}
          rows={3}
          onChange={(e) => {
            setText(e.target.value);
            mention.track(e.target.value, e.target.selectionStart);
          }}
          onSelect={(e) => mention.track(e.currentTarget.value, e.currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
        />
        <div className="ch-box-foot">
          {agent}
          {draft && <DraftButton left={left} idle={idle} onClick={() => void send(true)} />}
          <button type="submit" className="ch-send" disabled={!ready}>
            {t('composer.send')}
          </button>
        </div>
      </div>
      {error && (
        <p className="ch-error" role="alert">
          {t('composer.failed', { code: error.code })}
        </p>
      )}
    </form>
  );
}
