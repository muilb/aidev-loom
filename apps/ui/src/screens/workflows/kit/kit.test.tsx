// @vitest-environment jsdom
// T-05-53: Nhập kit ở màn Workflows (F05 R14; AC-05-25, 26, 27, 28) và xác nhận khi Lưu một bản chưa được xác nhận (INV-21), trong khung F16
// thật với engine giả.
import type { ApiInput, WorkflowKitItem } from '@aidev/contracts';
import { EditorView } from '@codemirror/view';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { installDomStubs, preloadEditor, renderShellApp } from '../../../../test/shell/helpers.tsx';
import { createFakeNewSession, FAKE_CHAT_WORKFLOW } from '../../../dialogs/new-session/fake.ts';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { createFakeProjects, defaultFakeProjects, FAKE_PROJECT_IDS } from '../../projects/fake.ts';
import { createFakeSettings, defaultFakeSettings } from '../../settings/fake.ts';
import type { FakeKit } from '../fake-kit.ts';
import { yamlOf, type FakeMine } from '../fake-mine.ts';
import { createFakeWorkflows } from '../fake.ts';
import { kitRows, toggled } from './kit-rows.ts';

const { webShop: WEB } = FAKE_PROJECT_IDS;
const DIR = 'D:/kit';
const textOf = (id: string, trusted = true): FakeMine => {
  const { yaml, prompts } = yamlOf({ ...FAKE_CHAT_WORKFLOW, id, title: `Bản ${id}` }, [{ id: 'soat' }]);
  return { yaml: yaml.replace('prompts/soat.md', `prompts/${id}.md`), prompts: prompts.map((p) => ({ ...p, path: `prompts/${id}.md`, text: `Prompt của ${id}\u202e\n` })), trusted };
};
const item = (path: string, over: Partial<WorkflowKitItem> = {}): WorkflowKitItem => ({ path, id: path.replace(/\.yaml$/, ''), issues: [], needs: [], more: 0, clashes: [], ...over });
const issue = (code: string, line: number, path: (string | number)[], severity: 'error' | 'warning' = 'error') => ({ severity, code, path, line, column: 3, message: `engine: ${code}` });

const GOOD = item('tot.yaml');
const KIT: FakeKit = {
  items: [
    GOOD,
    item('vai-tro.yaml', { needs: [issue('role_undeclared', 7, ['steps', 0, 'with', 'role'])] }),
    item('goto-sai.yaml', { issues: [issue('goto_not_before', 9, ['steps', 1, 'on_fail', 'goto'])] }),
    item('implement.yaml', { clashes: ['built_in'] }),
  ],
  texts: { 'tot.yaml': textOf('tot'), 'implement.yaml': textOf('implement') },
};

