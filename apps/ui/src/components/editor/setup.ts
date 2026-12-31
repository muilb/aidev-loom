// Các phần của CodeMirror mà ô soạn dùng (F05 R4, ADR-028).
import { GLOBAL_SHORTCUTS } from '@aidev/contracts';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionSource } from '@codemirror/autocomplete';
import { standardKeymap, deleteLine, indentLess, indentMore, moveLineDown, moveLineUp, simplifySelection, toggleComment, history, historyKeymap } from '@codemirror/commands';
import { yaml } from '@codemirror/lang-yaml';
import { bracketMatching, indentOnInput } from '@codemirror/language';
import { forEachDiagnostic, lintGutter, nextDiagnostic, previousDiagnostic, type Diagnostic } from '@codemirror/lint';
import { EditorState, type Extension, type Text } from '@codemirror/state';
import { EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, type Command, type KeyBinding } from '@codemirror/view';
import { issueRange, type EditorIssue } from './text.ts';
import { editorTheme } from './theme.ts';

export interface EditorCompletion {
  label: string;
  detail?: string | undefined;
  /** Chữ chèn vào khi chọn; vắng = `label`. */
  insert?: string | undefined;
}

/** Chỗ đang gõ: cả bản soạn (xuống dòng là `\n`), vị trí con trỏ và chỗ bắt đầu chữ đang gõ. */
export interface CompletionPlace {
  text: string;
  from: number;
  pos: number;
}
export type Completions = (at: CompletionPlace) => readonly EditorCompletion[];

export const completionSource =
  (get: () => Completions): CompletionSource =>
  (ctx) => {
    const from = ctx.matchBefore(/[\w./-]+/)?.from ?? ctx.pos;
    const options = get()({ text: ctx.state.doc.toString(), from, pos: ctx.pos });
    return options.length === 0 ? null : { from, options: options.map(({ label, detail, insert }) => ({ label, ...(detail === undefined ? {} : { detail }), ...(insert === undefined ? {} : { apply: insert }) })) };
  };

/** `suggest` ghép gợi ý vào sau lời báo lỗi. CodeMirror hiện `message` dạng chữ, không đọc HTML. */
export const toDiagnostics = (doc: Text, issues: readonly EditorIssue[], suggest: (name: string) => string): Diagnostic[] =>
  issues.map((i) => ({ ...issueRange(doc, i), severity: i.severity, message: i.suggestion === undefined ? i.message : `${i.message}\n${suggest(i.suggestion)}` }));

/** Nhảy tới lỗi kế hay lỗi trước rồi đọc câu báo lỗi: chọn đoạn chữ thì trình đọc màn hình chỉ đọc đoạn đó. */
const jumpAndSay =
  (jump: Command): Command =>
  (view) => {
    const moved = jump(view);
    const { from, to } = view.state.selection.main;
    const said: string[] = [];
    forEachDiagnostic(view.state, (d, a, b) => {
      if (a <= from && b >= to) said.push(d.message);
    });
    if (said.length > 0) view.dispatch({ effects: EditorView.announce.of(said.join('\n')) });
    return moved || said.length > 0;
  };

/**
 * Bộ phím đầy đủ của CodeMirror kéo theo nhiều lệnh hiếm dùng (nhiều con trỏ, chọn theo cú pháp…), nên chỉ lấy bộ cơ bản và các phím hay dùng
 * khi soạn YAML (trần gói giao diện, ADR-028).
 */
const EDIT_KEYS: readonly KeyBinding[] = [
  { key: 'Mod-[', run: indentLess },
  { key: 'Mod-]', run: indentMore },
  { key: 'Mod-/', run: toggleComment },
  { key: 'Alt-ArrowUp', run: moveLineUp },
  { key: 'Alt-ArrowDown', run: moveLineDown },
  { key: 'Shift-Mod-k', run: deleteLine },
  { key: 'Escape', run: simplifySelection },
];

/** Phím của app thắng phím có sẵn của CodeMirror, ví dụ Alt+← là quay lại màn trước (F16 R13). */
const APP_KEYS = new Set(GLOBAL_SHORTCUTS.map((s) => s.keys.replaceAll('+', '-').toLowerCase()));
const notAppKey = (b: KeyBinding) => !APP_KEYS.has((b.win ?? b.key ?? '').replace('Mod-', 'Ctrl-').toLowerCase());

/**
 * Tab không bị giữ lại: người dùng bàn phím vẫn ra khỏi ô được. Thụt dòng bằng Ctrl+] và Ctrl+[; F8 / Shift+F8 tới lỗi kế và lỗi trước.
 */
export function editorExtensions(o: { label: string; language: 'yaml' | 'text'; readOnly: boolean; phrases: Record<string, string>; completions: () => Completions; onChange(text: string): void }): Extension {
  return [
    lineNumbers(), lintGutter(), highlightActiveLine(), highlightActiveLineGutter(), history(), editorTheme,
    o.language === 'yaml' ? [indentOnInput(), bracketMatching(), closeBrackets(), yaml()] : EditorView.lineWrapping,
    autocompletion({ override: [completionSource(o.completions)], icons: false }),
    EditorView.contentAttributes.of({ 'aria-label': o.label, ...(o.readOnly ? { 'aria-readonly': 'true' } : {}) }),
    EditorState.readOnly.of(o.readOnly),
    EditorState.phrases.of(o.phrases),
    keymap.of([
      { key: 'F8', run: jumpAndSay(nextDiagnostic), shift: jumpAndSay(previousDiagnostic) },
      ...[...closeBracketsKeymap, ...completionKeymap, ...standardKeymap, ...EDIT_KEYS, ...historyKeymap].filter(notAppKey),
    ]),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) o.onChange(u.state.doc.toString());
    }),
  ];
}
