// @vitest-environment jsdom
// T-05-53: Lưu một bản chưa được xác nhận thì phải xem hết chữ sẽ lưu trước (F05 R2b, R14; INV-21), trong khung F16 thật với engine giả.
import type { ApiInput, AppSettings } from '@aidev/contracts';
import { EditorView } from '@codemirror/view';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { installDomStubs, preloadEditor, renderShellApp } from '../../../../test/shell/helpers.tsx';
import { createFakeNewSession, FAKE_CHAT_WORKFLOW } from '../../../dialogs/new-session/fake.ts';
import { createFakeEngine, type FakeHandlers } from '../../../dev/fake-engine.ts';
import { createFakeProjects, defaultFakeProjects, FAKE_PROJECT_IDS } from '../../projects/fake.ts';
import { createFakeSettings, defaultFakeSettings } from '../../settings/fake.ts';
import { yamlOf, type FakeMine } from '../fake-mine.ts';
import { createFakeWorkflows, type FakeWorkflowsOptions } from '../fake.ts';
import { isConfirmed } from './queries.ts';

const textOf = (id: string, trusted = true): FakeMine => {
  const { yaml, prompts } = yamlOf({ ...FAKE_CHAT_WORKFLOW, id, title: `Bản ${id}` }, [{ id: 'soat' }]);
  return { yaml: yaml.replace('prompts/soat.md', `prompts/${id}.md`), prompts: prompts.map((p) => ({ ...p, path: `prompts/${id}.md`, text: `Prompt của ${id}\u202e\n` })), trusted };
};

beforeAll(preloadEditor, 20_000);
beforeAll(() => {
  installDomStubs();
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
});
afterEach(cleanup);

async function open({ chosen, over = {}, workflows }: { chosen: AppSettings['ui']['workflows']['workflow']; over?: FakeHandlers; workflows: FakeWorkflowsOptions }) {
  const base = defaultFakeSettings();
  const settings = createFakeSettings({ ...base, ui: { ...base.ui, lastScreen: 'workflows', selectedProjectId: FAKE_PROJECT_IDS.webShop, workflows: { projectId: null, workflow: chosen } } });
  const fake = createFakeWorkflows(workflows);
  const engine = createFakeEngine({ handlers: { ...createFakeProjects(defaultFakeProjects()).handlers, ...createFakeNewSession().handlers, ...settings.handlers, ...fake.handlers, ...over } });
  await renderShellApp('vi', { engine });
  const calls = (name: 'workflow.save') => engine.calls.filter((c) => c.name === name).map((c) => c.input as ApiInput<'workflow.save'>);
  return { engine, fake, calls, user: userEvent.setup() };
}

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });

async function editor(): Promise<EditorView> {
  return waitFor(() => {
    const el = document.querySelector('[role=tabpanel]:not([hidden]) .code-editor')?.shadowRoot?.querySelector<HTMLElement>('.cm-editor');
    const view = el ? EditorView.findFromDOM(el) : null;
    if (!view) throw new Error('chưa có ô soạn');
    return view;
  }, { timeout: 5000 });
}
async function edit(from: string, to: string) {
  const view = await editor();
  const at = view.state.doc.toString().indexOf(from);
  view.dispatch({ changes: { from: at, to: at + from.length, insert: to }, userEvent: 'input' });
}

