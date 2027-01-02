// @vitest-environment jsdom
// Một nút tới lúc lưu (F04 R12, F05 R12; AC-04-18, AC-05-23), trong khung F16 thật với engine giả: soạn, AI hỏi lại, bản nháp, xem, mở, lưu.
import { kitListMessage, splitDraftMessage, WORKFLOW_FENCE, WORKFLOW_KIT_FENCE, type ApiInput, type TranscriptEntry, type WorkflowKitState } from '@aidev/contracts';
import { EditorView } from '@codemirror/view';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { installDomStubs, preloadEditor, renderShellApp } from '../../../../test/shell/helpers.tsx';
import { createFakeNewSession } from '../../../dialogs/new-session/fake.ts';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { createFakeProjects, defaultFakeProjects, FAKE_PROJECT_IDS } from '../../projects/fake.ts';
import { FAKE_CHECKS } from '../../projects/fake-checks.ts';
import { fakeProjectConfig } from '../../projects/fake-config.ts';
import { createFakeRoles } from '../../projects/fake-roles.ts';
import { fakeSession } from '../../sessions/fake/sessions.ts';
import { fakeId, registerFakeTranscript } from '../../sessions/fake/transcript.ts';
import { installFakeLayout } from '../../sessions/test-utils.tsx';
import { createFakeSettings, defaultFakeSettings } from '../../settings/fake.ts';
import type { FakeMine } from '../fake-mine.ts';
import { createFakeWorkflows } from '../fake.ts';
import { fixText } from './useChatDraft.tsx';

beforeAll(preloadEditor, 20_000);
beforeAll(() => {
  installDomStubs();
  installFakeLayout();
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
});
afterEach(cleanup);

const YAML = 'schema: aidev/workflow@1\nid: sua-loi-kho\ntitle: Sửa lỗi kho\nsteps:\n  - id: code\n    uses: agent\n    with: { role: implementer, profile: workspace-write, prompt_file: prompts/code.md }\n  - id: kiem\n    uses: check\n    with: { checks: [unit] }\n';
const REPLY = `Đây là bản nháp.\n\n\`\`\`${WORKFLOW_FENCE}\n${JSON.stringify({ yaml: YAML, prompts: [{ path: 'prompts/code.md', text: 'Sửa đúng một lỗi.' }], why: [{ step: 'code', reason: 'Sửa trước rồi mới kiểm.' }], map: [], missing: [] })}\n\`\`\``;

async function open(mine: FakeMine[] = [], kit?: WorkflowKitState['items']) {
  const chat = { ...fakeSession({ chat: true, state: 'waiting', waitingFor: 'input' }), projectId: FAKE_PROJECT_IDS.webShop };
  const base = defaultFakeSettings();
  const settings = createFakeSettings({ ...base, ui: { ...base.ui, lastScreen: 'sessions', selectedProjectId: FAKE_PROJECT_IDS.webShop, sessions: { view: 'session', openSessionId: chat.id } } });
  const flows = createFakeWorkflows({ mine, kitStates: kit?.length ? [{ ref: { sessionId: chat.id, stepRunId: fakeId(1, '01S'), turn: 1 }, items: kit, changed: [] }] : [] });
  const projects = createFakeProjects(defaultFakeProjects());
  const engine = createFakeEngine({
    handlers: {
      ...projects.handlers, ...createFakeNewSession().handlers, ...settings.handlers, ...createFakeRoles({ settings: settings.current, projects: projects.list }).handlers, ...flows.handlers,
      'project.checks': () => FAKE_CHECKS, 'project.config': () => fakeProjectConfig(), 'session.get': () => chat,
    },
  });
  const entries: TranscriptEntry[] = [];
  registerFakeTranscript(engine, new Map([[chat.id, entries]]));
  const reply = (text: string) => {
    const e: TranscriptEntry = { id: `e:${String(entries.length).padStart(8, '0')}`, stepRunId: fakeId(1, '01S'), turn: entries.length + 1, ts: 1, item: { type: 'text', text } };
    entries.push(e);
    return e;
  };
  const replies = ['Bạn muốn dừng chờ duyệt ở bước nào?', REPLY];
  engine.handle('input.submit', (input) => {
    const text = 'text' in input ? input.text : '';
    const turn = entries.length / 2 + 1;
    const answer = replies.shift() ?? '';
    const items = [{ type: 'user' as const, text }, { type: 'text' as const, text: answer }];
    const added = items.map((item, i): TranscriptEntry => ({ id: `e:${String(turn * 2 + i).padStart(8, '0')}`, stepRunId: fakeId(1, '01S'), turn, ts: turn, item }));
    entries.push(...added);
    setTimeout(() => act(() => engine.emit(`session:${chat.id}`, [{ type: 'transcript', entries: added }])));
    return { session: chat };
  });
  const app = await renderShellApp('vi', { engine });
  return { engine, flows, app, chat, reply };
}
const button = (name: string | RegExp) => screen.findByRole<HTMLButtonElement>('button', { name }, { timeout: 5000 });

