// Nút "Sao chép" của phần chi tiết đang mở ở tab Sự kiện (F03 R7): chép đúng chữ đang hiện.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

export function CopyJson({ text }: { text: string }) {
  const { t } = useTranslation('f03');
  const [result, setResult] = useState<'copied' | 'copyFailed' | null>(null);
  const copy = async () => {
    try {
      const clipboard = globalThis.navigator?.clipboard;
      if (!clipboard) throw new Error('no clipboard');
      await clipboard.writeText(text);
      setResult('copied');
    } catch {
      setResult('copyFailed');
    }
  };
  return (
    <p className="ev-copy">
      <button type="button" className="sh-btn" onClick={() => void copy()}>
        {t('events.copy')}
      </button>
      <span role="status">{result !== null && t(`events.${result}`)}</span>
    </p>
  );
}
