// @vitest-environment jsdom
// T-05-32: khung chạy thử trong khung F16 thật với engine giả (F05 R7; AC-05-05, AC-05-11). Luật chạy ở engine giả: `fake.ts`.
import { ApiFailure, apiError, type ApiInput, type ApiOutput, type AppSettings } from '@aidev/contracts';
import { EditorView } from '@codemirror/view';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { installDomStubs, preloadEditor, renderShellApp } from '../../../../test/shell/helpers.tsx';
import { createFakeEngine, type FakeHandlers } from '../../../dev/fake-engine.ts';
import { createFakeNewSession, FAKE_CHAT_WORKFLOW } from '../../../dialogs/new-session/fake.ts';
import { createFakeProjects, defaultFakeProjects, FAKE_PROJECT_IDS } from '../../projects/fake.ts';
import { createFakeSettings, defaultFakeSettings } from '../../settings/fake.ts';
import { createFakeWorkflows, FAKE_TEAM_IMPLEMENT } from '../fake.ts';

const PARAMS = 'params:\n  nhanh: {"type":"boolean","default":false,"label":"Làm nhanh"}\n';
const agent = (id: string, extra = '') => `  - id: ${id}\n    uses: agent\n${extra}    with: { role: implementer, profile: workspace-write, prompt: x }\n`;
const DECIDE = '  - id: loai\n    uses: decide\n    with: { state: x, question: { type: choice, instructions: x, options: { docs: a, code: b } }, on_uncertain: human }\n';
const yamlOf = (steps: string, params = '') => `schema: aidev/workflow@1\nid: cua-toi\ntitle: Của tôi\n${params}steps:\n${steps}`;
const TWO_WAYS = yamlOf(DECIDE + agent('viet', '    when: steps.loai.output.label == docs\n') + agent('sua', '    when: steps.loai.output.label == code\n'), PARAMS);

beforeAll(preloadEditor, 20_000);
beforeAll(() => {
  installDomStubs();
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
});
afterEach(cleanup);

type Chosen = NonNullable<AppSettings['ui']['workflows']['workflow']>;
const MINE: Chosen = { source: 'user', id: 'cua-toi' };

async function open({ yaml = TWO_WAYS, chosen = MINE, lng = 'vi', over = {} }: { yaml?: string; chosen?: Chosen; lng?: 'vi' | 'ja'; over?: FakeHandlers } = {}) {
  const base = defaultFakeSettings();
  const settings = createFakeSettings({ ...base, ui: { ...base.ui, lastScreen: 'workflows', selectedProjectId: FAKE_PROJECT_IDS.webShop, workflows: { projectId: null, workflow: chosen } } });
  const fake = createFakeWorkflows({ mine: [{ yaml, prompts: [] }], project: () => [{ ...FAKE_TEAM_IMPLEMENT, id: 'nhom', title: 'Của nhóm' }] });
  const engine = createFakeEngine({ handlers: { ...createFakeProjects(defaultFakeProjects()).handlers, ...createFakeNewSession({ workflows: [FAKE_CHAT_WORKFLOW] }).handlers, ...settings.handlers, ...fake.handlers, ...over } });
  await renderShellApp(lng, { engine });
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: lng === 'vi' ? 'Chạy thử' : '試し実行' }, { timeout: 3000 }));
  const runs = () => engine.calls.filter((c) => c.name === 'workflow.dryRun').map((c) => c.input as ApiInput<'workflow.dryRun'>);
  return { engine, fake, user, runs };
}

const panel = () => screen.getByRole('region', { name: 'Chạy thử workflow' });
const runButton = () => within(panel()).findByRole('button', { name: 'Chạy' });
const choose = async (user: ReturnType<typeof userEvent.setup>, name: string, option: string) => user.selectOptions(await screen.findByRole('combobox', { name }), option);
/** `bước✓` theo thứ tự đang hiện. */
const path = () => within(screen.getByRole('table', { name: 'Các bước đã đi qua' })).getAllByRole('row').slice(1).map((r) => `${within(r).getByRole('rowheader').textContent}${r.querySelector('.wf-dry-mark')?.textContent?.[0]}`).join(' ');
const ended = (text: string | RegExp) => within(panel()).findByText(text);

