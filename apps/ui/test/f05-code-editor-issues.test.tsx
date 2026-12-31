// @vitest-environment jsdom
// T-05-36: lỗi của ô soạn tới được bằng bàn phím và trình đọc màn hình (F05 R4, NFR-09).
import { GLOBAL_SHORTCUTS } from '@aidev/contracts';
import { EditorView } from '@codemirror/view';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CodeEditor } from '../src/components/editor/CodeEditor.tsx';
import { ANNOUNCE_AFTER_MS } from '../src/components/editor/IssuePanel.tsx';
import type { EditorIssue } from '../src/components/editor/text.ts';
import { createI18n } from '../src/i18n/i18n.ts';

beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  // CodeMirror coi jsdom là Safari và gọi lệnh này khi ô trong shadow root đang có focus.
  document.execCommand = () => false;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const YAML = 'id: thử\nsteps:\n  - id: lint\n    uses: chek\n';
const CHEK: EditorIssue = { severity: 'error', line: 4, column: 11, end: { line: 4, column: 15 }, message: 'Không có loại bước này.', suggestion: 'check' };
const LINT: EditorIssue = { severity: 'warning', line: 3, column: 5, message: 'Chọn project để kiểm.' };

function setup(first: EditorIssue[], lng: 'vi' | 'ja' = 'vi') {
  let set: (p: { text?: string; issues?: EditorIssue[] }) => void = () => {};
  function Host() {
    const [p, setP] = useState({ text: YAML, issues: first });
    set = (next) => setP((old) => ({ ...old, ...next }));
    return (
      <>
        <CodeEditor label="Nội dung" text={p.text} issues={p.issues} completions={() => []} onChange={(text) => set({ text })} />
        <button type="button">Lưu</button>
      </>
    );
  }
  const { container } = render(<I18nextProvider i18n={createI18n(lng)}><Host /></I18nextProvider>);
  const root = (container.querySelector('.code-editor') as HTMLElement).shadowRoot as ShadowRoot;
  const view = EditorView.findFromDOM(root.querySelector('.cm-editor') as HTMLElement) as EditorView;
  const live = container.querySelector('[aria-live=polite]') as HTMLElement;
  return { root, view, live, set: (p: Parameters<typeof set>[0]) => act(() => set(p)), type: (at: number, insert: string) => act(() => view.dispatch({ changes: { from: at, insert } })) };
}
const press = (view: EditorView, init: KeyboardEventInit & { keyCode?: number }) => {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => void view.contentDOM.dispatchEvent(e));
  return e;
};
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const lineOf = (view: EditorView) => view.state.doc.lineAt(view.state.selection.main.head).number;

describe('Số lỗi cho trình đọc màn hình', () => {
  it('đọc số lỗi sau khi ngừng gõ; số không đổi thì không đọc lại; hết lỗi thì nói một lần', async () => {
    vi.useFakeTimers();
    const e = setup([]);
    const said: string[] = [];
    const seen = new MutationObserver(() => said.push(e.live.textContent ?? ''));
    seen.observe(e.live, { childList: true, characterData: true, subtree: true });
    wait(5000);
    expect(e.live.textContent).toBe('');
    e.set({ issues: [CHEK, LINT] });
    for (let i = 0; i < 5; i++) {
      wait(ANNOUNCE_AFTER_MS - 100);
      e.type(0, '#');
    }
    expect(e.live.textContent).toBe('');
    wait(ANNOUNCE_AFTER_MS);
    expect(e.live.textContent).toBe('1 lỗi, 1 cảnh báo');
    await act(async () => {});
    e.set({ issues: [{ ...CHEK, message: 'Câu khác' }, LINT] });
    wait(ANNOUNCE_AFTER_MS);
    // Đổi rồi về lại số cũ trong lúc gõ: không có gì mới để đọc.
    e.set({ issues: [LINT] });
    wait(100);
    e.set({ issues: [CHEK, LINT] });
    wait(ANNOUNCE_AFTER_MS);
    await act(async () => {});
    e.set({ issues: [] });
    wait(ANNOUNCE_AFTER_MS);
    await act(async () => {});
    seen.disconnect();
    expect(said).toEqual(['1 lỗi, 1 cảnh báo', 'Không còn lỗi hay cảnh báo.']);
  });

  it('F8 tới lỗi kế và đọc câu báo lỗi, Shift+F8 về lỗi trước', () => {
    const e = setup([CHEK, LINT]);
    const announced = () => e.root.querySelector('.cm-announced')?.textContent ?? '';
    press(e.view, { key: 'F8', keyCode: 119 });
    expect([lineOf(e.view), announced()]).toEqual([3, 'Chọn project để kiểm.']);
    press(e.view, { key: 'F8', keyCode: 119 });
    expect(lineOf(e.view)).toBe(4);
    expect(announced()).toContain('Có phải bạn muốn viết: check');
    press(e.view, { key: 'F8', keyCode: 119, shiftKey: true });
    expect(lineOf(e.view)).toBe(3);
  });
});

