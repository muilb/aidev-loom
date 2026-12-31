// @vitest-environment jsdom
// T-05-31: file workflow đổi ngoài màn soạn (F05 R10; AC-05-13).
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { compareDrafts, diffLines, MAX_SHOWN } from '../src/screens/workflows/editor/disk/line-diff.ts';
import type { WorkflowText } from '../src/screens/workflows/editor/yaml-text.ts';
import { button, editor, openEditor, replace, saveError, stubEditorDom, tab, text, TWO, type OpenOpts } from './f05-editor-fixture.tsx';

beforeAll(stubEditorDom);
afterEach(cleanup);

const outside = (title: string, prompt = 'Prompt của bước soat\n'): WorkflowText => ({
  yaml: TWO.yaml.replace('Bản của tôi', title),
  prompts: TWO.prompts.map((p) => (p.path === 'prompts/soat.md' ? { ...p, text: prompt } : p)),
});
type Opened = Awaited<ReturnType<typeof openEditor>>;
const emit = (t: Opened) => act(() => t.engine.emit('workflows', [{ type: 'workflows_changed', ids: ['cua-toi'] }]));
function change(t: Opened, next: WorkflowText) {
  t.fake.mine.put('cua-toi', next);
  emit(t);
}
const box = () => screen.findByRole('region', { name: 'File đã đổi ngoài màn soạn' });
const noBox = () => expect(screen.queryByRole('region', { name: 'File đã đổi ngoài màn soạn' })).toBeNull();
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 30)));

/** Mở rồi sửa dở tiêu đề. */
async function dirty(o?: OpenOpts) {
  const t = await openEditor(o);
  await editor();
  await replace('Bản của tôi', 'Đang gõ dở');
  return t;
}

describe('Chưa sửa gì', () => {
  it('AC-05-13: file đổi → nạp bản mới cả prompt, báo nhẹ, không hỏi; bắt đầu gõ thì câu báo mất', async () => {
    const t = await openEditor();
    await editor();
    expect(screen.queryByText(/Đã nạp bản mới/)).toBeNull();
    change(t, outside('Sửa ngoài', 'Prompt sửa ngoài\n'));
    const line = await screen.findByText('File vừa đổi ngoài màn soạn. Đã nạp bản mới.');
    expect(line.closest('[role=status]')).toBeTruthy();
    expect(await text()).toContain('title: Sửa ngoài');
    noBox();
    await t.user.click(tab('soat.md'));
    expect(await text()).toBe('Prompt sửa ngoài\n');
    await replace('sửa', 'x');
    expect(screen.queryByText(/Đã nạp bản mới/)).toBeNull();
  });

  it('AC-05-13: engine không báo tin → cửa sổ được chọn lại thì đọc lại; engine chạy lại cũng đọc lại', async () => {
    const t = await openEditor();
    await editor();
    t.fake.mine.put('cua-toi', outside('Lần một'));
    act(() => void window.dispatchEvent(new Event('focus')));
    await screen.findByRole('article', { name: 'Lần một' });
    expect(await text()).toContain('Lần một');
    t.fake.mine.put('cua-toi', outside('Lần hai'));
    act(() => t.engine.setConnection({ state: 'down', generation: 1, restarting: true }));
    act(() => t.engine.setConnection({ state: 'ready', generation: 2 }));
    await screen.findByRole('article', { name: 'Lần hai' });
    await waitFor(async () => expect(await text()).toContain('Lần hai'));
  });

  it('AC-05-13: mở lại màn thì đọc lại danh sách và bản đang mở; lần mở đầu chỉ đọc danh sách một lần', async () => {
    const t = await openEditor();
    await editor();
    expect(t.calls('workflow.list').filter((i) => i?.includeShadowed)).toHaveLength(1);
    await t.user.keyboard('{Control>}3{/Control}');
    await screen.findByRole('heading', { level: 1, name: 'Projects' }, { timeout: 5000 });
    t.fake.mine.put('cua-toi', outside('Đổi lúc ở màn khác'));
    await t.user.keyboard('{Control>}2{/Control}');
    await screen.findByRole('article', { name: 'Đổi lúc ở màn khác' });
    await waitFor(async () => expect(await text()).toContain('Đổi lúc ở màn khác'));
  });
});