async function editor(): Promise<EditorView> {
  return waitFor(() => {
    const el = document.querySelector('.code-editor')?.shadowRoot?.querySelector<HTMLElement>('.cm-editor');
    const view = el ? EditorView.findFromDOM(el) : null;
    if (!view) throw new Error('chưa có ô soạn');
    return view;
  }, { timeout: 5000 });
}
async function type(next: (now: string) => string) {
  const view = await editor();
  const now = view.state.doc.toString();
  act(() => view.dispatch({ changes: { from: 0, to: now.length, insert: next(now) } }));
}
/** Handler trả lời khi test cho phép. */
function held() {
  const waiting: { resolve(o: ApiOutput<'workflow.dryRun'>): void; reject(e: unknown): void }[] = [];
  const handler = () => new Promise<ApiOutput<'workflow.dryRun'>>((resolve, reject) => waiting.push({ resolve, reject }));
  const oneRun = (stepId: string): ApiOutput<'workflow.dryRun'> => ({ runs: [{ stepId, attempt: 1, result: 'passed' }], end: { state: 'succeeded', reason: null } });
  return { waiting, handler, answer: (i: number, stepId: string) => act(async () => waiting[i]?.resolve(oneRun(stepId))) };
}

describe('Chạy thử workflow có sẵn và của project (F05 R7)', () => {
  it('AC-05-05: test trượt 2 lần → hiện code → commit → test✕ → code → … → policy → pr, đánh số lần chạy, nói rõ không tốn token', async () => {
    const t = await open({ chosen: { source: 'built-in', id: 'implement' } });
    expect(panel().textContent).toContain('không gọi agent, không tốn token, không đụng tới repo');
    await choose(t.user, 'Bước test trượt mấy lần', 'trượt 2 lần đầu');
    await t.user.click(await runButton());
    await ended('Chạy tới hết workflow, qua 14 lượt bước.');
    expect(path()).toBe('plan✓ approve-plan– code✓ commit✓ test✕ code✓ commit✓ test✕ code✓ commit✓ test✓ approve✓ policy✓ pr✓');
    const tests = screen.getAllByRole('row').filter((r) => within(r).queryByRole('rowheader')?.textContent === 'test' && r.dataset['result']);
    expect(tests.map((r) => r.textContent)).toEqual([expect.stringContaining('lần 1✕ trượt'), expect.stringContaining('lần 2✕ trượt'), expect.stringContaining('lần 3✓ đạt')]);
    expect(t.runs()[0]?.scenario).toEqual({ params: {}, fail: { test: 2 }, labels: {} });
    expect(t.engine.calls.some((c) => c.name === 'session.create' || c.name === 'workflow.save')).toBe(false);
  });

  it('AC-05-05: chữ gốc và prompt lấy từ workflow.source, tham số theo khai báo của workflow', async () => {
    const t = await open({ chosen: { source: 'built-in', id: 'implement' } });
    await t.user.click(await screen.findByRole('switch', { name: 'Duyệt plan trước khi code' }));
    await t.user.click(await runButton());
    await ended(/Chạy tới hết/);
    expect(path()).toContain('plan✓ approve-plan✓ code✓');
    expect(t.runs()[0]?.scenario?.params).toEqual({ approvePlan: true });
    expect(t.runs()[0]?.prompts?.map((p) => p.path)).toEqual(['prompts/plan.md', 'prompts/code.md']);
  });

  it('AC-05-05: workflow của project cũng chạy thử được; người duyệt từ chối thì nói lý do dừng', async () => {
    const t = await open({ chosen: { source: 'project', id: 'nhom' } });
    await choose(t.user, 'Bước main trượt mấy lần', 'trượt 1 lần đầu');
    await t.user.click(await runButton());
    await ended('Dừng ở bước main: bước thất bại.');
  });

  it('F05 R7, T-05-37: `chat` có sẵn và workflow có sẵn khai `policy` chạy thử được, vì kiểm theo luật của đúng nguồn', async () => {
    const real = createFakeWorkflows().handlers['workflow.source'];
    const t = await open({ chosen: { source: 'built-in', id: 'chat' }, over: { 'workflow.source': (i) => { const o = real(i); return { ...o, yaml: o.yaml.replace('steps:', 'policy: nghiem\nsteps:') }; } } });
    await t.user.click(await runButton());
    await ended('Chạy tới hết workflow, qua 1 lượt bước.');
    const asked = t.engine.calls.filter((c) => c.name === 'workflow.validate').map((c) => (c.input as ApiInput<'workflow.validate'>).source);
    expect([...asked, t.runs()[0]?.source]).toEqual(['built-in', 'built-in']);
    expect(t.runs()[0]?.yaml).toContain('policy: nghiem');
  });

  it('F05 R7: workflow chỉ xem mà engine báo lỗi → nói rõ lỗi, không bày ô chọn hay nút Chạy', async () => {
    const issue = { severity: 'error' as const, code: 'reserved_id', path: ['id'], line: 3, column: 1, message: 'x' };
    await open({ chosen: { source: 'built-in', id: 'implement' }, over: { 'workflow.validate': () => ({ issues: [issue], steps: [] }) } });
    await ended('Không chạy thử được workflow này.');
    expect(panel().textContent).toContain('Dòng 3: Id “chat” dành riêng');
    expect(within(panel()).queryAllByRole('button')).toEqual([]);
  });

  it('F05 R7: không đọc được chữ gốc → báo lỗi và thử lại được', async () => {
    let broken = true;
    const real = createFakeWorkflows().handlers['workflow.source'];
    const t = await open({
      chosen: { source: 'built-in', id: 'implement' },
      over: { 'workflow.source': (i) => { if (broken) throw new ApiFailure(apiError('internal', 'x')); return real(i); } },
    });
    const region = await screen.findByRole('region', { name: 'Chạy thử workflow' });
    await within(region).findByText(/Không mở được nội dung workflow \(internal\)/);
    broken = false;
    await t.user.click(within(region).getByRole('button', { name: 'Thử lại' }));
    await runButton();
  });
});

