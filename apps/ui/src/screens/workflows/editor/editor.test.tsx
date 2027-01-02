// @vitest-environment jsdom
// T-05-28: soạn workflow của tôi trong khung F16 thật với engine giả (F05 R1, R2, R4, R8, R9; AC-05-01, AC-05-08, AC-05-12).
import { ApiFailure, apiError, WORKFLOW_CHANGED, type ApiInput, type AppSettings } from '@aidev/contracts';
import { EditorView } from '@codemirror/view';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { installDomStubs, preloadEditor, renderShellApp } from '../../../../test/shell/helpers.tsx';
import { createFakeEngine, type FakeHandlers } from '../../../dev/fake-engine.ts';
import { createFakeNewSession, FAKE_CHAT_WORKFLOW } from '../../../dialogs/new-session/fake.ts';
import { createFakeProjects, defaultFakeProjects, FAKE_PROJECT_IDS } from '../../projects/fake.ts';
import { createFakeSettings, defaultFakeSettings } from '../../settings/fake.ts';
import { createFakeWorkflows, FAKE_TEAM_IMPLEMENT, type FakeWorkflowsOptions } from '../fake.ts';
import { yamlOf, type FakeMine } from '../fake-mine.ts';

const { webShop: WEB } = FAKE_PROJECT_IDS;
/** Bản của tôi: một bước agent, một prompt. */
const mineOf = (id: string, title = `Bản ${id}`, trusted = true): FakeMine => {
  const { yaml, prompts } = yamlOf({ ...FAKE_CHAT_WORKFLOW, id, title }, [{ id: 'soat' }]);
  return { yaml: yaml.replace('prompts/soat.md', `prompts/${id}.md`), prompts: prompts.map((p) => ({ ...p, path: `prompts/${id}.md` })), trusted };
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

interface OpenOpts {
  workflows?: FakeWorkflowsOptions;
  chosen?: AppSettings['ui']['workflows']['workflow'];
  lng?: 'vi' | 'ja';
  over?: FakeHandlers;
}

async function open({ workflows = { mine: [mineOf('cua-toi')] }, chosen = null, lng = 'vi', over = {} }: OpenOpts = {}) {
  const base = defaultFakeSettings();
  const settings = createFakeSettings({ ...base, ui: { ...base.ui, lastScreen: 'workflows', selectedProjectId: WEB, workflows: { projectId: null, workflow: chosen } } });
  const fake = createFakeWorkflows(workflows);
  const engine = createFakeEngine({ handlers: { ...createFakeProjects(defaultFakeProjects()).handlers, ...createFakeNewSession().handlers, ...settings.handlers, ...fake.handlers, ...over } });
  await renderShellApp(lng, { engine });
  const calls = <N extends 'workflow.save' | 'workflow.delete' | 'workflow.source' | 'workflow.trust'>(name: N) => engine.calls.filter((c) => c.name === name).map((c) => c.input as ApiInput<N>);
  return { engine, fake, calls, user: userEvent.setup() };
}

const MINE = { source: 'user', id: 'cua-toi' } as const;
const openMine = (o: OpenOpts = {}) => open({ chosen: MINE, ...o });
const group = (name = 'của tôi') => screen.findByRole('region', { name }, { timeout: 3000 });
const article = (name: string) => screen.findByRole('article', { name }, { timeout: 3000 });
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });

async function editor(): Promise<EditorView> {
  return waitFor(
    () => {
      const el = document.querySelector('.code-editor')?.shadowRoot?.querySelector<HTMLElement>('.cm-editor');
      const view = el ? EditorView.findFromDOM(el) : null;
      if (!view) throw new Error('chưa có ô soạn');
      return view;
    },
    { timeout: 5000 },
  );
}
const text = async () => (await editor()).state.doc.toString();
async function replace(from: string | RegExp, to: string) {
  const view = await editor();
  const now = view.state.doc.toString();
  const next = now.replace(from, to);
  expect(next).not.toBe(now);
  act(() => view.dispatch({ changes: { from: 0, to: now.length, insert: next } }));
}
const saveError = () => document.querySelector('.wf-save-error')?.textContent ?? '';
const fail = (code: Parameters<typeof apiError>[0], rest: Parameters<typeof apiError>[2]) => () => {
  throw new ApiFailure(apiError(code, 'câu của engine', rest));
};