describe('Đang sửa dở', () => {
  it('AC-05-13: hiện khung hỏi, không cướp focus đang gõ, không ghi đè bên nào', async () => {
    const t = await dirty();
    const view = await editor();
    act(() => view.focus());
    const typing = document.activeElement;
    change(t, outside('Sửa ngoài'));
    const b = await box();
    expect(within(b).getByRole('alert').textContent).toContain('vừa đổi ngoài màn soạn, trong lúc bạn đang sửa dở');
    expect(within(b).getAllByRole('button').map((x) => x.textContent)).toEqual(['Tải bản trên đĩa', 'Giữ bản đang sửa', 'So sánh']);
    expect(document.activeElement).toBe(typing);
    expect(await text()).toContain('Đang gõ dở');
    expect(t.fake.mine.text('cua-toi')?.yaml).toContain('Sửa ngoài');
  });

  it('AC-05-13: Tải bản trên đĩa → bỏ bản đang sửa, focus về hàng lưu', async () => {
    const t = await dirty();
    change(t, outside('Sửa ngoài', 'Prompt sửa ngoài\n'));
    await t.user.click(within(await box()).getByRole('button', { name: 'Tải bản trên đĩa' }));
    expect(await text()).toContain('Sửa ngoài');
    noBox();
    expect(screen.getByText('Đã tải bản trên đĩa.')).toBeTruthy();
    expect(screen.queryByText('chưa lưu')).toBeNull();
    expect(document.querySelector('.wf-editor-pane')?.contains(document.activeElement)).toBe(true);
  });

  it('AC-05-13: Giữ bản đang sửa → Lưu ghi đè đúng bản vừa thấy; cùng bản đó không hỏi lại', async () => {
    const t = await dirty();
    change(t, outside('Sửa ngoài'));
    await t.user.click(within(await box()).getByRole('button', { name: 'Giữ bản đang sửa' }));
    const { hash } = t.fake.mine.source('cua-toi');
    noBox();
    expect(screen.getByText('Đang giữ bản của bạn. Bấm Lưu để ghi đè bản trên đĩa.')).toBeTruthy();
    emit(t);
    act(() => void window.dispatchEvent(new Event('focus')));
    await settle();
    noBox();
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
    expect(t.calls('workflow.save').map((c) => c.expectedHash)).toEqual([hash]);
    expect(t.fake.mine.text('cua-toi')?.yaml).toContain('Đang gõ dở');
    expect(screen.queryByText(/Đang giữ bản của bạn/)).toBeNull();
  });

  it('AC-05-13: hai thay đổi liên tiếp → hỏi theo bản mới nhất; giữ rồi mà file lại đổi thì hỏi lại', async () => {
    const t = await dirty();
    change(t, outside('Lần một'));
    await box();
    change(t, outside('Lần hai'));
    await screen.findByRole('article', { name: 'Lần hai' });
    await t.user.click(within(await box()).getByRole('button', { name: 'Giữ bản đang sửa' }));
    change(t, outside('Lần ba'));
    await t.user.click(within(await box()).getByRole('button', { name: 'Tải bản trên đĩa' }));
    expect(await text()).toContain('Lần ba');
  });

  it('AC-05-13: file trở lại như lúc mở → hết hỏi', async () => {
    const t = await dirty();
    change(t, outside('Sửa ngoài'));
    await box();
    change(t, TWO);
    await waitFor(noBox);
    expect(await text()).toContain('Đang gõ dở');
  });

  it('F05 R8: Lưu gặp file vừa đổi mà chưa có tin → câu lỗi chỉ lên khung hỏi; Giữ thì hết lỗi và lưu được', async () => {
    const t = await dirty();
    t.fake.mine.put('cua-toi', outside('Sửa ngoài'));
    await t.user.click(button('Lưu'));
    await waitFor(() => expect(saveError()).toContain('hãy chọn cách xử lý ở thông báo phía trên'));
    await t.user.click(within(await box()).getByRole('button', { name: 'Giữ bản đang sửa' }));
    expect(saveError()).toBe('');
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
  });

  it('F05 R10: Giữ mà file prompt đang thiếu vừa có trên đĩa → dùng luôn file đó', async () => {
    const t = await openEditor({ workflows: { mine: [{ yaml: TWO.yaml, prompts: TWO.prompts.slice(0, 1) }] } });
    await editor();
    expect(tab(/sua\.md/).textContent).toContain('chưa có');
    await replace('Bản của tôi', 'Đang gõ dở');
    change(t, TWO);
    await t.user.click(within(await box()).getByRole('button', { name: 'Giữ bản đang sửa' }));
    expect(tab(/sua\.md/).textContent).toBe('sua.md');
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
  });

  it('F05 R10: file bị xoá → nói rõ, Lưu tạo lại; bị sửa hỏng → nói cách xử lý khác', async () => {
    const t = await dirty();
    t.fake.mine.drop('cua-toi');
    emit(t);
    expect((await screen.findByText(/File của workflow này không còn/)).getAttribute('role')).toBe('alert');
    noBox();
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
    expect(t.fake.mine.text('cua-toi')?.yaml).toContain('Đang gõ dở');
    cleanup();

    const e = await dirty();
    const list = e.fake.handlers['workflow.list'];
    e.engine.handle('workflow.list', (i) => {
      const out = list(i);
      return { items: out.items.filter((w) => w.id !== 'cua-toi'), skipped: [{ source: 'user', file: 'workflows/cua-toi.yaml', reason: 'invalid', message: 'x' }] };
    });
    emit(e);
    expect(await screen.findByText(/đang có lỗi nên app không mở được/)).toBeTruthy();
    expect(await text()).toContain('Đang gõ dở');
  });
});