describe('Bước decide (AC-05-11)', () => {
  it('AC-05-11: mặc định ghi rõ là phương án đầu; chọn nhãn khác thì đi nhánh khác; "chưa quyết được" đi theo on_uncertain', async () => {
    const t = await open();
    const label = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Nhãn của bước loai' });
    expect(label.selectedOptions[0]?.textContent).toBe('docs (phương án đầu, mặc định)');
    expect([...label.options].map((o) => o.textContent)).toEqual(['docs (phương án đầu, mặc định)', 'code', 'other', 'chưa quyết được']);
    await t.user.click(await runButton());
    await ended(/Chạy tới hết/);
    expect(path()).toBe('loai✓ viet✓ sua–');
    expect(t.runs()[0]?.scenario?.labels).toEqual({});

    await t.user.selectOptions(label, 'code');
    await t.user.click(await runButton());
    await waitFor(() => expect(path()).toBe('loai✓ viet– sua✓'));
    await t.user.selectOptions(label, 'chưa quyết được');
    await t.user.click(await runButton());
    await waitFor(() => expect(path()).toBe('loai✓ viet– sua–'));
    expect(t.runs()[2]?.scenario?.labels).toEqual({ loai: null });
    expect(within(screen.getByRole('table', { name: 'Các bước đã đi qua' })).getByText(/Nhãn: chưa quyết được/)).toBeTruthy();
  });

  it('AC-05-11, T-05-37: nhãn theo chữ đang gõ, chưa cần lưu; nhãn đã chọn mà vừa bị xoá thì engine báo ở đúng ô, chọn lại là hết', async () => {
    const t = await open();
    await runButton();
    await type((now) => now.replace('code: b', 'code: b, khac: c').replace('label == code', 'label == khac'));
    await screen.findByRole('option', { name: 'khac' });
    await choose(t.user, 'Nhãn của bước loai', 'khac');
    await t.user.click(await runButton());
    await ended(/Chạy tới hết/);
    expect(path()).toBe('loai✓ viet– sua✓');

    await type((now) => now.replace(', khac: c', '').replace('label == khac', 'label == code'));
    await waitFor(() => expect(t.engine.calls.filter((c) => c.name === 'workflow.validate').length).toBeGreaterThan(2));
    await t.user.click(await runButton());
    const box = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Nhãn của bước loai' });
    await waitFor(() => expect(box.getAttribute('aria-invalid')).toBe('true'));
    expect(document.getElementById(box.getAttribute('aria-describedby') ?? '')?.textContent).toBe('Bước này không có nhãn đó.');
    await t.user.selectOptions(box, 'code');
    expect(screen.queryByText('Bước này không có nhãn đó.')).toBeNull();
  });
});

