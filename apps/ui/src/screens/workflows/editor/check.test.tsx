// @vitest-environment jsdom
// T-05-29: lỗi và bảng bước theo bản đang gõ, trong khung F16 thật với engine giả (F05 R4, R5, R8, R11; AC-05-02, AC-05-03, AC-05-14).
import { ApiFailure, apiError, type ApiInput, type ApiOutput } from '@aidev/contracts';
import { completionStatus, currentCompletions, startCompletion } from '@codemirror/autocomplete';
import { forEachDiagnostic } from '@codemirror/lint';
import { EditorView } from '@codemirror/view';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { installDomStubs, preloadEditor, renderShellApp } from '../../../../test/shell/helpers.tsx';
import { createFakeEngine, type FakeHandlers } from '../../../dev/fake-engine.ts';
import { createFakeNewSession } from '../../../dialogs/new-session/fake.ts';
import { createFakeProjects, defaultFakeProjects, FAKE_PROJECT_IDS } from '../../projects/fake.ts';
import { createFakeRoles } from '../../projects/fake-roles.ts';
import { createFakeSettings, defaultFakeSettings } from '../../settings/fake.ts';
import { createFakeWorkflows } from '../fake.ts';

const { webShop: WEB, api: API } = FAKE_PROJECT_IDS;
const YAML = [
  'schema: aidev/workflow@1', 'id: cua-toi', 'title: Của tôi', 'steps:',
  '  - id: code', '    uses: approval',
  '  - id: test', '    uses: check', '    with: { checks: [lint] }', '    on_fail: { goto: code, max_attempts: 2, feedback: findings }',
  '  - id: sau', '    uses: approval', '',
].join('\n');

beforeAll(preloadEditor, 20_000);
beforeAll(() => {
  installDomStubs();
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  document.execCommand = () => false;
});
afterEach(cleanup);

const MINE = { source: 'user', id: 'cua-toi' } as const;

interface OpenOpts {
  yaml?: string;
  lng?: 'vi' | 'ja';
  project?: string | null;
  /** Cửa sổ khoá theo project này (F16 R24). */
  locked?: string;
  over?: FakeHandlers;
}

async function open({ yaml = YAML, lng = 'vi', project = null, locked, over = {} }: OpenOpts = {}) {
  const base = defaultFakeSettings();
  const settings = createFakeSettings({ ...base, ui: { ...base.ui, lastScreen: 'workflows', selectedProjectId: project, workflows: { projectId: null, workflow: MINE }, ...(locked === undefined ? {} : { projectWindows: { [locked]: { open: true, lastScreen: 'workflows', workflows: { workflow: MINE } } } }) } });
  const projects = createFakeProjects(defaultFakeProjects());
  const fake = createFakeWorkflows({ mine: [{ yaml, prompts: [] }], checks: (id) => (id === WEB ? ['lint'] : id === API ? ['lints'] : undefined) });
  const roles = createFakeRoles({ settings: settings.current, projects: projects.list, roles: {} });
  const engine = createFakeEngine({ handlers: { ...projects.handlers, ...createFakeNewSession().handlers, ...settings.handlers, ...roles.handlers, ...fake.handlers, ...over } });
  await renderShellApp(lng, { engine, ...(locked === undefined ? {} : { windowMode: { kind: 'project', projectId: locked } as const }) });
  const view = await waitFor(
    () => {
      const el = document.querySelector('.code-editor')?.shadowRoot?.querySelector<HTMLElement>('.cm-editor');
      const v = el ? EditorView.findFromDOM(el) : null;
      if (!v) throw new Error('chưa có ô soạn');
      return v;
    },
    { timeout: 5000 },
  );
  const asked = () => engine.calls.filter((c) => c.name === 'workflow.validate').map((c) => c.input as ApiInput<'workflow.validate'>);
  const replace = (from: string, to: string) => {
    const at = view.state.doc.toString().indexOf(from);
    expect(at).toBeGreaterThanOrEqual(0);
    act(() => view.dispatch({ changes: { from: at, to: at + from.length, insert: to } }));
  };
  const marks = () => {
    const out: string[][] = [];
    forEachDiagnostic(view.state, (d, from, to) => out.push([d.severity, String(view.state.doc.lineAt(from).number), view.state.sliceDoc(from, to), d.message]));
    return out;
  };
  await waitFor(() => expect(asked().length).toBeGreaterThan(0));
  return { engine, fake, view, asked, replace, marks, user: userEvent.setup() };
}
const table = () => screen.findByRole('table', { name: 'Các bước' });
const rows = async () => [...(await table()).querySelectorAll('[data-step]')].map((r) => r.getAttribute('data-step'));
const select = (name = 'Kiểm tra theo project') => screen.getByRole<HTMLSelectElement>('combobox', { name });
const pause = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));

