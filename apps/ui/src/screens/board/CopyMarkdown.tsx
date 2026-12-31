// Nút chép Markdown để dán cho nhóm: kế hoạch sprint (F17 R37) và thẻ nháp (F17 R44).
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

export function CopyMarkdown({ text, disabled }: { text: string; disabled: boolean }) {
  const { t } = useTranslation('f17');
  /** Chữ đã chép; nội dung đổi thì câu "đã chép" không còn đúng. */
  const [copied, setCopied] = useState<{ text: string; ok: boolean } | null>(null);
  const copy = async () => {
    try {
      const clipboard = globalThis.navigator?.clipboard;
      if (!clipboard) throw new Error('no clipboard');
      await clipboard.writeText(text);
      setCopied({ text, ok: true });
    } catch {
      setCopied({ text, ok: false });
    }
  };
  return (
    <>
      <span role="status" className="sh-hint">{copied?.text === text && t(copied.ok ? 'plan.copied' : 'plan.copyFailed')}</span>
      <button type="button" className="sh-btn" disabled={disabled} onClick={() => void copy()}>
        {t('plan.copy')}
      </button>
    </>
  );
}
