// Gạch chân lỗi trong ô soạn và nhảy tới một lỗi (F05 R4; T-05-36).
import { forEachDiagnostic, setDiagnostics, type Diagnostic } from '@codemirror/lint';
import type { EditorView } from '@codemirror/view';
import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { toDiagnostics } from './setup.ts';
import { issueRange, type EditorIssue } from './text.ts';

/** Trả hàm đưa con trỏ tới lỗi thứ `index` của `issues`. `built` đổi là ô soạn vừa dựng lại, nên gạch chân lại. */
export function useDiagnostics(view: RefObject<EditorView | null>, issues: readonly EditorIssue[], built: string): (index: number) => void {
  const { t, i18n } = useTranslation('f05');
  const shown = useRef<readonly Diagnostic[]>([]);
  useEffect(() => {
    const v = view.current;
    if (v === null) return;
    shown.current = toDiagnostics(v.state.doc, issues, (name) => t('editor.suggest', { name }));
    v.dispatch(setDiagnostics(v.state, shown.current));
  }, [view, issues, built, t, i18n.language]);

  return useCallback(
    (index) => {
      const v = view.current;
      const issue = issues[index];
      if (v === null || issue === undefined) return;
      // Chữ có thể đã đổi từ lúc kiểm: CodeMirror dời chỗ gạch chân theo chữ, nên hỏi nó trước.
      let { from } = issueRange(v.state.doc, issue);
      forEachDiagnostic(v.state, (d, at) => {
        if (d === shown.current[index]) from = at;
      });
      v.dispatch({ selection: { anchor: from }, scrollIntoView: true });
      v.focus();
    },
    [view, issues],
  );
}
