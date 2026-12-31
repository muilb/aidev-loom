// @vitest-environment jsdom
// T-05-27: ô soạn YAML (F05 R4). jsdom không vẽ, nên kiểu dáng, vị trí và CSP kiểm trên app đóng gói.
import { forEachDiagnostic } from '@codemirror/lint';
import { startCompletion, currentCompletions, completionStatus } from '@codemirror/autocomplete';
import { EditorState, type Text } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { CodeEditor } from '../src/components/editor/CodeEditor.tsx';
import { LazyCodeEditor } from '../src/components/editor/index.tsx';
import type { CompletionPlace, Completions } from '../src/components/editor/setup.ts';
import { eolOf, issueRange, withEol, toLf, type EditorIssue } from '../src/components/editor/text.ts';
import { createI18n } from '../src/i18n/i18n.ts';

beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
});
afterEach(cleanup);

const YAML = 'id: thử\nsteps:\n  - id: lint\n    uses: chek\n';
const ISSUE: EditorIssue = { severity: 'error', line: 4, column: 11, end: { line: 4, column: 15 }, message: 'Không có loại bước <b>chek</b>', suggestion: 'check' };

function setup(initial: { text?: string; issues?: EditorIssue[]; completions?: Completions } = {}) {
  const sent: string[] = [];
  let set: (p: { text?: string; issues?: EditorIssue[] }) => void = () => {};
  function Host() {
    const [p, setP] = useState({ text: initial.text ?? YAML, issues: initial.issues ?? [] });
    set = (next) => setP((old) => ({ ...old, ...next }));
    return <CodeEditor label="Nội dung" text={p.text} issues={p.issues} completions={initial.completions ?? (() => [])} onChange={(v) => (sent.push(v), set({ text: v }))} />;
  }
  const { container, unmount } = render(<StrictMode><I18nextProvider i18n={createI18n('vi')}><Host /></I18nextProvider></StrictMode>);
  const root = (container.querySelector('.code-editor') as HTMLElement).shadowRoot as ShadowRoot;
  const view = () => EditorView.findFromDOM(root.querySelector('.cm-editor') as HTMLElement) as EditorView;
  const marks = () => {
    const out: string[][] = [];
    forEachDiagnostic(view().state, (d, from, to) => out.push([d.severity, view().state.sliceDoc(from, to), d.message]));
    return out;
  };
  return { sent, root, view, marks, unmount, set: (p: Parameters<typeof set>[0]) => act(() => set(p)), type: (at: number, insert: string) => act(() => view().dispatch({ changes: { from: at, insert }, selection: { anchor: at + insert.length } })) };
}

describe('CodeEditor', () => {
  it('một ô duy nhất trong shadow root, có tên cho trình đọc màn hình; gỡ màn thì gỡ editor', () => {
    const e = setup();
    expect(e.root.querySelectorAll('.cm-editor')).toHaveLength(1);
    const box = e.root.querySelector('[role=textbox]');
    expect([box?.getAttribute('aria-label'), box?.getAttribute('aria-multiline')]).toEqual(['Nội dung', 'true']);
    expect(document.querySelectorAll('.cm-editor')).toHaveLength(0);
    e.unmount();
    expect(e.root.querySelectorAll('.cm-editor')).toHaveLength(0);
  });

  it('gõ → onChange nhận cả bản, giữ nguyên xuống dòng kiểu Windows; mở ra mà chưa gõ thì không báo gì', () => {
    const e = setup({ text: YAML.replaceAll('\n', '\r\n') });
    expect(e.sent).toEqual([]);
    e.type(0, '# chú thích\n');
    expect(e.sent).toEqual([`# chú thích\n${YAML}`.replaceAll('\n', '\r\n')]);
  });

  it('chữ đổi từ ngoài: hiện bản mới, không báo ngược; gõ xong nhận lại đúng chữ đó thì con trỏ giữ nguyên', () => {
    const e = setup();
    e.type(3, 'x');
    expect(e.view().state.selection.main.head).toBe(4);
    e.set({ text: 'id: khác\n' });
    expect([e.view().state.doc.toString(), e.sent.length]).toEqual(['id: khác\n', 1]);
  });

  it('F05 R4: lỗi gạch đúng chữ, kèm gợi ý, hiện dạng chữ thường; hết lỗi thì hết gạch', () => {
    const e = setup({ issues: [ISSUE] });
    expect(e.marks()).toEqual([['error', 'chek', 'Không có loại bước <b>chek</b>\nCó phải bạn muốn viết: check']]);
    e.set({ issues: [] });
    expect(e.marks()).toEqual([]);
  });

  it('gợi ý hỏi nơi gọi với chỗ đang gõ, xuống dòng luôn là \\n', async () => {
    const asked: CompletionPlace[] = [];
    const e = setup({ text: 'id: a\r\nuses: ch', completions: (at) => (asked.push(at), [{ label: 'check', detail: 'loại bước' }]) });
    act(() => {
      e.view().dispatch({ selection: { anchor: e.view().state.doc.length } });
      startCompletion(e.view());
    });
    await waitFor(() => expect(completionStatus(e.view().state)).toBe('active'));
    expect(currentCompletions(e.view().state).map((c) => [c.label, c.detail])).toEqual([['check', 'loại bước']]);
    expect(asked.at(-1)).toEqual({ text: 'id: a\nuses: ch', from: 12, pos: 14 });
  });

  it('Tab không bị giữ trong ô', () => {
    const e = setup();
    const ev = new KeyboardEvent('keydown', { key: 'Tab', keyCode: 9, bubbles: true, cancelable: true });
    e.view().contentDOM.dispatchEvent(ev);
    expect([ev.defaultPrevented, e.sent]).toEqual([false, []]);
  });
});

