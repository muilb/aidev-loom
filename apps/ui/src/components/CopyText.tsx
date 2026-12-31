// Nút "Sao chép" một đoạn chữ đang hiện: chi tiết ở tab Sự kiện (F03 R7), YAML ở tab Checks của project.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

export function CopyText({ text, label }: { text: string; label?: string }) {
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
    <>
      <button type="button" className="sh-btn" onClick={() => void copy()}>
        {label ?? t('events.copy')}
      </button>
      <span role="status">{result !== null && t(`events.${result}`)}</span>
    </>
  );
}