describe('App tự lưu', () => {
  it('AC-05-13: tin của chính lần lưu, và gõ thêm trong lúc lưu → không hiện khung hỏi hay câu báo', async () => {
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const seen: boolean[] = [];
    const watch = new MutationObserver(() => seen.push(document.querySelector('.wf-disk') !== null));
    const t = await dirty({
      over: (real) => ({
        'workflow.save': async (i) => {
          const out = real.handlers['workflow.save'](i);
          await gate;
          return out;
        },
      }),
    });
    watch.observe(document.body, { childList: true, subtree: true });
    await t.user.click(button('Lưu'));
    await replace('Đang gõ dở', 'Gõ thêm');
    // File đã ghi xong, tin của engine tới trước câu trả lời của lệnh lưu.
    emit(t);
    await settle();
    await act(async () => release());
    await waitFor(() => expect(button('Lưu').disabled).toBe(false));
    emit(t);
    await settle();
    expect(await text()).toContain('Gõ thêm');
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
    await settle();
    watch.disconnect();
    expect(seen).not.toContain(true);
    expect(screen.queryByText(/Đã nạp bản mới/)).toBeNull();
    expect(t.fake.mine.text('cua-toi')?.yaml).toContain('Gõ thêm');
  });
});

describe('So sánh', () => {
  it('AC-05-13: từng dòng khác nhau của workflow và prompt; đóng thì focus về nút So sánh; chọn được ngay trong hộp', async () => {
    const t = await dirty();
    change(t, outside('Sửa ngoài', 'Prompt sửa <b>ngoài</b>\u202e\n'));
    await t.user.click(within(await box()).getByRole('button', { name: 'So sánh' }));
    const dialog = await screen.findByRole('dialog', { name: 'So sánh hai bản' });
    const lines = (kind: string) => [...dialog.querySelectorAll(`.cg-line.cg-${kind}`)].map((x) => x.textContent?.trimEnd());
    expect(lines('del')).toEqual(['-title: Sửa ngoài', '-Prompt sửa <b>ngoài</b>⟨U+202E⟩']);
    expect(lines('add')).toEqual(['+title: Đang gõ dở', '+Prompt của bước soat']);
    expect(within(dialog).getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual(['Workflow', 'prompts/soat.md']);
    await t.user.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(button('So sánh')));

    await t.user.keyboard('{Enter}');
    const again = await screen.findByRole('dialog');
    change(t, outside('Lần hai'));
    expect((await within(again).findByRole('alert')).textContent).toContain('vừa đổi thêm lần nữa');
    expect(again.textContent).toContain('-title: Lần hai');
    await t.user.click(within(again).getByRole('button', { name: 'Giữ bản đang sửa' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    noBox();
    await waitFor(() => expect(document.querySelector('.wf-editor-pane')?.contains(document.activeElement)).toBe(true));
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
  });

  it('NFR-10: JA', async () => {
    const t = await dirty({ lng: 'ja' });
    change(t, outside('x'));
    const b = await screen.findByRole('region', { name: '編集画面の外でファイルが変更されました' });
    await t.user.click(within(b).getByRole('button', { name: '比較' }));
    expect((await screen.findByRole('dialog', { name: '2 つの版を比較' })).textContent).toContain('ディスク上の版を読み込む');
  });
});

describe('line-diff', () => {
  it('chỉ giữ dòng quanh chỗ khác, số dòng đúng cả hai bên', () => {
    const a = Array.from({ length: 20 }, (_, i) => `d${i + 1}`);
    const b = [...a.slice(0, 1), 'mới', ...a.slice(1, 17), ...a.slice(18)];
    expect(diffLines(a.join('\n'), b.join('\n'))).toEqual(['@@ -1 +1 @@', ' d1', '+mới', ' d2', ' d3', ' d4', '@@ -15 +16 @@', ' d15', ' d16', ' d17', '-d18', ' d19', ' d20']);
    expect(diffLines('', 'a\nb\n')).toEqual(['@@ -1 +1 @@', '+a', '+b']);
  });
  it('chỉ khác xuống dòng; file chỉ có một bên; prompt không còn dùng; file rất dài', () => {
    const disk = { ...TWO, hash: 'h' };
    expect(compareDrafts(disk, { ...disk, yaml: TWO.yaml.replaceAll('\n', '\r\n') })).toEqual([{ path: null, only: null, lines: [], truncated: false }]);
    const noSua = { ...disk, yaml: TWO.yaml.replace('prompts/sua.md', 'prompts/moi.md'), prompts: [...TWO.prompts, { path: 'prompts/moi.md', text: 'x' }] };
    expect(compareDrafts(disk, noSua).map((f) => [f.path, f.only])).toEqual([[null, null], ['prompts/moi.md', 'mine'], ['prompts/sua.md', 'disk']]);
    const long = (c: string) => Array.from({ length: 5000 }, (_, i) => c + i).join('\n');
    const [f] = compareDrafts({ ...disk, yaml: long('a') }, { ...disk, yaml: long('b') });
    expect([f?.lines.length, f?.truncated]).toEqual([MAX_SHOWN, true]);
  });
});