describe('Danh sách lỗi dưới ô soạn', () => {
  it('Tab ra khỏi ô soạn tới nút mở danh sách; Enter mở; chọn lỗi thì con trỏ tới đúng dòng, focus về ô soạn', async () => {
    const user = userEvent.setup();
    const e = setup([CHEK, LINT]);
    const toggle = screen.getByRole('button', { name: '1 lỗi, 1 cảnh báo' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(press(e.view, { key: 'Tab', keyCode: 9 }).defaultPrevented).toBe(false);
    toggle.focus();
    await user.keyboard('{Enter}');
    const list = screen.getByRole('list', { name: 'Lỗi và cảnh báo' });
    expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual(['Lỗi ở dòng 4: Không có loại bước này.Có phải bạn muốn viết: check', 'Cảnh báo ở dòng 3: Chọn project để kiểm.']);
    await user.tab();
    await user.keyboard('{Enter}');
    expect([lineOf(e.view), e.view.state.selection.main.head]).toEqual([4, YAML.indexOf('chek')]);
    expect(document.activeElement?.shadowRoot).toBe(e.root);
  });

  it('chữ đã đổi từ lúc kiểm: vẫn tới đúng chỗ bị gạch chân', async () => {
    const user = userEvent.setup();
    const e = setup([CHEK]);
    e.type(0, '# một\n# hai\n');
    await user.click(screen.getByRole('button', { name: '1 lỗi' }));
    await user.click(screen.getByRole('button', { name: /Lỗi ở dòng 4/ }));
    expect(e.view.state.sliceDoc(e.view.state.selection.main.head).startsWith('chek')).toBe(true);
  });

  it('lỗi đang focus vừa hết → focus về nút mở danh sách; hết sạch lỗi → về ô soạn', async () => {
    const user = userEvent.setup();
    const e = setup([CHEK, LINT]);
    await user.click(screen.getByRole('button', { name: '1 lỗi, 1 cảnh báo' }));
    screen.getByRole('button', { name: /dòng 3/ }).focus();
    e.set({ issues: [CHEK] });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '1 lỗi' }));
    e.set({ issues: [] });
    expect(document.activeElement?.shadowRoot).toBe(e.root);
    // Focus ở chỗ khác thì không bị kéo về.
    e.set({ issues: [CHEK] });
    screen.getByRole('button', { name: /dòng 4/ }).focus();
    screen.getByRole('button', { name: 'Lưu' }).focus();
    e.set({ issues: [] });
    expect(document.activeElement?.textContent).toBe('Lưu');
  });

  it('NFR-10: tiếng Nhật', () => {
    setup([CHEK, LINT], 'ja');
    expect(screen.getByRole('button', { name: 'エラー 1 件、警告 1 件' })).toBeTruthy();
  });
});

it('F16 R13: phím tắt của app không bị ô soạn giữ lại', () => {
  const codes: Record<string, number> = { ArrowLeft: 37, ArrowRight: 39, F6: 117, ',': 188 };
  const e = setup([CHEK]);
  act(() => e.view.dispatch({ selection: { anchor: 12 } }));
  const held = GLOBAL_SHORTCUTS.filter(({ keys }) => {
    const parts = keys.split('+');
    const key = parts.pop() ?? '';
    const has = (m: string) => parts.includes(m);
    return press(e.view, { key: key.length === 1 && !has('Shift') ? key.toLowerCase() : key, keyCode: codes[key] ?? key.charCodeAt(0), ctrlKey: has('Ctrl'), altKey: has('Alt'), shiftKey: has('Shift') }).defaultPrevented;
  });
  expect(held).toEqual([]);
});

it('F05 R4: phím soạn thảo hay dùng: thụt dòng, ghi chú, chuyển dòng, xoá dòng, hoàn tác', () => {
  const { view } = setup([]);
  view.dispatch({ selection: { anchor: 0 } });
  const after = (init: KeyboardEventInit & { keyCode: number }) => (press(view, init), view.state.doc.line(1).text);
  expect(after({ key: ']', keyCode: 221, ctrlKey: true })).toBe('  id: thử');
  expect(after({ key: '[', keyCode: 219, ctrlKey: true })).toBe('id: thử');
  expect(after({ key: '/', keyCode: 191, ctrlKey: true })).toBe('# id: thử');
  expect(after({ key: '/', keyCode: 191, ctrlKey: true })).toBe('id: thử');
  expect(after({ key: 'ArrowDown', keyCode: 40, altKey: true })).toBe('steps:');
  expect(after({ key: 'ArrowUp', keyCode: 38, altKey: true })).toBe('id: thử');
  expect(after({ key: 'K', keyCode: 75, ctrlKey: true, shiftKey: true })).toBe('steps:');
  expect(view.state.doc.toString()).not.toContain('id: thử');
  // Các lần sửa sát nhau có thể gộp thành một lần hoàn tác: chỉ cần dòng đã xoá quay lại.
  press(view, { key: 'z', keyCode: 90, ctrlKey: true });
  expect(view.state.doc.toString()).toContain('id: thử');
});
