// "Lưu thành file tên khác" (F05 R6; T-05-38): đổi dòng `prompt_file` sang tên người dùng đặt và mang chữ theo. Chưa ghi gì tới khi bấm Lưu.
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { nextPath } from './opened-prompts.ts';
import { pathProblem, type PromptFile } from './prompt-files.ts';
import { useProblemText } from './PromptText.tsx';
import type { OpenPrompts } from './useOpenPrompts.ts';
import { fileKey } from './yaml-text.ts';

export interface RenamePromptProps {
  file: PromptFile;
  files: readonly PromptFile[];
  prompts: OpenPrompts;
  onRenamed(to: string, apply: () => void): void;
}

export function RenamePrompt({ file, files, prompts, onRenamed }: RenamePromptProps) {
  const { t } = useTranslation('f05');
  const problemText = useProblemText();
  const id = useId();
  const [name, setName] = useState(() => nextPath(file.path, files));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (busy) return;
    const to = name.trim().replaceAll('\\', '/');
    const problem = pathProblem(to);
    if (problem) return setError(problemText(problem));
    if (files.some((f) => f.key === fileKey(to))) return setError(t('prompts.taken'));
    setBusy(true);
    const result = await prompts.rename(file, to, (apply) => onRenamed(to, apply));
    setBusy(false);
    if (result !== null) setError(result === 'taken' ? t('prompts.taken') : t('prompts.checkFailed', { code: result.state === 'failed' ? result.code : result.state }));
  };
  return (
    <form
      className="wf-rename"
      onSubmit={(e) => {
        e.preventDefault();
        void run();
      }}
    >
      <label htmlFor={id}>{t('prompts.newName')}</label>
      <input
        className="sh-input" id={id} type="text" value={name} spellCheck={false} aria-invalid={error !== null} aria-describedby={`${id}-about ${id}-error`}
        onChange={(e) => {
          setName(e.target.value);
          setError(null);
        }}
      />
      <button type="submit" className="sh-btn" aria-disabled={busy}>
        {t('prompts.rename')}
      </button>
      <p id={`${id}-about`} className="sh-hint">
        {t('prompts.renameAbout')}
      </p>
      <p id={`${id}-error`} role="alert" className="wf-error">
        {error}
      </p>
    </form>
  );
}
