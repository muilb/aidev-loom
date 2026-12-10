// Ô nhập chat (F04 R4): `Enter` gửi, `Shift+Enter` xuống dòng — phím lấy từ `contracts/shortcuts.ts` (vùng `composer`).
// Gửi = `input.submit`; chỉ gửi được khi chat đang rảnh (`waiting(input)`), lỗi hiện theo mã (không dùng `message`).
import { findShortcut, type ApiError, type Id } from '@aidev/contracts';
import { useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';

export interface ComposerProps {
  sessionId: Id;
  /** Chat đang rảnh, nhận tin mới. */
  canSend: boolean;
}

export function Composer({ sessionId, canSend }: ComposerProps) {
  const { t } = useTranslation('f04');
  const engine = useEngine();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const ready = canSend && !sending && text.trim() !== '';

  const send = async () => {
    if (!ready) return;
    setSending(true);
    setError(null);
    try {
      await engine.call('input.submit', { sessionId, text });
      setText('');
    } catch (err) {
      setError(toApiError(err));
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return; // IME tiếng Nhật: Enter xác nhận chữ, không gửi.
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
      <textarea
        className="ch-input"
        aria-label={t('composer.label')}
        placeholder={t('composer.placeholder')}
        value={text}
        rows={3}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <button type="submit" className="ch-send" disabled={!ready}>
        {t('composer.send')}
      </button>
      {error && (
        <p className="ch-error" role="alert">
          {t('composer.failed', { code: error.code })}
        </p>
      )}
    </form>
  );
}
