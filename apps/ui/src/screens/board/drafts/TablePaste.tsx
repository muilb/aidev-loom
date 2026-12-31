// Bước một: dán bảng hoặc mở file (F17 R47). File chỉ được đọc vào bộ nhớ.
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogField } from '../../../components/DialogField.tsx';
import { MAX_FILE_BYTES, type FileProblem, type TableSource } from './table-model.ts';

export interface TablePasteProps {
  text: string;
  onText(text: string): void;
  /** File vừa mở không đọc được. */
  problem: FileProblem | null;
  onSource(source: TableSource): void;
  onClose(): void;
}

export function TablePaste({ text, onText, problem, onSource, onClose }: TablePasteProps) {
  const { t } = useTranslation('f17');
  const input = useRef<HTMLInputElement>(null);
  const [failed, setFailed] = useState<'too_big' | 'unreadable' | null>(null);
  const open = async (file: File) => {
    setFailed(null);
    if (file.size > MAX_FILE_BYTES) return setFailed('too_big');
    try {
      onSource({ kind: 'file', name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
    } catch {
      // File bị xoá hoặc đang bị khoá sau khi chọn.
      setFailed('unreadable');
    }
  };
  const error = failed ?? problem;
  return (
    <>
      <p className="sh-hint">{t('table.intro')}</p>
      <DialogField label={t('table.paste')} hint={t('table.pasteHint')}>
        {(c) => <textarea {...c} rows={12} spellCheck={false} value={text} onChange={(e) => onText(e.target.value)} />}
      </DialogField>
      <div className="dr-actions">
        <button type="button" className="sh-btn sh-btn-primary" disabled={text.trim() === ''} onClick={() => onSource({ kind: 'paste', text })}>
          {t('table.next')}
        </button>
        <button type="button" className="sh-btn" onClick={() => input.current?.click()}>
          {t('table.openFile')}
        </button>
        <button type="button" className="sh-btn" onClick={onClose}>
          {t('accept.back')}
        </button>
        <input
          ref={input}
          type="file"
          hidden
          aria-label={t('table.openFile')}
          accept=".csv,.tsv,.txt,.md,.markdown"
          onChange={(e) => {
            const file = e.target.files?.[0];
            // Chọn lại đúng file đó sau khi sửa vẫn phải báo thay đổi.
            e.target.value = '';
            if (file) void open(file);
          }}
        />
      </div>
      {error && (
        <p className="sh-error-line" role="alert">
          {t(`table.file.${error}`)}
        </p>
      )}
    </>
  );
}