describe('Lỗi khi gõ (F05 R4)', () => {
  it('AC-05-02: `uses: chek` → lỗi tại đúng dòng kèm gợi ý; gõ tiếp và bấm Lưu được, engine từ chối; sửa lại thì hết lỗi', async () => {
    const t = await open({ project: WEB });
    t.replace('uses: check', 'uses: chek');
    await waitFor(() => expect(t.marks()).toEqual([['error', '8', 'chek', 'Không có loại bước này.\nCó phải bạn muốn viết: check']]));
    expect(screen.getByRole('button', { name: '1 lỗi' })).toBeTruthy();
    await t.user.click(screen.getByRole('button', { name: 'Lưu' }));
    expect(await screen.findByText('Chưa lưu được: workflow còn lỗi.')).toBeTruthy();
    expect(t.fake.mine.text('cua-toi')?.yaml).toBe(YAML);
    t.replace('uses: chek', 'uses: check');
    await waitFor(() => expect(t.marks()).toEqual([]));
  });

  it('AC-05-03: goto tới bước đứng sau → lỗi ở dòng goto, chọn trong danh sách thì con trỏ tới đó', async () => {
    const t = await open({ project: WEB });
    t.replace('goto: code', 'goto: sau');
    await t.user.click(await screen.findByRole('button', { name: '1 lỗi' }));
    await t.user.click(screen.getByRole('button', { name: /Lỗi ở dòng 10: goto phải trỏ tới một bước đứng trước/ }));
    expect(t.view.state.sliceDoc(t.view.state.selection.main.head).startsWith('sau,')).toBe(true);
  });

  it('F05 R4: gõ liền tay chỉ hỏi một lần sau khi ngừng, gửi bản cuối, mọi prompt đang giữ và project', async () => {
    const t = await open({ project: WEB });
    await table();
    const n = t.asked().length;
    for (const c of ['a', 'b', 'c', 'd']) {
      t.replace('title: ', `title: ${c}`);
      await pause(60);
    }
    expect(t.asked()).toHaveLength(n);
    await waitFor(() => expect(t.asked()).toHaveLength(n + 1));
    expect(t.asked().at(-1)).toEqual({ yaml: t.view.state.doc.toString(), prompts: [], projectId: WEB });
  });

  it('F05 R4: câu trả lời của bản cũ về muộn thì bỏ', async () => {
    const waiting: { yaml: string; answer(o: ApiOutput<'workflow.validate'>): void }[] = [];
    const t = await open({ over: { 'workflow.validate': ({ yaml }) => new Promise((answer) => waiting.push({ yaml, answer })) } });
    t.replace('title: Của tôi', 'title: Mới');
    await waitFor(() => expect(waiting.at(-1)?.yaml).toContain('title: Mới'));
    const old = waiting.filter((w) => !w.yaml.includes('Mới'));
    const reply = (id: string): ApiOutput<'workflow.validate'> => ({ issues: [], steps: [{ id, uses: 'approval', skipped: false, auto: false, when: null, onFail: 'stop' }] });
    await act(async () => waiting.at(-1)?.answer(reply('moi')));
    expect(await rows()).toEqual(['moi']);
    await act(async () => old.forEach((w) => w.answer(reply('cu'))));
    await pause(20);
    expect(old.length).toBeGreaterThan(0);
    expect(await rows()).toEqual(['moi']);
  });

  it('F05 R4: gợi ý trong ô soạn lấy từ workflow.schema và roles.list', async () => {
    const t = await open();
    const options = async (after: string) => {
      act(() => {
        t.view.dispatch({ selection: { anchor: t.view.state.doc.toString().indexOf(after) + after.length } });
        startCompletion(t.view);
      });
      await waitFor(() => expect(completionStatus(t.view.state)).toBe('active'));
      return currentCompletions(t.view.state).map((c) => c.label);
    };
    await waitFor(() => expect(t.engine.calls.some((c) => c.name === 'workflow.schema')).toBe(true));
    await pause(20);
    expect(await options('uses: ')).toEqual(expect.arrayContaining(['check', 'decide']));
  });

  it('không kiểm được → báo mã, giữ bảng cũ, Thử lại', async () => {
    let broken = false;
    const real = createFakeWorkflows({ mine: [{ yaml: YAML, prompts: [] }] }).handlers['workflow.validate'];
    const t = await open({
      over: {
        'workflow.validate': (i) => {
          if (broken) throw new ApiFailure(apiError('internal', 'x'));
          return real(i);
        },
      },
    });
    expect(await rows()).toEqual(['code', 'test', 'sau']);
    broken = true;
    t.replace('id: sau', 'id: cuoi');
    expect((await screen.findByRole('alert')).textContent).toContain('Chưa kiểm được bản đang gõ (mã internal).');
    expect(await rows()).toEqual(['code', 'test', 'sau']);
    broken = false;
    await t.user.click(screen.getByRole('button', { name: 'Thử lại' }));
    await waitFor(async () => expect(await rows()).toEqual(['code', 'test', 'cuoi']));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe('Bảng bước theo bản đang gõ (F05 R5)', () => {
  it('đổi theo chữ đang gõ; YAML hỏng thì giữ bảng gần nhất và nói rõ; đọc lại được thì hết câu đó', async () => {
    const t = await open();
    expect(await rows()).toEqual(['code', 'test', 'sau']);
    t.replace('id: sau', 'id: cuoi');
    await waitFor(async () => expect(await rows()).toEqual(['code', 'test', 'cuoi']));
    t.replace('[lint] }', '[lint]');
    expect(await screen.findByText(/Bảng dưới đây là của bản trước/)).toBeTruthy();
    expect(await rows()).toEqual(['code', 'test', 'cuoi']);
    t.replace('[lint]', '[lint] }');
    await waitFor(() => expect(screen.queryByText(/của bản trước/)).toBeNull());
  });

  it('mở ra đã hỏng → nói chưa có bảng; bản nháp mới cũng có bảng bước', async () => {
    await open({ yaml: YAML.replace('[lint] }', '[lint]') });
    expect(await screen.findByText(/Sửa lỗi ở ô soạn thì bảng sẽ hiện/)).toBeTruthy();
    expect(screen.queryByRole('table', { name: 'Các bước' })).toBeNull();
    cleanup();
    const t = await open();
    await t.user.click(screen.getByRole('button', { name: 'Nhân bản' }));
    await screen.findByRole('article', { name: 'Của tôi (bản của tôi)' });
    expect(await rows()).toEqual(['code', 'test', 'sau']);
    expect(t.asked().at(-1)?.yaml).toContain('id: cua-toi-2');
  });
});

describe('Kiểm tra theo project (F05 R11)', () => {
  it('AC-05-14: project có `lint` → hợp lệ; project không có → lỗi kèm gợi ý; không chọn → chỉ cảnh báo và vẫn lưu được', async () => {
    const t = await open({ project: WEB });
    await table();
    expect(select().value).toBe(WEB);
    expect(t.marks()).toEqual([]);
    await t.user.selectOptions(select(), API);
    await waitFor(() => expect(t.marks()).toEqual([['error', '9', '[lint]', 'Project không có check tên này trong file checks của .aidev/.\nCó phải bạn muốn viết: lints']]));
    await t.user.selectOptions(select(), '');
    await waitFor(() => expect(t.marks()).toEqual([['warning', '9', '[lint]', 'Chọn project để kiểm các tên check này.']]));
    expect(t.asked().at(-1)).not.toHaveProperty('projectId');
    expect(screen.getByText(/Chưa chọn project nên/)).toBeTruthy();
    t.replace('title: Của tôi', 'title: Đã lưu');
    await t.user.click(screen.getByRole('button', { name: 'Lưu' }));
    expect(await screen.findByText('Đã lưu.')).toBeTruthy();
    // Ô này chỉ để kiểm, không đổi project của màn.
    expect(within(await screen.findByRole('region', { name: 'project:web-shop' })).getByRole('heading')).toBeTruthy();
  });

  it('F05 R11, F16 R24: cửa sổ khoá theo project → chỉ chọn được project đó hoặc không chọn', async () => {
    await open({ locked: WEB });
    await table();
    await waitFor(() => expect([...select().options].map((o) => o.value)).toEqual(['', WEB]));
    cleanup();
    await open({ project: WEB });
    await waitFor(() => expect([...select().options].map((o) => o.value)).toContain(API));
  });

  it('NFR-10: tiếng Nhật', async () => {
    const t = await open({ lng: 'ja' });
    expect(select('チェックに使うプロジェクト').value).toBe('');
    await waitFor(() => expect(t.marks()[0]?.[3]).toBe('チェック名を確認するには、プロジェクトを選んでください。'));
  });
});