describe('Danh sách "của tôi" (F05 R1)', () => {
  it('F05 R1: có nhóm của tôi; chưa có gì thì chỉ cách tạo', async () => {
    await open({ workflows: {} });
    expect((await group()).textContent).toContain('Chưa có workflow của bạn. Chọn một workflow rồi bấm Nhân bản để tạo bản riêng.');
    cleanup();
    await open();
    expect(within(await group()).getByRole('button', { name: /Bản cua-toi/ }).textContent).toContain('cua-toi · 1 bước');
    expect(screen.queryByText(/Chưa có workflow của bạn/)).toBeNull();
  });

  it('AC-05-08: bản của tôi trùng id với built-in → cả hai dòng có nhãn "ghi đè" kèm cảnh báo', async () => {
    await open({ workflows: { mine: [mineOf('implement', 'Của tôi')] } });
    const own = within(await group()).getByRole('button', { name: /Của tôi/ });
    expect(own.textContent).toContain('ghi đè');
    expect(own.textContent).toContain('⚠ Dùng thay bản built-in cùng id.');
    const builtIn = within(await group('built-in')).getByRole('button', { name: /Thực hiện một thay đổi/ });
    expect(builtIn.textContent).toContain('⚠ Không dùng: bản của tôi cùng id được dùng thay.');
  });

  it('F05 R1: file hỏng của tôi báo ở nhóm của tôi với câu riêng, không lẫn sang nhóm project', async () => {
    const t = await open({
      workflows: {
        userSkipped: [{ source: 'user', file: 'workflows/ban-sao.yaml', reason: 'duplicate_id', message: '' }],
        skipped: () => [{ file: '.aidev/workflows/ban-sao.yaml', reason: 'duplicate_id', message: '' }],
      },
    });
    const own = await group();
    await t.user.click(within(own).getByRole('button', { name: '1 file workflow bị bỏ qua' }));
    expect(own.textContent).toContain('ban-sao.yaml Trùng id với một file khác của bạn; file kia được dùng.');
    expect(own.textContent).not.toContain('Chưa có workflow của bạn');
    const project = await group('project:web-shop');
    await t.user.click(await within(project).findByRole('button', { name: '1 file workflow bị bỏ qua' }));
    expect(project.textContent).toContain('Trùng id với một file khác của project');
  });

  it('F05 R10: engine báo thư mục đổi → đọc lại danh sách và nội dung', async () => {
    const t = await openMine();
    expect(await text()).toContain('title: Bản cua-toi');
    t.fake.mine.put('cua-toi', mineOf('cua-toi', 'Đổi ngoài app'));
    act(() => t.engine.emit('workflows', [{ type: 'workflows_changed', ids: ['cua-toi'] }]));
    await article('Đổi ngoài app');
    await waitFor(async () => expect(await text()).toContain('title: Đổi ngoài app'));
    expect(button('Lưu').disabled).toBe(true);
  });
});