describe('Bản của tôi (F05 R7)', () => {
  it('F05 R7: thử đúng chữ đang gõ, chưa cần lưu; bước mới có ngay để chọn, bước đã xoá không còn gửi lên', async () => {
    const t = await open();
    await choose(t.user, 'Bước sua trượt mấy lần', 'trượt 1 lần đầu');
    await type(() => yamlOf(agent('viet') + agent('moi', '    when: steps.viet.output.structured.ok == true\n')));
    await screen.findByRole('combobox', { name: 'Bước moi trượt mấy lần' });
    expect(panel().textContent).toContain('Chạy thử theo nội dung đang soạn, kể cả phần chưa lưu.');
    await t.user.click(await runButton());
    await ended(/Chạy tới hết/);
    expect(path()).toBe('viet✓ moi–');
    expect(screen.getByText('Phụ thuộc kết quả thật: khi chạy thật có thể khác.').closest('tr')?.textContent).toContain('moi');
    expect(t.runs()[0]?.scenario?.fail).toEqual({});
    expect(t.runs()[0]?.yaml).toContain('id: moi');
    expect(t.engine.calls.some((c) => c.name === 'workflow.save')).toBe(false);
  });

  it('T-15-31: bước phụ (on_fail: ignore) trượt → đi tiếp, chạy tới hết', async () => {
    const t = await open();
    await type(() => yamlOf(agent('viet', '    on_fail: ignore\n') + agent('sau')));
    await choose(t.user, 'Bước viet trượt mấy lần', 'trượt 1 lần đầu');
    await t.user.click(await runButton());
    await ended(/Chạy tới hết/);
    expect(path()).toBe('viet✕ sau✓');
  });

  it('F05 R7, T-05-37: tham số theo chữ đang gõ, đúng kiểu; giá trị sai engine báo ở đúng ô, nhập lại là chạy', async () => {
    const t = await open();
    await runButton();
    await type(() => yamlOf(agent('viet'), 'params:\n  ma: {"type":"integer","required":true}\n  kieu: {"type":"enum","values":["a","b"],"default":"a"}\n'));
    const box = await screen.findByRole('textbox', { name: /^ma/ });
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'kieu' }).value).toBe('a');
    expect(screen.queryByRole('switch', { name: 'Làm nhanh' })).toBeNull();
    await t.user.click(await runButton());
    await ended('Chưa chạy thử được, có lựa chọn chưa đúng: ma.');
    expect(box.getAttribute('aria-invalid')).toBe('true');
    await t.user.type(box, '12');
    expect(box.getAttribute('aria-invalid')).toBe('false');
    await t.user.click(await runButton());
    await ended(/Chạy tới hết/);
    expect(t.runs().at(-1)?.scenario?.params).toEqual({ ma: '12' });
  });

  it('F05 R7, R11: lỗi do kiểm theo project không chặn chạy thử; khung không hỏi engine thêm lần nào cho cùng chữ', async () => {
    const t = await open({ yaml: yamlOf('  - id: test\n    uses: check\n    with: { checks: [khong-co] }\n') });
    await screen.findByRole('button', { name: '1 lỗi' });
    const asked = t.engine.calls.filter((c) => c.name === 'workflow.validate').length;
    await t.user.click(await runButton());
    await ended(/Chạy tới hết/);
    expect(path()).toBe('test✓');
    expect(t.engine.calls.filter((c) => c.name === 'workflow.validate')).toHaveLength(asked);
    expect(t.engine.calls.filter((c) => c.name === 'workflow.validate').every((c) => (c.input as ApiInput<'workflow.validate'>).projectId === FAKE_PROJECT_IDS.webShop)).toBe(true);
  });

  it('F05 R7: workflow còn lỗi → nói rõ dòng và lỗi, giữ các ô đang chọn; sửa xong chạy được', async () => {
    const t = await open();
    await choose(t.user, 'Bước sua trượt mấy lần', 'trượt 1 lần đầu');
    await type((now) => `${now}hong: [\n`);
    await ended('Workflow còn lỗi nên chưa chạy thử được. Sửa lỗi rồi thử lại.');
    expect(panel().textContent).toMatch(/Dòng \d+: YAML viết chưa đúng/);
    const run = await runButton();
    expect(run.getAttribute('aria-disabled')).toBe('true');
    await t.user.click(run);
    expect(t.runs()).toEqual([]);
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Bước sua trượt mấy lần' }).value).toBe('1');
    await type((now) => now.replace('hong: [\n', ''));
    await waitFor(async () => expect((await runButton()).getAttribute('aria-disabled')).toBe('false'));
  });

  it('F05 R7: engine trả workflow_invalid lúc chạy → hiện câu của engine; lỗi khác hiện mã', async () => {
    let error = apiError('validation_failed', 'Workflow còn lỗi (dòng 7): thiếu prompt', { reason: 'workflow_invalid' });
    const t = await open({ over: { 'workflow.dryRun': () => { throw new ApiFailure(error); } } });
    await t.user.click(await runButton());
    await ended('Chưa chạy thử được: workflow còn lỗi.');
    expect(within(panel()).getByRole('alert').textContent).toContain('dòng 7');
    error = apiError('internal', 'x');
    await t.user.click(await runButton());
    await ended('Không chạy thử được (mã internal). Bấm Chạy để thử lại.');
  });

  it('F05 R7: không đọc được các bước → báo lỗi và Thử lại', async () => {
    let broken = true;
    const real = createFakeWorkflows().handlers['workflow.validate'];
    const t = await open({ over: { 'workflow.validate': (i) => { if (broken) throw new ApiFailure(apiError('internal', 'x')); return real(i); } } });
    await ended(/Không đọc được các bước của workflow \(internal\)/);
    broken = false;
    await t.user.click(within(panel()).getByRole('button', { name: 'Thử lại' }));
    await runButton();
  });
});