describe('Lưu bản chưa được xác nhận (INV-21)', () => {
  it('F05 R2b: hiện đúng chữ sẽ lưu, ký tự ẩn thấy được; huỷ thì không ghi gì, bản nháp còn; đồng ý thì lưu đúng bản đó', async () => {
    const t = await open({ workflows: { mine: [textOf('goc', false)] }, chosen: { source: 'user', id: 'goc' } });
    await edit('Bản goc', 'Bản mới');
    await t.user.click(button('Lưu'));
    const dialog = await screen.findByRole('alertdialog', { name: 'Xác nhận và lưu workflow này?' });
    expect(within(dialog).getByRole('region', { name: 'prompts/goc.md' }).textContent).toContain('Prompt của goc⟨U+202E⟩');
    expect(within(dialog).getByRole('region', { name: 'Nội dung YAML' }).textContent).toContain('title: Bản mới');
    // R12: khung được phép tính từ đúng chữ sẽ lưu.
    expect((await within(dialog).findByRole('region', { name: 'Workflow này được phép' })).textContent).toContain('Không tạo PR');
    await t.user.click(within(dialog).getByRole('button', { name: 'Chưa lưu' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(t.calls('workflow.save')).toEqual([]);
    expect((await editor()).state.doc.toString()).toContain('Bản mới');
    await t.user.click(button('Lưu'));
    await t.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Đã đọc, lưu' }));
    await waitFor(() => expect(t.fake.mine.trustInfo('goc').state).toBe('trusted'));
    expect(t.calls('workflow.save').map((c) => c.yaml.includes('title: Bản mới'))).toEqual([true]);
  });

  it('INV-21: Nhân bản một bản chưa xác nhận rồi Lưu cũng phải xem và xác nhận; bản đã xác nhận thì không hỏi', async () => {
    for (const trusted of [false, true]) {
      const t = await open({ workflows: { mine: [textOf('goc', trusted)] }, chosen: { source: 'user', id: 'goc' } });
      await screen.findByRole('article', { name: 'Bản goc' }, { timeout: 3000 });
      await t.user.click(button('Nhân bản'));
      await screen.findByRole('article', { name: /bản của tôi/ }, { timeout: 3000 });
      await editor();
      await t.user.click(button('Lưu'));
      if (trusted) await waitFor(() => expect(t.calls('workflow.save')).toHaveLength(1));
      else {
        expect((await screen.findByRole('alertdialog')).textContent).toContain('Prompt của goc');
        expect(t.calls('workflow.save')).toEqual([]);
      }
      cleanup();
    }
  });

  it('INV-21: nhân bản tiếp từ bản sao chưa lưu của một bản chưa xác nhận → vẫn phải xác nhận', async () => {
    const t = await open({ workflows: { mine: [textOf('goc', false)] }, chosen: { source: 'user', id: 'goc' } });
    await screen.findByRole('article', { name: 'Bản goc' }, { timeout: 3000 });
    await t.user.click(button('Nhân bản'));
    await screen.findByRole('article', { name: 'Bản goc (bản của tôi)' }, { timeout: 3000 });
    await editor();
    await t.user.click(button('Nhân bản'));
    await screen.findByRole('article', { name: 'Bản goc (bản của tôi) (bản của tôi)' }, { timeout: 3000 });
    await editor();
    await t.user.click(button('Lưu'));
    expect(await screen.findByRole('alertdialog', { name: /Xác nhận và lưu/ })).toBeTruthy();
  });

  it('INV-21: đang sửa bản chưa xác nhận, trên đĩa đã là bản khác được xác nhận → Giữ rồi Lưu vẫn phải xem', async () => {
    const t = await open({ workflows: { mine: [textOf('goc', false)] }, chosen: { source: 'user', id: 'goc' } });
    await edit('Bản goc', 'Đang sửa');
    t.fake.mine.put('goc', { ...textOf('goc'), prompts: [{ path: 'prompts/goc.md', text: 'khác\n' }] });
    t.fake.mine.trust('goc');
    act(() => t.engine.emit('workflows', [{ type: 'workflows_changed', ids: [] }]));
    await t.user.click(await screen.findByRole('button', { name: 'Giữ bản đang sửa' }));
    await t.user.click(button('Lưu'));
    expect((await screen.findByRole('alertdialog', { name: /Xác nhận và lưu/ })).textContent).toContain('Prompt của goc');
    expect(t.calls('workflow.save')).toEqual([]);
  });

  it('INV-21: file đổi giữa lúc đọc trạng thái và lúc đọc nội dung → không tính là đã xác nhận bản đang mở', async () => {
    const { handlers } = createFakeWorkflows({ mine: [textOf('goc')] });
    const engine = createFakeEngine({ handlers });
    const { hash } = await engine.call('workflow.source', { id: 'goc', source: 'user' });
    expect([await isConfirmed(engine, 'goc', hash), await isConfirmed(engine, 'goc', 'f'.repeat(64))]).toEqual([true, false]);
  });

  it.each(['đổi', 'mất'] as const)('INV-21: bản chưa xác nhận, file %s trong lúc đang sửa → Lưu vẫn phải xem và xác nhận', async (how) => {
    const t = await open({ workflows: { mine: [textOf('goc', false)] }, chosen: { source: 'user', id: 'goc' } });
    await edit('Bản goc', 'Đang sửa');
    if (how === 'đổi') t.fake.mine.put('goc', { ...textOf('goc'), prompts: [{ path: 'prompts/goc.md', text: 'khác\n' }] });
    else t.fake.mine.drop('goc');
    act(() => t.engine.emit('workflows', [{ type: 'workflows_changed', ids: [] }]));
    if (how === 'đổi') await t.user.click(await screen.findByRole('button', { name: 'Giữ bản đang sửa' }));
    else await screen.findByText(/File của workflow này không còn/);
    await t.user.click(button('Lưu'));
    expect(await screen.findByRole('alertdialog', { name: /Xác nhận và lưu/ })).toBeTruthy();
    expect(t.calls('workflow.save')).toEqual([]);
  });

  it('INV-21: không đọc được trạng thái tin cậy → coi như chưa xác nhận', async () => {
    const t = await open({ workflows: { mine: [textOf('goc')] }, chosen: { source: 'user', id: 'goc' }, over: { 'workflow.trustInfo': () => { throw new Error('hỏng'); } } });
    await edit('Bản goc', 'x');
    await t.user.click(button('Lưu'));
    expect(await screen.findByRole('alertdialog', { name: /Xác nhận và lưu/ })).toBeTruthy();
    expect(t.calls('workflow.save')).toEqual([]);
  });

  describe('file đổi trên đĩa quanh lúc xác nhận (F05 R8, R10)', () => {
    const FILE = 'prompts/co-san.md';
    const box = () => screen.findByRole('region', { name: 'File prompt đã đổi trên đĩa' });
    const confirm = async (t: Awaited<ReturnType<typeof open>>) => t.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Đã đọc, lưu' }));
    /** Bản chưa xác nhận trỏ sang một file prompt đang có trên đĩa, đã mở và đã sửa. */
    async function withOpened() {
      const t = await open({ workflows: { mine: [textOf('goc', false)], files: { [FILE]: 'Có sẵn\n' } }, chosen: { source: 'user', id: 'goc' } });
      await edit('prompts/goc.md', FILE);
      await t.user.click(await screen.findByRole('tab', { name: /co-san/ }));
      await waitFor(async () => expect((await editor()).state.doc.toString()).toBe('Có sẵn\n'));
      await edit('Có sẵn', 'Của tôi');
      return t;
    }

    it.each([['đổi', 'Người khác sửa\n'], ['mất', undefined]] as const)('T-05-38: file prompt đã mở bị %s trên đĩa → báo trước, chưa hỏi xác nhận; chọn xong mới hỏi rồi mới ghi', async (_, now) => {
      const t = await withOpened();
      t.fake.mine.files.put(FILE, now);
      await t.user.click(button('Lưu'));
      const change = await box();
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect([t.calls('workflow.save'), t.fake.mine.files.text(FILE)]).toEqual([[], now]);
      await t.user.click(within(change).getByRole('button', { name: 'Giữ chữ của tôi' }));
      await waitFor(() => expect(screen.queryByRole('region', { name: 'File prompt đã đổi trên đĩa' })).toBeNull());
      await t.user.click(button('Lưu'));
      expect((await screen.findByRole('alertdialog')).textContent).toContain('Của tôi');
      await confirm(t);
      await waitFor(() => expect(t.fake.mine.files.text(FILE)).toBe('Của tôi\n'));
    });

    it('T-05-38: file prompt đổi trong lúc hộp xác nhận đang mở → xác nhận xong không ghi đè, báo file đã đổi', async () => {
      const t = await withOpened();
      await t.user.click(button('Lưu'));
      await screen.findByRole('alertdialog');
      t.fake.mine.files.put(FILE, 'Người khác sửa\n');
      await confirm(t);
      await box();
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(t.fake.mine.files.text(FILE)).toBe('Người khác sửa\n');
      expect(t.fake.mine.text('goc')?.yaml).not.toContain(FILE);
      // Giữ chữ của mình thì phải xem và xác nhận lại.
      await t.user.click(within(await box()).getByRole('button', { name: 'Giữ chữ của tôi' }));
      await waitFor(() => expect(screen.queryByRole('region', { name: 'File prompt đã đổi trên đĩa' })).toBeNull());
      await t.user.click(button('Lưu'));
      expect(await screen.findByRole('alertdialog')).toBeTruthy();
    });

    it.each(['đổi', 'mất'] as const)('AC-05-13: file workflow vừa %s mà màn chưa kịp biết → bấm Lưu báo trước, chưa hỏi xác nhận', async (how) => {
      const t = await open({ workflows: { mine: [textOf('goc', false)] }, chosen: { source: 'user', id: 'goc' } });
      await edit('Bản goc', 'Đang sửa');
      if (how === 'đổi') t.fake.mine.put('goc', { ...textOf('goc', false), prompts: [{ path: 'prompts/goc.md', text: 'người khác sửa\n' }] });
      else t.fake.mine.drop('goc');
      await t.user.click(button('Lưu'));
      if (how === 'đổi') await screen.findByRole('button', { name: 'Giữ bản đang sửa' });
      else await screen.findByText(/File của workflow này không còn/);
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(t.calls('workflow.save')).toEqual([]);
    });

    it('T-05-38: đĩa đã có đúng chữ sẽ lưu → không báo đổi, hỏi xác nhận rồi lưu được', async () => {
      const t = await withOpened();
      t.fake.mine.files.put(FILE, 'Của tôi\n');
      await t.user.click(button('Lưu'));
      await confirm(t);
      await waitFor(() => expect(t.fake.mine.text('goc')?.yaml).toContain(FILE));
    });

    it('AC-05-13: file workflow đổi trong lúc hộp xác nhận đang mở → xác nhận xong không ghi đè, hỏi giữ bản nào', async () => {
      const t = await open({ workflows: { mine: [textOf('goc', false)] }, chosen: { source: 'user', id: 'goc' } });
      await edit('Bản goc', 'Đang sửa');
      await t.user.click(button('Lưu'));
      await screen.findByRole('alertdialog');
      const theirs = { ...textOf('goc', false), prompts: [{ path: 'prompts/goc.md', text: 'người khác sửa\n' }] };
      t.fake.mine.put('goc', theirs);
      await confirm(t);
      expect(await screen.findByRole('button', { name: 'Giữ bản đang sửa' })).toBeTruthy();
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(t.fake.mine.text('goc')?.prompts).toEqual(theirs.prompts);
    });
  });
});
