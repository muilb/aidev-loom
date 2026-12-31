// Ô soạn YAML (F05 R4, ADR-028). Nơi gọi chỉ biết bốn thứ `text`, `issues`, `completions`, `onChange`, nên đổi thư viện không đụng màn.
// CodeMirror tự chèn thẻ `<style>`, thứ CSP của app chặn (01 §6.4). Trong shadow root nó dùng `adoptedStyleSheets` nên không vướng.
// Đổi sang file khác thì đặt `key` khác: lịch sử hoàn tác không được lẫn giữa hai file.
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { IssuePanel } from './IssuePanel.tsx';
import { editorExtensions, type Completions } from './setup.ts';
import { eolOf, toLf, withEol, type EditorIssue } from './text.ts';
import { useDiagnostics } from './useDiagnostics.ts';
import './editor.css';

export interface CodeEditorProps {
  /** Tên của ô cho trình đọc màn hình. */
  label: string;
  text: string;
  issues: readonly EditorIssue[];
  completions: Completions;
  /** `text`: chữ thường (file prompt), không tô màu, không tự đóng ngoặc, dòng dài tự xuống hàng. Vắng = YAML. */
  language?: 'yaml' | 'text';
  /** Đọc, chọn và chép được, không gõ được. */
  readOnly?: boolean;
  /** Chữ mới, giữ kiểu xuống dòng của `text`. Không gọi khi `text` đổi từ ngoài. */
  onChange(text: string): void;
  /** Đặt danh sách lỗi ở chỗ khác, khi ô này có thể đang bị giấu. Vắng = ngay dưới ô. */
  issuePlace?: IssuePlace | undefined;
}

export interface IssuePlace {
  /** null = chỗ đó chưa dựng xong. */
  host: HTMLElement | null;
  /** Người dùng chọn một lỗi; `jump` đưa con trỏ tới lỗi đó, chỉ gọi khi ô này đang hiện. */
  onPick(issue: EditorIssue, jump: () => void): void;
  /** Focus đang ở danh sách mà không còn lỗi nào. */
  onEmpty(): void;
}

export function CodeEditor(props: CodeEditorProps) {
  const { label, text, issues, language = 'yaml', readOnly = false, issuePlace } = props;
  const { t, i18n } = useTranslation('f05');
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const latest = useRef(props);
  /** Đang đưa chữ từ ngoài vào: không báo ngược lại `onChange`. */
  const fromOutside = useRef(false);

  useLayoutEffect(() => {
    latest.current = props;
  });

  useLayoutEffect(() => {
    const box = host.current as HTMLDivElement;
    const root = box.shadowRoot ?? box.attachShadow({ mode: 'open' });
    const v = new EditorView({
      root,
      parent: root,
      state: EditorState.create({
        doc: toLf(latest.current.text),
        extensions: editorExtensions({
          label,
          language,
          readOnly,
          phrases: { Completions: t('editor.completions'), Diagnostics: t('editor.issues') },
          completions: () => latest.current.completions,
          onChange: (next) => {
            if (!fromOutside.current) latest.current.onChange(withEol(next, eolOf(latest.current.text)));
          },
        }),
      }),
    });
    view.current = v;
    return () => {
      view.current = null;
      v.destroy();
    };
    // Đổi ngôn ngữ hay tên ô thì dựng lại; chữ lấy từ `text` mới nhất.
  }, [label, language, readOnly, t, i18n.language]);

  useLayoutEffect(() => {
    const v = view.current;
    const next = toLf(text);
    if (v === null || v.state.doc.toString() === next) return;
    fromOutside.current = true;
    try {
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: next } });
    } finally {
      fromOutside.current = false;
    }
  }, [text]);

  const goTo = useDiagnostics(view, issues, `${language} ${label} ${readOnly}`);
  const pick = (index: number) => {
    const issue = issues[index];
    if (issuePlace && issue) issuePlace.onPick(issue, () => goTo(index));
    else goTo(index);
  };
  const panel = <IssuePanel issues={issues} text={text} onPick={pick} onEmpty={issuePlace ? issuePlace.onEmpty : () => view.current?.focus()} />;
  return (
    <div className="code-editor-frame">
      <div ref={host} className="code-editor" />
      {issuePlace ? issuePlace.host && createPortal(panel, issuePlace.host) : panel}
    </div>
  );
}
