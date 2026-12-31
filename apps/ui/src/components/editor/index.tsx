// Cửa vào của ô soạn: chỉ tải CodeMirror khi ô hiện lên lần đầu (ADR-028). Màn import từ đây, không import `CodeEditor.tsx`.
import { Suspense, useContext, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AttemptContext, retryLazy } from '../retry-lazy.ts';
import type { CodeEditorProps } from './CodeEditor.tsx';

const loadEditor = retryLazy<CodeEditorProps>(() => import('./CodeEditor.tsx').then((m) => ({ default: m.CodeEditor })));

export function LazyCodeEditor(props: CodeEditorProps) {
  const { t } = useTranslation('common');
  const attempt = useContext(AttemptContext);
  // Chọn một lần cho mỗi lần gắn: đổi giữa chừng thì ô soạn dựng lại và mất chỗ đang gõ.
  const [Loaded] = useState(() => loadEditor(attempt));
  return (
    <Suspense fallback={<p role="status">{t('status.loading')}</p>}>
      <Loaded {...props} />
    </Suspense>
  );
}
export type { CodeEditorProps, IssuePlace } from './CodeEditor.tsx';
export type { CompletionPlace, Completions, EditorCompletion } from './setup.ts';
export type { EditorIssue } from './text.ts';