describe('Kết quả cũ và câu trả lời về muộn (F05 R7)', () => {
  it('AC-05-05: sửa kịch bản hay sửa chữ sau khi chạy → kết quả ghi rõ là của lần trước; trả lại như cũ thì hết', async () => {
    const t = await open();
    await t.user.click(await runButton());
    await ended(/Chạy tới hết/);
    const old = /Kết quả của lần chạy trước/;
    expect(screen.queryByText(old)).toBeNull();
    await choose(t.user, 'Bước viet trượt mấy lần', 'trượt 1 lần đầu');
    expect(screen.getByText(old)).toBeTruthy();
    await choose(t.user, 'Bước viet trượt mấy lần', 'không trượt');
    expect(screen.queryByText(old)).toBeNull();
    await type((now) => `${now}# thêm\n`);
    expect(screen.getByText(old)).toBeTruthy();
    await t.user.click(await runButton());
    await waitFor(() => expect(screen.queryByText(old)).toBeNull());
  });

  it('AC-05-05: sửa trong lúc chờ → câu trả lời về muộn bị bỏ; lần chạy mới thắng dù lần cũ về sau', async () => {
    const h = held();
    const t = await open({ over: { 'workflow.dryRun': h.handler } });
    const run = await runButton();
    await t.user.click(run);
    await ended('Đang chạy thử…');
    expect(document.activeElement).toBe(run);
    await t.user.click(run);
    expect(h.waiting).toHaveLength(1);
    await choose(t.user, 'Bước viet trượt mấy lần', 'trượt 1 lần đầu');
    await ended(/kết quả đó đã bị bỏ/);
    await t.user.click(run);
    await h.answer(1, 'viet');
    await waitFor(() => expect(path()).toBe('viet✓'));
    await h.answer(0, 'loai');
    expect(path()).toBe('viet✓');

    await t.user.click(run);
    await choose(t.user, 'Bước viet trượt mấy lần', 'không trượt');
    await h.answer(2, 'sua');
    expect(path()).toBe('viet✓');
    expect(screen.getByText(/Kết quả của lần chạy trước/)).toBeTruthy();
  });

  it('AC-05-05: sửa chữ trong lúc chờ → câu trả lời hay lỗi về muộn không hiện, kể cả khi trả chữ lại như cũ', async () => {
    const h = held();
    const t = await open({ over: { 'workflow.dryRun': h.handler } });
    for (const [i, late] of [() => h.answer(0, 'loai'), () => act(async () => h.waiting[1]?.reject(new ApiFailure(apiError('internal', 'x'))))].entries()) {
      await t.user.click(await runButton());
      await waitFor(() => expect(h.waiting).toHaveLength(i + 1));
      await type((now) => `${now}# sửa\n`);
      await ended(/kết quả đó đã bị bỏ/);
      await late();
      await type((now) => now.replace('# sửa\n', ''));
      await waitFor(() => expect(t.runs()[i]?.yaml).toBe(TWO_WAYS));
      expect(screen.queryByRole('table', { name: 'Các bước đã đi qua' })).toBeNull();
      expect(within(panel()).queryByRole('alert')).toBeNull();
    }
  });

  it('AC-05-05: vòng dài bị cắt ở 500 lượt → nói rõ chưa kết thúc; trình tự cuộn được bằng bàn phím', async () => {
    const ids = Array.from({ length: 10 }, (_, i) => `t${i}`);
    const checks = ids.map((id) => `  - id: ${id}\n    uses: check\n    with: { checks: [unit] }\n    on_fail: { goto: code, max_attempts: 20, feedback: findings }\n`).join('');
    const t = await open({ yaml: yamlOf(agent('code') + checks) });
    for (const id of ids) await choose(t.user, `Bước ${id} trượt mấy lần`, 'trượt 20 lần đầu');
    await t.user.click(await runButton());
    await ended(/Đã ngừng sau 500 lượt bước\. Workflow chưa kết thúc/);
    expect(document.querySelectorAll('.wf-dry-scroll tbody tr')).toHaveLength(500);
    expect(screen.getByRole('region', { name: 'Các bước đã đi qua' }).tabIndex).toBe(0);
  }, 20_000);

  it('F05 R7: Đặt lại bỏ mọi lựa chọn; bấm nút lần nữa thì đóng khung', async () => {
    const t = await open();
    await choose(t.user, 'Bước viet trượt mấy lần', 'trượt 3 lần đầu');
    await t.user.click(within(panel()).getByRole('button', { name: 'Đặt lại' }));
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Bước viet trượt mấy lần' }).value).toBe('0');
    const toggle = screen.getByRole('button', { name: 'Chạy thử' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await t.user.click(toggle);
    expect(screen.queryByRole('region', { name: 'Chạy thử workflow' })).toBeNull();
    expect(document.activeElement).toBe(toggle);
  });

  it.each([
    ['vi', 'Chạy', /^Dừng ở bước ra-soat: kẹt: reviewer báo lại đúng các lỗi của vòng trước\.$/],
    ['ja', '実行', /行き詰まり: レビュアーが前回と同じ指摘を繰り返しました/],
  ] as const)('F07 R6, T-05-35: dừng vì kẹt → nói bằng câu, không hiện mã `stuck` (%s)', async (lng, run, text) => {
    const stuck: ApiOutput<'workflow.dryRun'> = { runs: [{ stepId: 'ra-soat', attempt: 2, result: 'failed' }], end: { state: 'failed', reason: 'stuck' } };
    const t = await open({ lng, over: { 'workflow.dryRun': () => stuck } });
    await t.user.click(await screen.findByRole('button', { name: run }));
    await screen.findByText(text);
    expect(document.querySelector('.wf-dry-end')?.textContent).not.toContain('stuck');
  });

  it('F05 R7: giao diện tiếng Nhật', async () => {
    const t = await open({ lng: 'ja' });
    await t.user.click(await screen.findByRole('button', { name: '実行' }));
    await screen.findByText('ワークフローの最後まで進みました（延べ 3 ステップ）。');
  });
});