it('LazyCodeEditor: báo đang tải, rồi hiện ô soạn', async () => {
  const { container } = render(<I18nextProvider i18n={createI18n('vi')}><LazyCodeEditor label="x" text={YAML} issues={[]} completions={() => []} onChange={() => {}} /></I18nextProvider>);
  expect(screen.getByRole('status').textContent).not.toBe('');
  await waitFor(() => expect(container.querySelector('.code-editor')?.shadowRoot?.querySelector('[role=textbox]')?.textContent).toContain('uses: chek'));
  expect(screen.queryByRole('status')).toBeNull();
});

describe('text', () => {
  it('kiểu xuống dòng lấy theo số đông', () => {
    expect(['a', 'a\nb', 'a\r\nb', 'a\r\nb\r\nc\nd', 'a\r\nb\nc\nd'].map(eolOf)).toEqual(['\n', '\n', '\r\n', '\r\n', '\n']);
    expect(withEol(toLf('a\r\nb\rc'), '\r\n')).toBe('a\r\nb\r\nc');
  });

  it('chỗ gạch chân: thiếu chỗ kết thúc, dòng trống, và chỗ nằm ngoài file', () => {
    const doc = EditorState.create({ doc: '  uses: chek  \n\nz' }).doc;
    const cut = (d: Text, i: Partial<EditorIssue>) => {
      const { from, to } = issueRange(d, { severity: 'error', line: 1, message: 'x', ...i });
      return [from, d.sliceString(from, to)];
    };
    expect(cut(doc, {})).toEqual([2, 'uses: chek']);
    expect(cut(doc, { column: 9 })).toEqual([8, 'chek']);
    expect(cut(doc, { column: 9, end: { line: 1, column: 9 } })).toEqual([8, 'chek']);
    expect(cut(doc, { column: 99 })).toEqual([2, 'uses: chek']);
    expect(cut(doc, { line: 2, column: 1 })).toEqual([15, '']);
    expect(cut(doc, { line: 99, column: 1, end: { line: 100, column: 5 } })).toEqual([16, 'z']);
  });
});

it('T-05-30: chữ thường (file prompt) → không tô màu, không tự đóng ngoặc, dòng dài tự xuống hàng', () => {
  const { container } = render(<I18nextProvider i18n={createI18n('vi')}><CodeEditor language="text" label="x" text={'id: a # b\n'} issues={[]} completions={() => []} onChange={() => {}} /></I18nextProvider>);
  const root = (container.querySelector('.code-editor') as HTMLElement).shadowRoot as ShadowRoot;
  expect(root.querySelector('.cm-line')?.children).toHaveLength(0);
  expect(root.querySelector('.cm-content')?.classList.contains('cm-lineWrapping')).toBe(true);
  cleanup();
  const yaml = setup({ text: 'id: a # b\n' });
  expect(yaml.root.querySelector('.cm-line')?.children.length).toBeGreaterThan(0);
});