beforeAll(preloadEditor, 20_000);
beforeAll(() => {
  installDomStubs();
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** `copying`: engine chép xong khi promise này xong. */
async function open({ kit = KIT, lng = 'vi', copying }: { kit?: FakeKit; lng?: 'vi' | 'ja'; copying?: Promise<void> } = {}) {
  const base = defaultFakeSettings();
  const settings = createFakeSettings({ ...base, ui: { ...base.ui, lastScreen: 'workflows', selectedProjectId: WEB, workflows: { projectId: null, workflow: null } } });
  const fake = createFakeWorkflows({ kits: { [DIR]: kit } });
  const copy = fake.handlers['workflow.kitImport'];
  const engine = createFakeEngine({
    handlers: {
      ...createFakeProjects(defaultFakeProjects()).handlers, ...createFakeNewSession().handlers, ...settings.handlers, ...fake.handlers,
      'workflow.kitImport': async (input) => (await copying, copy(input)),
    },
  });
  await renderShellApp(lng, { engine });
  const calls = <N extends 'workflow.kitCheck' | 'workflow.kitImport' | 'workflow.save' | 'workflow.trust'>(name: N) => engine.calls.filter((c) => c.name === name).map((c) => c.input as ApiInput<N>);
  return { fake, calls, user: userEvent.setup() };
}

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const box = (file: string) => screen.getByRole<HTMLInputElement>('checkbox', { name: `Nhập ${file}` });
const idOf = (file: string) => screen.getByRole<HTMLInputElement>('textbox', { name: `Id của ${file}` });

/** Gõ đường dẫn, như khi máy không có hộp chọn thư mục. */
async function check(t: Awaited<ReturnType<typeof open>>, dir = DIR) {
  await t.user.click(await screen.findByRole('button', { name: 'Nhập kit' }, { timeout: 3000 }));
  await t.user.type(await screen.findByRole('textbox', { name: 'Thư mục kit' }), dir);
  await t.user.click(button('Kiểm'));
}

async function editor(): Promise<EditorView> {
  return waitFor(() => {
    const el = document.querySelector('.code-editor')?.shadowRoot?.querySelector<HTMLElement>('.cm-editor');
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

describe('Bảng kiểm (F05 R14)', () => {
  it('AC-05-25: nêu đúng dòng lỗi goto và vai trò thiếu; chỉ chép dòng được chọn; chưa bấm Nhập thì chưa chép', async () => {
    const t = await open();
    await check(t);
    const table = await screen.findByRole('table');
    expect(t.calls('workflow.kitCheck')).toEqual([{ dir: DIR, projectId: WEB }]);
    const row = (file: string) => within(table).getByRole('row', { name: new RegExp(file) }).textContent;
    expect(row('goto-sai')).toContain('Lỗi ở dòng 9: goto phải trỏ tới một bước đứng trước bước này.');
    expect(row('vai-tro')).toContain('Lỗi ở dòng 7: Vai trò này chưa khai báo');
    expect(box('goto-sai.yaml').disabled).toBe(true);
    // Thứ project chưa có thì không chặn chép, và bảng nói rõ điều đó.
    expect(row('vai-tro')).toContain('Vẫn nhập được');
    expect([box('tot.yaml').checked, box('vai-tro.yaml').checked, box('implement.yaml').checked]).toEqual([true, true, false]);
    await t.user.click(box('vai-tro.yaml'));
    expect(t.calls('workflow.kitImport')).toEqual([]);
    await t.user.click(button('Nhập 1 workflow'));
    expect(await screen.findByText(/Đã nhập 1 workflow/)).toBeTruthy();
    expect(t.calls('workflow.kitImport')).toEqual([{ dir: DIR, hash: 'a'.repeat(64), items: [{ path: 'tot.yaml', id: 'tot' }] }]);
  });

  it('F05 R14: đang chép thì Esc không đóng hộp, để người dùng thấy file nào đã chép; chép xong thì Esc đóng được', async () => {
    let release = () => {};
    const t = await open({ copying: new Promise((resolve) => (release = resolve)) });
    await check(t);
    await t.user.click(await screen.findByRole('button', { name: /^Nhập 2 workflow/ }));
    expect(await screen.findByText('Đang chép…')).toBeTruthy();
    await t.user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeTruthy();
    release();
    expect(await screen.findByText(/Đã nhập 1 workflow/)).toBeTruthy();
    await t.user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('AC-05-27: trùng workflow có sẵn → mặc định bỏ qua; tích thì gợi ý id mới; trả lại id cũ thì không nhập được', async () => {
    const t = await open();
    await check(t);
    await screen.findByRole('table');
    await t.user.click(box('implement.yaml'));
    expect(idOf('implement.yaml').value).toBe('implement-2');
    await t.user.clear(idOf('implement.yaml'));
    await t.user.type(idOf('implement.yaml'), 'implement');
    expect(screen.getByText('Id này đang trùng, hãy đổi id khác.')).toBeTruthy();
    expect(button(/^Nhập 3/).disabled).toBe(true);
    await t.user.type(idOf('implement.yaml'), '-nhom');
    await t.user.click(button(/^Nhập 3/));
    await screen.findByText(/Đã nhập 2 workflow/);
    expect(t.calls('workflow.kitImport')[0]?.items.at(-1)).toEqual({ path: 'implement.yaml', id: 'implement-nhom' });
    // Engine không chép dòng nào thì nói rõ dòng đó và lý do.
    expect(screen.getByText('vai-tro.yaml').closest('li')?.textContent).toContain('workflow có lỗi, hoặc không đổi id được.');
  });

  it('F05 R14 (T-05-63): gõ id mới cho dòng bị trùng chưa chọn → chọn luôn dòng đó', async () => {
    const t = await open();
    await check(t);
    await screen.findByRole('table');
    expect(box('implement.yaml').checked).toBe(false);
    await t.user.type(idOf('implement.yaml'), '-nhom');
    expect([box('implement.yaml').checked, idOf('implement.yaml').value]).toEqual([true, 'implement-nhom']);
    expect(button(/^Nhập 3/).disabled).toBe(false);
  });

  it('F16 R13 (T-05-63): hộp đang mở thì Ctrl+N không mở Session mới, phím đổi màn không chạy; đóng hộp thì chạy lại', async () => {
    const t = await open();
    await check(t);
    await screen.findByRole('table');
    const title = screen.getByRole('dialog').textContent;
    await t.user.keyboard('{Control>}n{/Control}{Control>}3{/Control}');
    expect(screen.getAllByRole('dialog', { hidden: true }).map((d) => d.textContent)).toEqual([title]);
    await t.user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('navigation').querySelector('[aria-current="page"]')?.getAttribute('aria-label')).toBe('Workflows');
    await t.user.keyboard('{Control>}n{/Control}');
    expect(await screen.findByRole('dialog', { name: 'Session mới' })).toBeTruthy();
  });

  it('AC-05-28: kit đổi giữa lúc kiểm và lúc chép → báo chưa chép gì; phải kiểm lại mới nhập được', async () => {
    const kit = { ...KIT };
    const t = await open({ kit });
    await check(t);
    await screen.findByRole('table');
    kit.hash = 'b'.repeat(64);
    await t.user.click(button(/^Nhập 2/));
    expect((await screen.findByRole('alert')).textContent).toContain('Chưa chép gì: thư mục kit vừa đổi.');
    expect(button(/^Nhập 2/).disabled).toBe(true);
    await t.user.click(button('Kiểm lại'));
    await waitFor(() => expect(button(/^Nhập 2/).disabled).toBe(false));
    await t.user.click(button(/^Nhập 2/));
    await screen.findByText(/Đã nhập 1 workflow/);
    expect(t.calls('workflow.kitImport').map((c) => c.hash[0])).toEqual(['a', 'b']);
  });

  it('F05 R14: báo khi vượt 500 theo số dòng đang chọn, file không xét được, thư mục không đọc được', async () => {
    const t = await open({ kit: { ...KIT, existing: 499, left: 2 } });
    await check(t);
    await screen.findByRole('table');
    expect(screen.getByText(/vượt 500 workflow: 1 cái/)).toBeTruthy();
    expect(screen.getByText(/2 file YAML không xét được/)).toBeTruthy();
    await t.user.click(box('tot.yaml'));
    expect(screen.queryByText(/vượt 500/)).toBeNull();
    await t.user.click(button('Đóng'));
    await check(t, 'D:/khac');
    expect((await screen.findByRole('alert')).textContent).toContain('Không đọc được thư mục này.');
  });

  it('F05 R14: có hộp chọn thư mục của máy → dùng hộp đó; huỷ thì không có gì xảy ra', async () => {
    const pickFolder = vi.fn<() => Promise<string | null>>().mockResolvedValueOnce(null).mockResolvedValue(DIR);
    vi.stubGlobal('aidev', { ...window.aidev, dialog: { pickFolder } });
    const t = await open();
    await t.user.click(await screen.findByRole('button', { name: 'Nhập kit' }, { timeout: 3000 }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await t.user.click(button('Nhập kit'));
    expect(await screen.findByRole('table')).toBeTruthy();
  });

  it('NFR-10: JA', async () => {
    const t = await open({ lng: 'ja' });
    await t.user.click(await screen.findByRole('button', { name: 'キットを取り込む' }, { timeout: 3000 }));
    await t.user.type(await screen.findByRole('textbox', { name: 'キットのフォルダー' }), DIR);
    await t.user.click(button('確認'));
    expect((await screen.findByRole('table')).textContent).toContain('アプリの組み込みワークフローと同じ ID です。');
  });
});

describe('Chọn dòng và đổi tên (hàm thuần)', () => {
  const [a, b] = [item('a/x.yaml', { id: 'xx', clashes: ['kit'] }), item('b/x.yaml', { id: 'xx', clashes: ['kit'] })];
  it('AC-05-27: hai file cùng id → bỏ qua cả hai; một file giữ được id, file thứ hai được gợi ý id khác', () => {
    const none = new Set<string>();
    const picks = new Map();
    const rows = () => kitRows([a, b], picks, none);
    const tick = (path: string) => rows().flatMap((r) => (r.item.path === path ? [toggled(r, rows(), none)] : []))[0];
    expect(rows().map((r) => r.on)).toEqual([false, false]);
    for (const { path } of [a, b]) picks.set(path, tick(path));
    expect(rows().map((r) => [r.on, r.id, r.problem])).toEqual([[true, 'xx', null], [true, 'xx-2', null]]);
    picks.set(b.path, { on: true, id: 'xx' });
    expect(rows().map((r) => r.problem)).toEqual(['twice', 'twice']);
  });
  it('id mới sai khuôn, hay đã có → báo ở dòng đó; dòng không chọn thì không báo', () => {
    const problem = (id: string, on = true) => kitRows([GOOD], new Map([[GOOD.path, { on, id }]]), new Set(['da-co']))[0]?.problem;
    expect([problem('Có Dấu'), problem('da-co'), problem('da-co', false), problem('moi')]).toEqual(['format', 'taken', null, null]);
  });
});

describe('Nhập không phải là tin cậy (INV-21)', () => {
  it('AC-05-26: vừa nhập → chưa xác nhận; mở, sửa rồi Lưu → hiện hết prompt; huỷ thì không ghi gì, đồng ý thì lưu đúng bản đó', async () => {
    const t = await open();
    await check(t);
    await screen.findByRole('table');
    await t.user.click(button(/^Nhập 2/));
    await screen.findByText(/hãy mở từng workflow, xem và xác nhận/);
    expect(screen.queryByRole('button', { name: /[Tt]in cậy/ })).toBeNull();
    await t.user.click(button('Mở tot'));
    await screen.findByRole('article', { name: 'Bản tot' }, { timeout: 3000 });
    expect(await screen.findByText(/File khác bản app lưu hay bạn xác nhận gần nhất/)).toBeTruthy();
    await edit('Bản tot', 'Bản mới');
    await t.user.click(button('Lưu'));
    const dialog = await screen.findByRole('alertdialog', { name: 'Xác nhận và lưu workflow này?' });
    expect(within(dialog).getByRole('region', { name: 'prompts/tot.md' }).textContent).toContain('Prompt của tot⟨U+202E⟩');
    expect(within(dialog).getByRole('region', { name: 'Nội dung YAML' }).textContent).toContain('title: Bản mới');
    await t.user.click(within(dialog).getByRole('button', { name: 'Chưa lưu' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(t.calls('workflow.save')).toEqual([]);
    expect(t.fake.mine.trustInfo('tot').state).toBe('untrusted');
    await t.user.click(button('Lưu'));
    await t.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Đã đọc, lưu' }));
    await waitFor(() => expect(t.calls('workflow.save')).toHaveLength(1));
    await waitFor(() => expect(t.fake.mine.trustInfo('tot').state).toBe('trusted'));
    expect(t.calls('workflow.trust')).toEqual([]);
    // Đã xác nhận: lần lưu sau không hỏi nữa.
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await edit('Bản mới', 'Bản ba');
    await t.user.click(button('Lưu'));
    await waitFor(() => expect(t.calls('workflow.save')).toHaveLength(2));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});