describe('từ một nút tới lúc lưu', () => {
  it('AC-04-18, AC-05-23: soạn, AI hỏi lại, trả lời, xem bản nháp, mở trong ô soạn, xác nhận rồi lưu', async () => {
    const { engine, flows } = await open();
    const input = await screen.findByRole('textbox', { name: 'Tin nhắn' }, { timeout: 5000 });
    fireEvent.change(input, { target: { value: 'soạn quy trình sửa lỗi kho' } });
    fireEvent.click(await button('Soạn workflow'));
    await screen.findByText('Bạn muốn dừng chờ duyệt ở bước nào?', {}, { timeout: 5000 });
    expect(screen.queryByRole('button', { name: 'Xem bản nháp' })).toBeNull();
    // Trả lời câu hỏi bằng "Gửi" thường, bản nháp vẫn đọc được.
    fireEvent.change(input, { target: { value: 'không cần duyệt' } });
    fireEvent.click(await button('Gửi'));
    fireEvent.click(await button('Xem bản nháp'));
    await screen.findByText(/^Chạy tới hết workflow/, {}, { timeout: 5000 });
    expect(screen.getByText('Sửa trước rồi mới kiểm.')).toBeTruthy();
    const sent = engine.calls.filter((c) => c.name === 'input.submit').map((c) => splitDraftMessage((c.input as { text: string }).text)?.kind);
    expect(sent).toEqual(['workflow-draft', undefined]);

    // Quay lại chat thì chữ và chỗ đọc còn nguyên, focus về nút vừa bấm.
    fireEvent.click(await button('Quay lại chat'));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Xem bản nháp'));
    fireEvent.click(await button('Xem bản nháp'));
    const go = await button('Mở trong ô soạn');
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);

    const saved = () => engine.calls.filter((c) => c.name === 'workflow.save').map((c) => c.input as ApiInput<'workflow.save'>);
    fireEvent.click(await button('Lưu'));
    const dialog = await screen.findByRole('alertdialog', { name: 'Xác nhận và lưu workflow này?' });
    expect((await within(dialog).findByRole('region', { name: 'Workflow này được phép' })).textContent).toContain('Sửa file trong worktree, ở bước: code');
    expect(within(dialog).getByRole('region', { name: 'prompts/sua-loi-kho/code.md' }).textContent).toContain('Sửa đúng một lỗi.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Chưa lưu' }));
    expect(saved()).toEqual([]);
    fireEvent.click(await button('Lưu'));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Đã đọc, lưu' }));
    await waitFor(() => expect(flows.mine.trustInfo('sua-loi-kho').state).toBe('trusted'));
    expect(saved()).toMatchObject([{ expectedHash: null, prompts: [{ path: 'prompts/sua-loi-kho/code.md' }] }]);
    await act(async () => Promise.resolve());
  }, 30_000);

  it.each([
    ['id chưa ai dùng', [], 'sua-loi-kho'],
    ['id đã có nên app đổi tên', [{ yaml: YAML, prompts: [{ path: 'prompts/code.md', text: 'Cũ.' }] }], 'sua-loi-kho-2'],
  ])('AC-05-32: lưu bản nháp soạn từ danh sách của kit (%s) → mục đó thành đã lưu, mục khác giữ nguyên', async (_n, mine, savedAs) => {
    const { engine } = await open(mine, [{ id: 'sua-loi-kho', state: 'draft' }, { id: 'khac', state: 'todo' }]);
    const input = await screen.findByRole('textbox', { name: 'Tin nhắn' }, { timeout: 5000 });
    fireEvent.change(input, { target: { value: 'soạn' } });
    fireEvent.click(await button('Soạn workflow'));
    await screen.findByText('Bạn muốn dừng chờ duyệt ở bước nào?', {}, { timeout: 5000 });
    fireEvent.change(input, { target: { value: 'không' } });
    fireEvent.click(await button('Gửi'));
    fireEvent.click(await button('Xem bản nháp'));
    const go = await button('Mở trong ô soạn');
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);
    fireEvent.click(await button('Lưu'));
    const marks = () => engine.calls.filter((c) => c.name === 'workflow.kitMark').map((c) => (c.input as ApiInput<'workflow.kitMark'>).item);
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Đã đọc, lưu' }));
    await waitFor(() => expect(marks()).toEqual([{ id: 'sua-loi-kho', state: 'saved', savedAs }]));
    await act(async () => Promise.resolve());
  }, 30_000);

  it('AC-05-32: bấm "Soạn" ở một mục, AI hỏi lại rồi đặt `id` khác → lưu xong thì đúng mục đã bấm thành đã lưu', async () => {
    const { engine, reply } = await open([], []);
    const path = '.claude/commands/sua.md';
    engine.handle('workflow.repoSources', () => ({ configSha: 'c'.repeat(40), files: [{ path, kind: 'command' as const, name: 'sua', bytes: 10 }], left: 0 }));
    engine.handle('workflow.repoOutline', () => ({ configSha: 'c'.repeat(40), hooks: [], missing: [], files: [{ path, kind: 'command' as const, name: 'sua', bytes: 10, headings: [], uses: [], moreHeadings: 0, moreUses: 0 }] }));
    const item = (id: string) => ({ id, title: `Mục ${id}`, does: 'Sửa.', files: [path], after: [], fit: 'fit', reason: 'Đủ.' });
    reply('').item = { type: 'user', text: kitListMessage({ text: 'Đọc kit', kit: { from: 'repo', files: [] }, workflows: [] }).text };
    reply(`\`\`\`${WORKFLOW_KIT_FENCE}\n${JSON.stringify({ workflows: [item('kho'), item('khac')] })}\n\`\`\``);
    const input = await screen.findByRole('textbox', { name: 'Tin nhắn' }, { timeout: 5000 });
    const draft = await button('Soạn Mục kho');
    await waitFor(() => expect(draft.disabled).toBe(false));
    fireEvent.click(draft);
    await screen.findByText('Bạn muốn dừng chờ duyệt ở bước nào?', {}, { timeout: 5000 });
    fireEvent.change(input, { target: { value: 'không' } });
    fireEvent.click(await button('Gửi'));
    fireEvent.click(await button('Xem bản nháp'));
    const go = await button('Mở trong ô soạn');
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);
    fireEvent.click(await button('Lưu'));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Đã đọc, lưu' }));
    const marks = () => engine.calls.filter((c) => c.name === 'workflow.kitMark').map((c) => (c.input as ApiInput<'workflow.kitMark'>).item);
    await waitFor(() => expect(marks()).toEqual([{ id: 'kho', state: 'draft' }, { id: 'kho', state: 'saved', savedAs: 'sua-loi-kho' }]));
    await act(async () => Promise.resolve());
  }, 30_000);

  it('F05 R12, F16 R12: cửa sổ riêng của session gửi chỗ của khối, cửa sổ làm việc tự đọc lại rồi mở trong ô soạn; lượt không có khối thì báo', async () => {
    let emit: (t: unknown) => void = () => undefined;
    (globalThis as { aidev?: unknown }).aidev = { window: { focusMain: () => undefined, onNavigate: (cb: typeof emit) => ((emit = cb), () => undefined) } };
    try {
      const { chat, reply, engine } = await open();
      const at = [reply('chào'), reply(REPLY)];
      const target = (i: number) => ({ screen: 'workflows', location: chat.id, projectId: FAKE_PROJECT_IDS.webShop, target: { kind: 'draft', id: `${at[i]?.stepRunId}-${at[i]?.turn}` } });
      act(() => emit(target(0)));
      await screen.findByText(/^Không mở được trong ô soạn/, {}, { timeout: 5000 });
      act(() => emit(target(1)));
      expect((await button('Lưu')).disabled).toBe(false);
      expect(await screen.findByRole('article', { name: 'Sửa lỗi kho' })).toBeTruthy();
      expect(screen.queryByText(/^Không mở được trong ô soạn/)).toBeNull();
      expect(engine.calls.some((c) => c.name === 'workflow.save')).toBe(false);
    } finally {
      delete (globalThis as { aidev?: unknown }).aidev;
    }
  }, 30_000);

  it('AC-05-34, F16 R12: cửa sổ riêng gửi kèm mã của bản đã so thì cửa sổ làm việc mở thành bản sửa của chính workflow đó; file đã đổi thì báo', async () => {
    let emit: (t: unknown) => void = () => undefined;
    (globalThis as { aidev?: unknown }).aidev = { window: { focusMain: () => undefined, onNavigate: (cb: typeof emit) => ((emit = cb), () => undefined) } };
    try {
      const { chat, reply, engine, flows } = await open([{ yaml: YAML.replace('id: code', 'id: viet'), prompts: [{ path: 'prompts/code.md', text: 'Sửa đúng một lỗi.' }] }]);
      const at = reply(REPLY);
      const target = (hash: string) => ({ screen: 'workflows', location: chat.id, projectId: FAKE_PROJECT_IDS.webShop, target: { kind: 'draft', id: `${at.stepRunId}-${at.turn}-${hash.slice(0, 16)}` } });
      act(() => emit(target('0'.repeat(16))));
      await screen.findByText(/^Bản đang lưu vừa đổi/, {}, { timeout: 5000 });
      act(() => emit(target(flows.mine.source('sua-loi-kho').hash)));
      expect((await button('Lưu')).disabled).toBe(false);
      expect(await screen.findByRole('article', { name: 'Sửa lỗi kho' })).toBeTruthy();
      expect(screen.queryByText(/^Bản đang lưu vừa đổi/)).toBeNull();
      expect(engine.calls.some((c) => c.name === 'workflow.save')).toBe(false);
    } finally {
      delete (globalThis as { aidev?: unknown }).aidev;
    }
  }, 30_000);

  it('F05 R12: "Nhờ AI soạn" ở màn Workflows mở hộp Session mới với chat của project', async () => {
    await open();
    fireEvent.click(await button('Workflows'));
    fireEvent.click(await button('Nhờ AI soạn'));
    const dialog = await screen.findByRole('dialog', { name: 'Session mới' }, { timeout: 5000 });
    expect((await within(dialog).findByRole<HTMLInputElement>('radio', { name: /Chat/ })).checked).toBe(true);
  }, 30_000);

  it('AC-05-34: "Nhờ AI sửa" ở workflow đã lưu mở chat mới của project, đính kèm sẵn workflow và prompt; đang sửa dở thì chưa nhờ được', async () => {
    const { engine } = await open([{ yaml: YAML, prompts: [{ path: 'prompts/code.md', text: 'Sửa đúng một lỗi.' }] }]);
    const added: ApiInput<'attachment.add'>[] = [];
    engine.handle('attachment.add', (input) => {
      added.push(input);
      return { attachment: { id: fakeId(9, '01F'), name: input.name, bytes: input.data.length, kind: 'text', mediaType: 'text/plain', chars: input.data.length, masked: 0, encoding: 'utf-8' } };
    });
    fireEvent.click(await button('Workflows'));
    fireEvent.click(await button(/^Sửa lỗi kho/));
    // Đang sửa dở: AI chỉ thấy bản đang lưu, nên chưa nhờ được và nói rõ vì sao.
    const ask = await button('Nhờ AI sửa');
    const view = await waitFor(() => EditorView.findFromDOM(document.querySelector('.wf-editor .code-editor')?.shadowRoot?.querySelector('.cm-editor') as HTMLElement) as EditorView);
    act(() => view.dispatch({ changes: { from: 0, insert: '# dở\n' } }));
    expect([ask.disabled, document.getElementById(ask.getAttribute('aria-describedby') ?? '')?.textContent]).toEqual([true, 'Lưu hoặc bỏ phần đang sửa rồi mới nhờ AI sửa được.']);
    act(() => view.dispatch({ changes: { from: 0, to: 5 } }));
    expect(ask.disabled).toBe(false);
    fireEvent.click(ask);
    const dialog = await screen.findByRole('dialog', { name: 'Session mới' }, { timeout: 5000 });
    expect((await within(dialog).findByRole<HTMLInputElement>('radio', { name: /Chat/ })).checked).toBe(true);
    expect(await within(dialog).findByText(/^workflow-sua-loi-kho-[0-9a-f]{8}\.txt$/)).toBeTruthy();
    await waitFor(() => expect(added).toHaveLength(1));
    expect(new TextDecoder().decode(added[0]?.data)).toContain(`${YAML}\n===== prompts/code.md =====\nSửa đúng một lỗi.`);
    expect(engine.calls.some((c) => c.name === 'session.create')).toBe(false);
  }, 30_000);

  it('F04 R12: tin nhờ sửa bỏ bớt lỗi cuối cho vừa một tin, còn một lỗi quá dài thì cắt', () => {
    const left = (max: number) => (text: string) => max - text.length;
    expect(fixText('Sửa:', ['một', 'hai'], left(100))).toBe('Sửa:\n- một\n- hai');
    expect(fixText('Sửa:', ['một', 'hai'], left(12))).toBe('Sửa:\n- một');
    expect(fixText('Sửa:', ['dài quá'], left(8))).toBe('Sửa:\n- d');
  });
});