describe('Nhân bản (F05 R2)', () => {
  it('F05 R2 (T-05-63): nhân bản hai lần → hai bản khác cả tên', async () => {
    const t = await open({ workflows: {}, chosen: { source: 'built-in', id: 'implement' } });
    await article('Thực hiện một thay đổi');
    await t.user.click(button('Nhân bản'));
    await article('Thực hiện một thay đổi (bản của tôi)');
    await t.user.click(screen.getByRole('button', { name: /^Thực hiện một thay đổi(?! \(bản)/ }));
    await article('Thực hiện một thay đổi');
    await t.user.click(button('Nhân bản'));
    expect((await article('Thực hiện một thay đổi (bản của tôi 2)')).textContent).toContain('implement-3');
  });

  it('AC-05-01, F05 R2: nhân bản implement → bản nháp mới, chưa ghi gì; thêm bước lint, Lưu → có trong danh sách và trong hộp Session mới', async () => {
    const t = await open({ workflows: {}, chosen: { source: 'built-in', id: 'implement' } });
    await article('Thực hiện một thay đổi');
    await t.user.click(button('Nhân bản'));
    const copy = await article('Thực hiện một thay đổi (bản của tôi)');
    expect(document.activeElement).toBe(copy);
    expect(copy.textContent).toContain('implement-2 · của tôi · chưa lưu lần nào');
    expect(copy.textContent).toContain('Đây là bản nháp, chưa có file nào được tạo.');
    const yaml = await text();
    expect(yaml).toContain('# Chú thích của người viết');
    expect(yaml).toContain('id: implement-2  # tên trong máy');
    expect(yaml).toContain('prompt_file: prompts/implement-2/plan.md');
    const row = within(await group()).getByRole('button', { name: /bản của tôi/ });
    expect(row.textContent).toContain('chưa lưu');
    expect(row.getAttribute('aria-current')).toBe('true');
    expect(t.calls('workflow.save')).toEqual([]);

    await replace('  - id: approve\n', '  - id: lint\n    uses: check\n  - id: approve\n');
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
    const [sent] = t.calls('workflow.save');
    expect(sent).toEqual({ yaml: await text(), expectedHash: null, prompts: [{ path: 'prompts/implement-2/plan.md', text: 'Prompt của bước plan\n' }, { path: 'prompts/implement-2/code.md', text: 'Prompt của bước code\n' }] });
    const saved = within(await group()).getByRole('button', { name: /bản của tôi/ });
    expect(saved.textContent).toContain('implement-2 · 8 bước');
    expect(saved.textContent).not.toContain('chưa lưu');
    await waitFor(() => expect(screen.getByRole('table', { name: 'Các bước' }).textContent).toContain('lint'));
    expect(await screen.findByText('✓ Dùng được cho session mới.')).toBeTruthy();

    await t.user.keyboard('{Control>}n{/Control}');
    const dialog = await screen.findByRole('dialog');
    const own = await within(dialog).findByRole('region', { name: 'của tôi' });
    expect(within(own).getByRole('radio', { name: /bản của tôi/ })).toBeTruthy();
  });

  it('F05 R2: nhân bản bản project và bản của tôi; id và file prompt không trùng cái đã có, kể cả bản nháp và file hỏng', async () => {
    const t = await open({
      workflows: { mine: [mineOf('cua-toi')], project: () => [FAKE_TEAM_IMPLEMENT], userSkipped: [{ source: 'user', file: 'workflows/implement-2.yaml', reason: 'invalid', message: 'x' }] },
      chosen: { source: 'project', id: 'implement' },
    });
    await article('Thực hiện (bản nhóm)');
    await t.user.click(button('Nhân bản'));
    await article('Thực hiện (bản nhóm) (bản của tôi)');
    expect(t.calls('workflow.source')).toContainEqual({ id: 'implement', source: 'project', projectId: WEB });
    expect(await text()).toContain('id: implement-3');
    // Chép từ project: nhắc mở xem, không chặn Lưu; mở file nào thì bớt file đó.
    const list = screen.getByText('Bản sao có 1 file prompt chép từ project:').parentElement;
    expect([...(list?.querySelectorAll('li') ?? [])].map((li) => li.textContent)).toEqual(['prompts/implement-3/code.md']);
    expect(screen.getAllByRole('tab', { name: /chưa xem/ })).toHaveLength(1);
    expect(screen.getByText(/Có 1 file prompt chép từ project, bạn chưa mở xem/)).toBeTruthy();
    expect(button('Lưu').disabled).toBe(false);
    await t.user.click(button(/^Mở prompts\/implement-3\//));
    expect(document.activeElement?.getAttribute('role')).toBe('tabpanel');
    await waitFor(() => expect(screen.queryByText(/bạn chưa mở xem/)).toBeNull());
    expect(screen.queryByRole('tab', { name: /chưa xem/ })).toBeNull();
    // Danh sách còn tới khi bản sao được lưu.
    expect(screen.getByText('Bản sao có 1 file prompt chép từ project:')).toBeTruthy();
    await t.user.click(within(await group()).getByRole('button', { name: /Bản cua-toi/ }));
    await article('Bản cua-toi');
    await t.user.click(button('Nhân bản'));
    await article('Bản cua-toi (bản của tôi)');
    expect(await text()).toContain('id: cua-toi-2');
    expect(screen.queryByText(/file prompt chép từ project/)).toBeNull();
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
    expect(t.fake.mine.text('cua-toi-2')?.prompts.map((p) => p.path)).toEqual(['prompts/cua-toi-2/cua-toi.md']);
    // Bản nháp kia vẫn còn.
    expect(within(await group()).getByRole('button', { name: /bản nhóm/ }).textContent).toContain('chưa lưu');
  });

  it('F05 R2: không đọc được bản gốc → báo lỗi, không có bản nháp', async () => {
    const t = await open({ workflows: {}, chosen: { source: 'built-in', id: 'chat' }, over: { 'workflow.source': fail('internal', {}) } });
    await article('Chat');
    await t.user.click(button('Nhân bản'));
    expect((await screen.findByRole('alert')).textContent).toBe('Không nhân bản được (mã internal).');
    expect(screen.queryByText('chưa lưu')).toBeNull();
  });

  it('F05 R2: bỏ bản nháp mới phải hỏi; Soạn tiếp giữ chữ và focus; bỏ thì khung chính báo và nhận focus', async () => {
    const t = await open({ workflows: {}, chosen: { source: 'built-in', id: 'chat' } });
    await article('Chat');
    await t.user.click(button('Nhân bản'));
    await article('Chat (bản của tôi)');
    await editor();
    await t.user.click(button('Bỏ bản nháp'));
    const dialog = await screen.findByRole('alertdialog', { name: 'Bỏ bản nháp này?' });
    await t.user.click(within(dialog).getByRole('button', { name: 'Soạn tiếp' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(document.querySelector('.wf-editor-pane')?.contains(document.activeElement)).toBe(true);
    expect(await text()).toContain('id: chat-2');
    await t.user.click(button('Bỏ bản nháp'));
    await t.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Bỏ bản nháp' }));
    const done = await screen.findByText('Đã bỏ bản nháp Chat (bản của tôi).');
    await new Promise((r) => setTimeout(r, 20));
    expect(document.activeElement).toBe(done.parentElement);
    expect((await group()).textContent).toContain('Chưa có workflow của bạn.');
    expect(t.calls('workflow.save')).toEqual([]);
  });
});

describe('Soạn và Lưu (F05 R8)', () => {
  it('F05 R8: mở bằng workflow.source, sửa, Lưu gửi hash đang mở và đủ prompt; lưu tiếp dùng hash mới; Hoàn tác về bản đã lưu', async () => {
    const t = await openMine();
    const first = t.fake.mine.source('cua-toi');
    expect(await text()).toBe(first.yaml);
    expect(button('Lưu').disabled).toBe(true);
    await replace('title: Bản cua-toi', 'title: Bản hai');
    expect(within(await group()).getByRole('button', { name: /Bản cua-toi/ }).textContent).toContain('chưa lưu');
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
    await article('Bản hai');
    expect(t.calls('workflow.save')[0]).toEqual({ yaml: first.yaml.replace('Bản cua-toi', 'Bản hai'), prompts: first.prompts, expectedHash: first.hash });
    await replace('Bản hai', 'Bản ba');
    expect(screen.queryByText('Đã lưu.')).toBeNull();
    await t.user.click(button('Hoàn tác'));
    expect(await text()).toContain('Bản hai');
    await replace('Bản hai', 'Bản ba');
    const { hash } = t.fake.mine.source('cua-toi');
    await t.user.click(button('Lưu'));
    await article('Bản ba');
    expect(t.calls('workflow.save')[1]?.expectedHash).toBe(hash);
  });

  it('F05 R8: gõ lại đúng chữ đã lưu → hết "chưa lưu"', async () => {
    await openMine();
    await replace('Bản cua-toi', 'x');
    expect(screen.getAllByText('chưa lưu').length).toBeGreaterThan(0);
    await replace('title: x', 'title: Bản cua-toi');
    expect(screen.queryByText('chưa lưu')).toBeNull();
    expect(button('Lưu').disabled).toBe(true);
  });

  it('F05 R8: đổi workflow, đổi màn rồi quay lại → bản nháp còn nguyên; app biết còn bản nháp để hỏi khi đóng cửa sổ', async () => {
    const reportDrafts = vi.fn();
    vi.stubGlobal('aidev', { window: { reportDrafts } });
    const t = await openMine({ workflows: { mine: [mineOf('cua-toi'), mineOf('khac')] } });
    await replace('Bản cua-toi', 'Đang gõ dở');
    expect(reportDrafts).toHaveBeenLastCalledWith(1, {});
    await t.user.click(within(await group()).getByRole('button', { name: /Bản khac/ }));
    await article('Bản khac');
    await waitFor(async () => expect(await text()).toContain('id: khac'));
    await t.user.keyboard('{Control>}3{/Control}');
    await t.user.keyboard('{Control>}2{/Control}');
    await t.user.click(within(await group()).getByRole('button', { name: /Bản cua-toi/ }));
    await article('Bản cua-toi');
    await waitFor(async () => expect(await text()).toContain('title: Đang gõ dở'));
    await t.user.click(button('Hoàn tác'));
    expect(reportDrafts).toHaveBeenLastCalledWith(0, {});
  });

  it('F05 R4: đổi id của bản đã lưu → nói rõ trước khi gửi, Lưu tắt; Nhân bản lấy đúng nội dung và id đang gõ', async () => {
    const t = await openMine();
    await replace('id: cua-toi ', 'id: ten-moi ');
    expect(screen.getByText(/Không đổi được id của workflow đã lưu\. Hãy trả lại id “cua-toi” để lưu, hoặc bấm Nhân bản/)).toBeTruthy();
    expect(button('Lưu').disabled).toBe(true);
    await t.user.click(button('Nhân bản'));
    await waitFor(() => expect(screen.getByRole('article').textContent).toContain('ten-moi · của tôi · chưa lưu lần nào'));
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
    expect(t.calls('workflow.save')).toHaveLength(1);
    expect(t.fake.mine.text('cua-toi')?.yaml).toContain('id: cua-toi ');
  });

  it('F05 R2: đổi id của bản nháp mới rồi Lưu → mở đúng dòng mới, báo đã lưu, focus không rơi mất', async () => {
    const t = await open({ workflows: {}, chosen: { source: 'built-in', id: 'chat' } });
    await article('Chat');
    await t.user.click(button('Nhân bản'));
    await article('Chat (bản của tôi)');
    await replace('id: chat-2', 'id: hoi-dap');
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
    expect(document.activeElement).toBe(screen.getByRole('article'));
    const rows = within(await group()).getAllByRole('button');
    expect(rows.map((r) => [r.textContent, r.getAttribute('aria-current')])).toEqual([[expect.stringContaining('hoi-dap · 1 bước'), 'true']]);
  });

  it('F05 R8: gõ thêm trong lúc đang lưu → giữ chữ mới, tính là sửa từ bản vừa lưu', async () => {
    const real = createFakeWorkflows({ mine: [mineOf('cua-toi')] });
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const t = await openMine({ over: { ...real.handlers, 'workflow.save': async (i) => (await gate, real.handlers['workflow.save'](i)) } });
    await replace('Bản cua-toi', 'Bản hai');
    await t.user.click(button('Lưu'));
    expect(await screen.findByText('Đang lưu…')).toBeTruthy();
    await replace('Bản hai', 'Bản ba');
    await act(async () => release());
    await article('Bản hai');
    expect(await text()).toContain('Bản ba');
    await waitFor(() => expect(button('Lưu').disabled).toBe(false));
    await t.user.click(button('Lưu'));
    await article('Bản ba');
    expect(real.mine.text('cua-toi')?.yaml).toContain('Bản ba');
  });

  it('F05 R8: xoá bước dùng prompt → không gửi prompt thừa, người dùng không phải làm gì', async () => {
    const t = await openMine();
    await replace(/ {4}uses: agent\n.*\n/, '    uses: approval\n');
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
    expect(t.calls('workflow.save').map((c) => c.prompts.length)).toEqual([0]);
  });

  it.each([
    ['workflow_invalid', fail('validation_failed', { reason: 'workflow_invalid' }), ['Chưa lưu được: workflow còn lỗi.', 'câu của engine']],
    ['reserved_id', fail('validation_failed', { reason: 'workflow_invalid', fieldErrors: { id: 'reserved_id' } }), ['Windows không cho đặt tên file theo id này']],
    ['prompts_mismatch', fail('validation_failed', { reason: 'prompts_mismatch', details: { missing: 'prompts/a.md\nprompts/b.md', extra: 'prompts/c.md' } }), ['chưa có nội dung cho file prompt', 'prompts/a.md', 'prompts/b.md', 'File prompt không còn dùng', 'prompts/c.md']],
    ['workflow_exists (workflow)', fail('conflict', { reason: 'workflow_exists', details: { file: 'cua-toi.yaml' } }), ['Hãy đổi dòng id', 'cua-toi.yaml']],
    ['workflow_exists (prompt)', fail('conflict', { reason: 'workflow_exists', details: { file: 'prompts/a.md' } }), ['file prompts/a.md đã có trên đĩa', 'đổi tên file ở dòng prompt_file']],
    ['workflow_changed', fail('conflict', { reason: WORKFLOW_CHANGED }), ['workflow vừa đổi ngoài màn soạn này', 'thông báo phía trên']],
    ['lỗi khác', fail('internal', {}), ['Chưa lưu được (mã internal).']],
  ])('F05 R8: lưu lỗi %s → câu dễ hiểu, chữ đang soạn còn nguyên, lưu lại được', async (_name, handler, parts) => {
    const t = await openMine({ over: { 'workflow.save': handler } });
    await replace('Bản cua-toi', 'Đang gõ dở');
    await t.user.click(button('Lưu'));
    await waitFor(() => expect(saveError()).not.toBe(''));
    for (const part of parts) expect(saveError()).toContain(part);
    expect(document.querySelector('.wf-save-error')?.closest('[role=status]')).toBeTruthy();
    expect(await text()).toContain('Đang gõ dở');
    expect(screen.getAllByText('chưa lưu')).toHaveLength(2);
    expect(button('Lưu').disabled).toBe(false);
  });

  it('F05 R8: file đổi ngoài app khi đang sửa → không ghi đè, chữ còn nguyên; Hoàn tác ra bản mới trên đĩa', async () => {
    const t = await openMine();
    await replace('Bản cua-toi', 'Đang gõ dở');
    const outside = mineOf('cua-toi', 'Sửa ngoài app');
    t.fake.mine.put('cua-toi', outside);
    await t.user.click(button('Lưu'));
    await waitFor(() => expect(saveError()).toContain('workflow vừa đổi'));
    expect(t.fake.mine.text('cua-toi')?.yaml).toBe(outside.yaml);
    expect(await text()).toContain('Đang gõ dở');
    await article('Sửa ngoài app');
    await t.user.click(button('Hoàn tác'));
    await waitFor(async () => expect(await text()).toBe(outside.yaml));
    expect(saveError()).toBe('');
  });

  it('F05 R8: file bị xoá ngoài app khi đang sửa → bản nháp vẫn ở danh sách, Lưu tạo lại', async () => {
    const t = await openMine();
    await replace('Bản cua-toi', 'Đang gõ dở');
    t.fake.mine.drop('cua-toi');
    act(() => t.engine.emit('workflows', [{ type: 'workflows_changed', ids: [] }]));
    expect(await screen.findByText(/File của workflow này không còn/)).toBeTruthy();
    expect(within(await group()).getByRole('button', { name: /Đang gõ dở/ }).textContent).toContain('chưa lưu');
    expect(button('Bỏ bản nháp')).toBeTruthy();
    await t.user.click(button('Lưu'));
    await screen.findByText('Đã lưu.');
    expect(t.calls('workflow.save')[0]?.expectedHash).toBeNull();
  });

  it('không mở được nội dung → báo kèm mã, Thử lại', async () => {
    const real = createFakeWorkflows({ mine: [mineOf('cua-toi')] }).handlers['workflow.source'];
    let broken = true;
    const t = await openMine({ over: { 'workflow.source': (i) => (broken ? fail('conflict', {})() : real(i)) } });
    expect((await screen.findByRole('alert')).textContent).toContain('Không mở được nội dung workflow (conflict).');
    broken = false;
    await t.user.click(button('Thử lại'));
    expect(await text()).toContain('id: cua-toi');
  });
});

describe('Xoá (F05 R9)', () => {
  it('AC-05-12: hỏi lại nêu tên và nói session cũ vẫn xem được; Giữ lại → focus về nút Xoá; xoá gửi hash đang mở, focus về khung chính', async () => {
    const t = await openMine();
    await editor();
    const { hash } = t.fake.mine.source('cua-toi');
    await t.user.click(button('Xoá'));
    const dialog = await screen.findByRole('alertdialog', { name: 'Xoá workflow này?' });
    expect(dialog.textContent).toContain('Bản cua-toi (cua-toi)');
    expect(dialog.textContent).toContain('Session đã chạy theo workflow này vẫn xem được.');
    expect(dialog.textContent).not.toContain('chưa lưu');
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Giữ lại' }));
    await t.user.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(document.activeElement).toBe(button('Xoá'));
    expect(t.calls('workflow.delete')).toEqual([]);
    await t.user.click(button('Xoá'));
    await t.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Xoá workflow' }));
    const done = await screen.findByText('Đã xoá workflow Bản cua-toi.');
    expect(t.calls('workflow.delete')).toEqual([{ id: 'cua-toi', expectedHash: hash }]);
    await new Promise((r) => setTimeout(r, 20));
    expect(document.activeElement).toBe(done.parentElement);
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'của tôi' })).queryByRole('button')).toBeNull());
  });

  it('AC-05-12: còn thay đổi chưa lưu thì nói rõ; xoá xong không còn bản nháp', async () => {
    const t = await openMine();
    await replace('Bản cua-toi', 'x');
    await t.user.click(button('Xoá'));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('Thay đổi chưa lưu của workflow này cũng sẽ mất.');
    await t.user.click(within(dialog).getByRole('button', { name: 'Xoá workflow' }));
    await screen.findByText(/Đã xoá workflow/);
    await waitFor(() => expect(screen.queryByText('chưa lưu')).toBeNull());
  });

  it('F05 R9: file đã đổi ngoài app → không xoá, phải đóng hộp xem bản mới; lỗi khác thì thử lại được', async () => {
    const t = await openMine();
    await editor();
    t.fake.mine.put('cua-toi', mineOf('cua-toi', 'Sửa ngoài app'));
    await t.user.click(button('Xoá'));
    const dialog = await screen.findByRole('alertdialog');
    await t.user.click(within(dialog).getByRole('button', { name: 'Xoá workflow' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('Workflow vừa đổi ngoài màn soạn này nên chưa xoá.');
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Xoá workflow' }).disabled).toBe(true);
    expect(t.fake.mine.text('cua-toi')).toBeTruthy();
    cleanup();
    const e = await openMine({ over: { 'workflow.delete': fail('internal', {}) } });
    await editor();
    await e.user.click(button('Xoá'));
    const again = await screen.findByRole('alertdialog');
    await e.user.click(within(again).getByRole('button', { name: 'Xoá workflow' }));
    expect((await within(again).findByRole('alert')).textContent).toBe('Không xoá được (mã internal).');
    expect(within(again).getByRole<HTMLButtonElement>('button', { name: 'Xoá workflow' }).disabled).toBe(false);
  });
});

describe('Xác nhận bản sửa ngoài app (F05 R2b)', () => {
  it('F05 R2b: chưa xác nhận → nói rõ và mở được màn xác nhận; xác nhận xong thì dùng được, ô soạn quay lại', async () => {
    const t = await openMine({ workflows: { mine: [mineOf('cua-toi', 'Bản cua-toi', false)] } });
    const a = await article('Bản cua-toi');
    expect(await within(a).findByText(/File khác bản app lưu hay bạn xác nhận gần nhất/)).toBeTruthy();
    await t.user.click(within(a).getByRole('button', { name: 'Xem và tin cậy' }));
    await t.user.click(await within(a).findByRole('checkbox', { name: /Tôi đã đọc hết/ }));
    const trust = within(a).getByRole<HTMLButtonElement>('button', { name: 'Tin cậy workflow này' });
    await waitFor(() => expect(trust.disabled).toBe(false));
    await t.user.click(trust);
    expect(await within(a).findByText('✓ Dùng được cho session mới.')).toBeTruthy();
    expect(t.calls('workflow.trust')).toEqual([expect.objectContaining({ source: 'user', id: 'cua-toi', projectId: WEB })]);
    expect(within(a).queryByRole('button', { name: /tin cậy/ })).toBeNull();
    expect(await text()).toContain('id: cua-toi');
    expect(document.activeElement).toBe(a);
  });
});

describe('Hộp Session mới', () => {
  it('AC-05-08, plan F05 §12.5: bản của tôi thay workflow có sẵn → ghi rõ ở dòng đó; bản không trùng thì không', async () => {
    const t = await open({ workflows: { mine: [mineOf('implement', 'Của tôi'), mineOf('khac')] } });
    await group();
    await t.user.keyboard('{Control>}n{/Control}');
    const own = await within(await screen.findByRole('dialog')).findByRole('region', { name: 'của tôi' });
    const labels = within(own).getAllByRole('listitem').map((l) => l.textContent ?? '');
    expect(labels.map((l) => l.includes('Đang dùng bản của bạn, thay cho bản có sẵn'))).toEqual([true, false]);
  });
});

describe('Dữ liệu và tiếng Nhật', () => {
  it('tên, id đang gõ, tên file là dữ liệu: ký tự vô hình thành dạng thấy được', async () => {
    const t = await open({ workflows: {}, chosen: { source: 'built-in', id: 'chat' }, over: { 'workflow.save': fail('conflict', { reason: 'workflow_exists', details: { file: 'prompts/<b>x</b>\u202e.md' } }) } });
    await article('Chat');
    await t.user.click(button('Nhân bản'));
    await article('Chat (bản của tôi)');
    await replace(/title: .*/, 'title: <img src=x>\u202e');
    const row = within(await group()).getByRole('button');
    expect(row.textContent).toContain('<img src=x>⟨U+202E⟩');
    expect(row.querySelector('img')).toBeNull();
    await t.user.click(button('Lưu'));
    await waitFor(() => expect(saveError()).toContain('prompts/<b>x</b>⟨U+202E⟩.md'));
  });

  it('NFR-10: JA — nhóm, nhân bản, hộp xoá, lỗi lưu', async () => {
    const t = await openMine({ lng: 'ja', over: { 'workflow.save': fail('conflict', { reason: WORKFLOW_CHANGED }) } });
    await group('マイ');
    await editor();
    expect(button('複製')).toBeTruthy();
    await t.user.click(button('削除'));
    const dialog = await screen.findByRole('alertdialog', { name: 'このワークフローを削除しますか？' });
    expect(dialog.textContent).toContain('このワークフローで実行したセッションは、引き続き表示できます。');
    await t.user.click(within(dialog).getByRole('button', { name: '残す' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await replace('Bản cua-toi', 'x');
    await t.user.click(button('保存'));
    await waitFor(() => expect(saveError()).toContain('この編集画面の外で変更されました'));
  });
});
