// Màu và cỡ của ô soạn, chỉ dùng biến theme của app (F12 R13): biến CSS đi xuyên shadow root nên đổi sáng / tối không phải dựng lại.
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';

const wave = (color: string) => ({ backgroundImage: 'none', paddingBottom: '0', textDecoration: `underline wavy ${color}`, textUnderlineOffset: '3px' });
const raised = { backgroundColor: 'var(--surface-raised)', color: 'var(--fg)', border: '1px solid var(--border)', borderRadius: 'var(--radius)' };

export const editorTheme: Extension = [
  EditorView.theme({
    '&': { height: '100%', color: 'var(--fg)', backgroundColor: 'var(--bg)', fontSize: 'var(--font-size)' },
    // Viền focus vẽ ở khung ngoài (editor.css): vẽ ở đây thì cột số dòng che mất cạnh trái.
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: 'var(--line-height)' },
    '.cm-content': { caretColor: 'var(--fg)' },
    '.cm-gutters': { backgroundColor: 'var(--surface)', color: 'var(--fg-muted)', borderRight: '1px solid var(--border)' },
    '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'color-mix(in srgb, var(--accent) 8%, transparent)' },
    '.cm-content ::selection': { backgroundColor: 'color-mix(in srgb, var(--accent) 30%, transparent)' },
    '.cm-lintRange-error': wave('var(--danger)'),
    '.cm-lintRange-warning': wave('var(--warning)'),
    '.cm-tooltip': raised,
    '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--font-mono)' },
    '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' },
    '.cm-completionDetail': { fontStyle: 'normal', opacity: '0.8' },
    '.cm-diagnostic-error': { borderLeftColor: 'var(--danger)' },
    '.cm-diagnostic-warning': { borderLeftColor: 'var(--warning)' },
  }),
  syntaxHighlighting(
    HighlightStyle.define([
      { tag: [t.propertyName, t.definition(t.propertyName)], color: 'var(--accent)' },
      { tag: [t.string, t.content], color: 'var(--fg)' },
      { tag: [t.lineComment, t.comment, t.meta], color: 'var(--fg-muted)' },
      { tag: [t.keyword, t.labelName, t.typeName], color: 'var(--warning)' },
    ]),
  ),
];
