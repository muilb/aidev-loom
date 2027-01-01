// @vitest-environment jsdom
// T-05-54: nhờ AI đọc kit trong chat (F05 R14; AC-05-30, AC-05-31, AC-05-33): hộp chọn kit, danh sách trong câu trả lời, soạn từng mục.
import { ApiFailure, apiError, type ApiInput, type ApiOutput, type Attachment, type Id, kitListMessage, type RepoSource, splitDraftMessage, type TranscriptEntry, WORKFLOW_KIT_FENCE, type WorkflowKitState, type WorkflowSummary, workflowJsonSchemas } from '@aidev/contracts';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { FAKE_IMPLEMENT_WORKFLOW } from '../../../dialogs/new-session/fake.ts';
import { FAKE_CHECKS } from '../../projects/fake-checks.ts';
import { fakeProjectConfig } from '../../projects/fake-config.ts';
import { fakeSession } from '../../sessions/fake/sessions.ts';
import { fakeId, registerFakeTranscript } from '../../sessions/fake/transcript.ts';
import { ChatPane } from '../../sessions/chat/ChatView.tsx';
import { installFakeLayout, renderWithEngine } from '../../sessions/test-utils.tsx';
import { createFakeSettings } from '../../settings/fake.ts';
import { createFakeKitStates } from '../fake-kit-state.ts';
import { groupByFolder } from './kit-groups.ts';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const PROJECT = '01J00000000000000000000PRJ';
const session = { ...fakeSession({ chat: true, state: 'waiting', waitingFor: 'input' }), projectId: PROJECT as Id | null };
const source = (path: string, kind: RepoSource['kind'] = 'doc'): RepoSource => ({ path, kind, bytes: 2_000, ...(kind === 'doc' ? {} : { name: path.replace(/^.*\/|\.md$/g, '') }) });
const REPO = [source('.claude/commands/lap-plan.md', 'command'), source('.claude/commands/ra-mat.md', 'command'), source('docs/kiem-kho.md')];
const entry = (id: string, over: object = {}) => ({ id, title: `Bản ${id}`, does: `Làm việc ${id}.`, files: ['.claude/commands/lap-plan.md'], after: [], fit: 'fit', reason: 'Đủ bước.', ...over });
const LIST = [entry('a1'), entry('b1', { files: ['.claude/commands/ra-mat.md'], after: ['a1'], fit: 'partial', reason: 'Phải tự gửi mail.' }), entry('c1', { files: ['docs/kiem-kho.md'], fit: 'none', reason: 'Checklist hằng tháng.' })];
const reply = (workflows: unknown[]) => `Có ${workflows.length} workflow.\n\n\`\`\`${WORKFLOW_KIT_FENCE}\n${JSON.stringify({ workflows })}\n\`\`\``;
const ask = kitListMessage({ text: 'Đọc kit này', kit: { from: 'repo', files: [] }, workflows: [] }).text;
const talk = (...turns: [user: string, reply: string][]): TranscriptEntry[] =>
  turns.flatMap(([user, text], i) => [{ type: 'user' as const, text: user }, { type: 'text' as const, text }].map((item, j) => ({ id: `e:${String(i * 2 + j + 1).padStart(8, '0')}`, stepRunId: fakeId(1, '01S'), turn: i + 1, ts: i, item })));

const mine = (id: string): WorkflowSummary => ({ ...FAKE_IMPLEMENT_WORKFLOW, id, source: 'user' });

function setup({ entries = [], repo = REPO, projectId = PROJECT, over = {}, saved = ['m1', 'm3', 'm5', 'ten-khac'], kits = createFakeKitStates() }: { /** Workflow đang có trong thư mục của người dùng. */ saved?: string[]; kits?: ReturnType<typeof createFakeKitStates>; entries?: TranscriptEntry[]; repo?: RepoSource[]; projectId?: Id | null; over?: Partial<typeof session> } = {}) {
  const engine = createFakeEngine();
  engine.handle('session.get', () => ({ ...session, ...over, projectId }));
  engine.handle('workflow.list', () => ({ items: saved.map(mine) }));
  engine.handle('workflow.schema', () => workflowJsonSchemas());
  engine.handle('input.submit', () => ({ session }));
  engine.handle('settings.get', createFakeSettings().handlers['settings.get']);
  engine.handle('project.checks', () => FAKE_CHECKS);
  engine.handle('project.config', () => fakeProjectConfig());
  engine.handle('roles.list', () => ({ items: [], errors: [] }));
  engine.handle('workflow.repoSources', (): ApiOutput<'workflow.repoSources'> => ({ configSha: 'c'.repeat(40), files: repo, left: 0 }));
  engine.handle('workflow.repoOutline', ({ paths }: ApiInput<'workflow.repoOutline'>): ApiOutput<'workflow.repoOutline'> => ({
    configSha: 'c'.repeat(40), hooks: [], missing: paths.filter((p) => !repo.some((f) => f.path === p)),
    files: repo.filter((f) => paths.includes(f.path)).map((f) => ({ ...f, headings: [], uses: [], moreHeadings: 0, moreUses: 0 })),
  }));
  const states = kits.handlers;
  engine.handle('workflow.kitStates', states['workflow.kitStates']);
  engine.handle('workflow.kitStart', states['workflow.kitStart']);
  engine.handle('workflow.kitMark', states['workflow.kitMark']);
  engine.handle('workflow.kitContinue', states['workflow.kitContinue']);
  let n = 0;
  engine.handle('attachment.add', ({ name, data }: ApiInput<'attachment.add'>): ApiOutput<'attachment.add'> => {
    const attachment: Attachment = { id: fakeId(++n, '01T'), name, bytes: data.byteLength, kind: 'text', mediaType: 'text/plain', chars: data.byteLength, masked: 0, encoding: 'utf-8' };
    return { attachment };
  });
  engine.handle('attachment.remove', () => ({ ok: true }));
  registerFakeTranscript(engine, new Map([[session.id, entries]]));
  return renderWithEngine(<ChatPane sessionId={session.id} />, { engine });
}
type Engine = ReturnType<typeof setup>['engine'];
const sent = (engine: Engine) => engine.calls.filter((c) => c.name === 'input.submit').map((c) => c.input as Extract<ApiInput<'input.submit'>, { text: string }>);
const button = (name: string | RegExp) => screen.findByRole<HTMLButtonElement>('button', { name });
async function openDialog(): Promise<HTMLElement> {
  fireEvent.click(await button('Nhờ AI đọc kit…'));
  return screen.findByRole('dialog', { name: 'Nhờ AI đọc kit' }, { timeout: 5_000 });
}
const submit = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Gửi cho AI' });

const files = (n: number, chars = 10) => Array.from({ length: n }, (_, i) => new File(['x'.repeat(chars)], `kit-${i}.md`, { type: 'text/markdown' }));
async function attach(list: File[]): Promise<HTMLElement> {
  const dialog = await openDialog();
  fireEvent.click(within(dialog).getByRole('radio', { name: 'Ngoài repo' }));
  const input = dialog.querySelector<HTMLInputElement>('input[type=file]');
  if (!input) throw new Error('không có ô chọn file');
  fireEvent.change(input, { target: { files: list } });
  return dialog;
}

describe('hộp "Nhờ AI đọc kit" (T-05-54)', () => {
  it('nhóm theo thư mục, giữ thứ tự engine trả về; mọi skill chung một nhóm, file ở gốc repo nằm nhóm riêng', () => {
    expect(groupByFolder([...REPO, source('.claude/skills/a/SKILL.md', 'skill'), source('.claude/skills/b/SKILL.md', 'skill'), source('README.md')]).map((g) => [g.dir, g.files.length])).toEqual([['.claude/commands', 2], ['docs', 1], ['.claude/skills', 2], ['', 1]]);
  });

  it('AC-05-30: chọn sẵn phần trong `.claude`; gửi thì hội thoại hiện câu ngắn kèm nhãn, phần kèm kể đúng các file đã chọn', async () => {
    const { engine } = setup();
    const dialog = await openDialog();
    await within(dialog).findByText('Đã chọn 2 file.');
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'docs' }));
    within(dialog).getByText('Đã chọn 3 file.');
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'ra-mat.md' }));
    fireEvent.click(submit());
    await waitFor(() => expect(sent(engine)).toHaveLength(1));
    const got = splitDraftMessage(sent(engine)[0]?.text ?? '');
    expect([got?.kind, got?.text]).toEqual(['workflow-kit', 'Đọc kit này (2 file) rồi đề xuất các workflow nên có.']);
    expect(got?.attachment).toContain('<data source="kit">\n.claude/commands/lap-plan.md: command lap-plan, 2 KB\ndocs/kiem-kho.md: doc, 2 KB\n</data>');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('AC-05-31: 61 file → hiện số file và các thư mục, chưa gửi gì; bỏ một thư mục còn 60 thì gửi được', async () => {
    const repo = [...Array.from({ length: 60 }, (_, i) => source(`.claude/commands/lenh-${i}.md`, 'command')), source('.claude/skills/mau/SKILL.md', 'skill')];
    const { engine } = setup({ repo });
    const dialog = await openDialog();
    await within(dialog).findByText('Đã chọn 61 file, tối đa 60. Hãy bỏ bớt thư mục hoặc file.');
    expect(within(dialog).getAllByRole('checkbox', { name: /^\.claude/ })).toHaveLength(2);
    expect(submit().disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: '.claude/skills' }));
    within(dialog).getByText('Đã chọn 60 file.');
    expect([submit().disabled, sent(engine).length]).toEqual([false, 0]);
    fireEvent.click(submit());
    await waitFor(() => expect(sent(engine)).toHaveLength(1));
    expect(sent(engine)[0]?.text.match(/: command lenh-/g)).toHaveLength(60);
  });

  it('AC-05-31: file vừa biến mất khỏi repo → không gửi, nói rõ và đọc lại danh sách', async () => {
    const { engine } = setup();
    const dialog = await openDialog();
    await within(dialog).findByText('Đã chọn 2 file.');
    engine.handle('workflow.repoSources', () => ({ configSha: 'd'.repeat(40), files: REPO.slice(1), left: 0 }));
    engine.handle('workflow.repoOutline', () => ({ configSha: 'd'.repeat(40), files: [], missing: ['.claude/commands/lap-plan.md'], hooks: [] }));
    fireEvent.click(submit());
    await within(dialog).findByText(/^Chưa gửi gì: file trong repo vừa đổi/);
    await within(dialog).findByText('Đã chọn 1 file.');
    expect(sent(engine)).toEqual([]);
  });

  it.each([
    ['6 file', files(6), /6 file chữ/],
    ['hơn 60 000 ký tự', files(2, 30_001), /60\.002 ký tự/],
    ['11 file một lần', files(11), /10/],
  ])('AC-05-33: kit ngoài repo có %s → chưa gửi gì, nói rõ vượt mức nào và gợi ý đưa vào repo', async (_, list, why) => {
    const { engine } = setup();
    const dialog = await attach(list);
    expect((await within(dialog).findByRole('alert')).textContent).toMatch(why);
    within(dialog).getByText('Kit lớn hơn thì commit vào repo, rồi chọn "Trong repo".');
    expect([submit().disabled, sent(engine).length]).toEqual([true, 0]);
  });

  it('AC-05-33: vừa giới hạn → gửi kèm các file; đóng hộp mà chưa gửi thì bỏ bản nháp', async () => {
    const { engine } = setup();
    await attach(files(2));
    await waitFor(() => expect(submit().disabled).toBe(false));
    fireEvent.click(submit());
    await waitFor(() => expect(sent(engine)).toHaveLength(1));
    expect(sent(engine)[0]?.attachments).toHaveLength(2);
    expect(splitDraftMessage(sent(engine)[0]?.text ?? '')?.attachment).toContain('<data source="kit">\nkit-0.md\nkit-1.md\n</data>');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await attach(files(1));
    await waitFor(() => expect(submit().disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Huỷ' }));
    await waitFor(() => expect(engine.calls.filter((c) => c.name === 'attachment.remove').map((c) => c.input)).toEqual([{ id: fakeId(3, '01T') }]));
  });

  it('F05 R14: chat không có project thì không có nút', async () => {
    setup({ projectId: null });
    await button('Chạy workflow…');
    expect(screen.queryByRole('button', { name: 'Nhờ AI đọc kit…' })).toBeNull();
  });
});

describe('danh sách workflow của kit trong hội thoại (T-05-54)', () => {
  it('AC-05-30: ba mục; chọn mục 2 → đúng một tin "Soạn workflow" có file của mục đó, chưa có gì được lưu; mục không hợp thì không có nút', async () => {
    const { engine } = setup({ entries: talk([ask, reply(LIST)]) });
    const list = await screen.findByRole('group', { name: 'Workflow nên có' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    expect(within(list).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Soạn Bản a1', 'Bỏ qua Bản a1', 'Soạn Bản b1', 'Bỏ qua Bản b1']);
    within(list).getByText('Không hợp để làm thành workflow. Checklist hằng tháng.');
    const second = await button('Soạn Bản b1');
    await waitFor(() => expect(second.disabled).toBe(false));
    fireEvent.click(second);
    await waitFor(() => expect(sent(engine)).toHaveLength(1));
    const got = splitDraftMessage(sent(engine)[0]?.text ?? '');
    expect([got?.kind, got?.text]).toEqual(['workflow-draft', '(id: b1) Soạn workflow "Bản b1" theo danh sách vừa rồi. Làm việc b1.\nGhi trong mô tả của workflow: chạy sau a1, và cần kết quả gì từ đó.']);
    expect(got?.attachment).toContain('<data source="process">\n.claude/commands/ra-mat.md: command ra-mat, 2 KB\n</data>');
    expect(engine.calls.some((c) => c.name === 'workflow.save')).toBe(false);
  });

  it('AC-05-30: `id` trùng, file nguồn không có thật → báo đúng mục, khoá mục đó, "Nhờ AI sửa lỗi" gửi lại các lỗi', async () => {
    const { engine } = setup({ entries: talk([ask, reply([entry('a1'), entry('a1', { title: 'Bản hai', files: ['bia\u202e.md'] })])]) });
    await screen.findByText('Mục 2 trùng id "a1" với mục khác.');
    screen.getByText('Mục 2 dựa vào file không có thật: bia⟨U+202E⟩.md.');
    expect([(await button('Soạn Bản a1')).disabled, (await button('Soạn Bản hai')).disabled]).toEqual([false, true]);
    fireEvent.click(await button('Nhờ AI sửa lỗi'));
    await waitFor(() => expect(sent(engine)).toHaveLength(1));
    const got = splitDraftMessage(sent(engine)[0]?.text ?? '');
    expect([got?.kind, got?.text.includes('- Mục 2 trùng id "a1" với mục khác.')]).toEqual(['workflow-kit', true]);
  });

  it('đang gửi một mục → khoá cả danh sách và báo đang gửi, bấm liền mục khác không ra tin thứ hai', async () => {
    const { engine } = setup({ entries: talk([ask, reply(LIST)]) });
    let done = (): void => undefined;
    engine.handle('input.submit', () => new Promise<{ session: typeof session }>((ok) => (done = () => ok({ session }))));
    const [first, second] = [await button('Soạn Bản a1'), await button('Soạn Bản b1')];
    await waitFor(() => expect(first.disabled).toBe(false));
    fireEvent.click(first);
    fireEvent.click(first);
    fireEvent.click(second);
    expect([first.textContent, first.getAttribute('aria-busy'), first.disabled, second.textContent, second.disabled]).toEqual(['Đang gửi…', 'true', true, 'Soạn', true]);
    await waitFor(() => expect(sent(engine)).toHaveLength(1));
    done();
    await waitFor(() => expect(first.textContent).toBe('Soạn lại'));
    expect([sent(engine).length, screen.queryByRole('alert')]).toEqual([1, null]);
  });

  it('nhiều lỗi: mục sai ở cuối danh sách vẫn thấy lý do ngay tại mục đó', async () => {
    setup({ entries: talk([ask, reply(Array.from({ length: 12 }, (_, i) => entry(`m${i}`, { files: [`bia-${i}.md`] })))]) });
    await screen.findByText('Danh sách có mục sai. Lý do ghi ở từng mục.');
    const items = within(screen.getByRole('group', { name: 'Workflow nên có' })).getAllByRole('listitem');
    within(items[11] as HTMLElement).getByText('Mục 12 dựa vào file không có thật: bia-11.md.');
  });

  it('hai kit ngoài repo gửi ở hai tin: file trùng tên được đánh số tiếp, và số đó chỉ đúng file lúc kiểm', async () => {
    const attachments = [9, 10].map((n) => ({ id: fakeId(n, '01T'), name: n === 9 ? 'SKILL.md' : 'khac.md', bytes: 10, kind: 'text' as const, state: 'kept' as const }));
    const { engine } = setup({ over: { attachments } });
    await attach([new File(['x'], 'SKILL.md', { type: 'text/markdown' })]);
    await waitFor(() => expect(submit().disabled).toBe(false));
    fireEvent.click(submit());
    await waitFor(() => expect(sent(engine)).toHaveLength(1));
    const second = sent(engine)[0]?.text ?? '';
    expect(splitDraftMessage(second)?.attachment).toContain('<data source="kit">\nSKILL.md (2)\n</data>');
    cleanup();
    const after = [...attachments, { ...attachments[0], id: fakeId(11, '01T') }] as typeof attachments;
    setup({ entries: talk([ask, reply([entry('a1', { files: ['SKILL.md'] })])], [second, reply([entry('b1', { files: ['SKILL.md (2)'] }), entry('c1', { files: ['SKILL.md (3)'] })])]), over: { attachments: after } });
    await screen.findByText('Mục 2 dựa vào file không có thật: SKILL.md (3).');
    expect((await button('Soạn Bản b1')).disabled).toBe(false);
  });

  it('gửi lỗi → báo lỗi ở đúng mục và mở khoá danh sách, bấm lại thì gửi được', async () => {
    const { engine } = setup({ entries: talk([ask, reply(LIST)]) });
    engine.handle('input.submit', () => {
      throw new ApiFailure(apiError('internal', 'x'));
    });
    const [first, second] = [await button('Soạn Bản a1'), await button('Soạn Bản b1')];
    await waitFor(() => expect(first.disabled).toBe(false));
    fireEvent.click(first);
    await screen.findByRole('alert');
    expect([first.textContent, first.disabled, second.disabled]).toEqual(['Soạn', false, false]);
    engine.handle('input.submit', () => ({ session }));
    fireEvent.click(first);
    await waitFor(() => expect(sent(engine)).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('file có `&` trong tên, hai file đính kèm trùng tên: AI chép đúng tên app đưa thì soạn được', async () => {
    const attachments = [9, 10].map((n) => ({ id: fakeId(n, '01T'), name: 'SKILL.md', bytes: 10, kind: 'text' as const, state: 'kept' as const }));
    const { engine } = setup({ repo: [source('docs/a & b.md')], entries: talk([ask, reply([entry('a1', { files: ['docs/a &amp; b.md', 'SKILL.md (2)'] })])]), over: { attachments } });
    const go = await button('Soạn Bản a1');
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);
    await waitFor(() => expect(sent(engine)).toHaveLength(1));
    expect(sent(engine)[0]?.text).toContain('Dựa vào file đính kèm: SKILL.md (2).');
    expect(sent(engine)[0]?.text).toContain('docs/a &amp; b.md: doc');
  });

  it('AC-05-30: file đính kèm trong chat là file có thật; soạn mục đó thì kể tên file trong câu gửi', async () => {
    const attachments = [{ id: fakeId(9, '01T'), name: 'kit.md', bytes: 10, kind: 'text' as const, state: 'kept' as const }];
    const { engine } = setup({ entries: talk([ask, reply([entry('a1', { files: ['kit.md'] })])]), over: { attachments } });
    const go = await button('Soạn Bản a1');
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);
    await waitFor(() => expect(sent(engine)).toHaveLength(1));
    const got = splitDraftMessage(sent(engine)[0]?.text ?? '');
    expect(got?.text).toContain('Dựa vào file đính kèm: kit.md.');
    expect(got?.attachment).not.toContain('Existing process');
  });

  it('khối sai khuôn → nói đúng chỗ; khối trong câu trả lời của tin thường chỉ là chữ; danh sách cũ chỉ để xem', async () => {
    setup({ entries: talk(['cho ví dụ', reply(LIST)], [ask, reply([entry('a1', { fit: 'tot' })])], [ask, reply(LIST)], [ask, reply(LIST)]) });
    await screen.findByText('Mục "workflows.1.fit" thiếu, sai hoặc không có trong khuôn.');
    expect(screen.getAllByRole('group', { name: 'Workflow nên có' })).toHaveLength(2);
    screen.getByText('Đã có danh sách mới hơn bên dưới.');
    expect(screen.getAllByRole('button', { name: 'Soạn Bản a1' })).toHaveLength(1);
  });

  it('không kiểm được file nguồn → nói rõ, chưa cho soạn; thử lại được', async () => {
    const { engine } = setup({ entries: talk([ask, reply(LIST)]) });
    await screen.findByRole('group', { name: 'Workflow nên có' });
    cleanup();
    engine.handle('workflow.repoOutline', () => {
      throw new Error('hỏng');
    });
    renderWithEngine(<ChatPane sessionId={session.id} />, { engine });
    await screen.findByText(/^Chưa kiểm được file nguồn/, {}, { timeout: 8_000 });
    expect((await button('Soạn Bản a1')).disabled).toBe(true);
  }, 15_000);
});

describe('kit soạn lần lượt (T-05-56)', () => {
  const FIVE = ['m1', 'm2', 'm3', 'm4', 'm5'].map((id) => entry(id, { files: [id === 'm1' ? '.claude/commands/ra-mat.md' : '.claude/commands/lap-plan.md'] }));
  const ref = { sessionId: session.id, stepRunId: fakeId(1, '01S'), turn: 1 };
  const half = (changed: WorkflowKitState['changed'] = []): WorkflowKitState => ({
    ref, changed, items: [{ id: 'm1', state: 'saved', savedAs: 'm1' }, { id: 'm2', state: 'todo' }, { id: 'm3', state: 'saved', savedAs: 'ten-khac' }, { id: 'm4', state: 'draft' }, { id: 'm5', state: 'todo' }],
  });
  const open = (kits: ReturnType<typeof createFakeKitStates>, over: Omit<Parameters<typeof setup>[0], 'kits'> = {}) => setup({ entries: talk([ask, reply(FIVE)]), kits, ...over });
  const items = async () => within(await screen.findByRole('group', { name: 'Workflow nên có' })).getAllByRole('listitem').filter((li) => li.parentElement?.tagName === 'OL');
  const states = async () => (await items()).map((li) => li.querySelector('.wf-aikit-state')?.textContent);
  const called = (engine: Engine, name: string) => engine.calls.filter((c) => c.name === name).map((c) => c.input);

  it('AC-05-32: năm mục, đã lưu hai; mở lại app → hai mục "Đã lưu" không còn nút, các mục khác làm tiếp được', async () => {
    const { engine } = open(createFakeKitStates([half()]));
    await waitFor(async () => expect(await states()).toEqual(['Đã lưu', 'Chưa soạn', 'Đã lưu với id ten-khac', 'Đang soạn', 'Chưa soạn']));
    expect((await items()).map((li) => within(li).queryAllByRole('button').map((b) => b.getAttribute('aria-label')))).toEqual([[], ['Soạn Bản m2', 'Bỏ qua Bản m2'], [], ['Soạn lại Bản m4', 'Bỏ qua Bản m4'], ['Soạn Bản m5', 'Bỏ qua Bản m5']]);
    const go = await button('Soạn Bản m5');
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);
    await waitFor(async () => expect((await states())[4]).toBe('Đang soạn'));
    expect([sent(engine).length, called(engine, 'workflow.kitStart')]).toEqual([1, []]);
  });

  it('AC-05-30: chỉ xem danh sách thì chưa nhớ gì; soạn mục đầu tiên thì nhớ cả danh sách kèm file có trong repo, rồi mới gửi', async () => {
    const { engine } = open(createFakeKitStates());
    const go = await button('Soạn Bản m1');
    await waitFor(() => expect(go.disabled).toBe(false));
    expect(called(engine, 'workflow.kitStart')).toEqual([]);
    fireEvent.click(go);
    await waitFor(async () => expect((await states())[0]).toBe('Đang soạn'));
    expect(called(engine, 'workflow.kitStart')).toEqual([{ ...ref, files: ['.claude/commands/lap-plan.md', '.claude/commands/ra-mat.md'], items: ['m1', 'm2', 'm3', 'm4', 'm5'] }]);
    expect(engine.calls.map((c) => c.name).filter((n) => /kitStart|input.submit|kitMark/.test(n))).toEqual(['workflow.kitStart', 'input.submit', 'workflow.kitMark']);
  });

  it('gửi lỗi → mục vẫn "Chưa soạn"; file của kit vừa mất → không gửi, nói rõ', async () => {
    const { engine } = open(createFakeKitStates());
    engine.handle('input.submit', () => {
      throw new ApiFailure(apiError('internal', 'x'));
    });
    const go = await button('Soạn Bản m2');
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);
    await screen.findByRole('alert');
    expect([(await states())[1], called(engine, 'workflow.kitMark')]).toEqual(['Chưa soạn', []]);
    cleanup();
    const next = open(createFakeKitStates()).engine;
    next.handle('workflow.kitStart', () => {
      throw new ApiFailure(apiError('conflict', 'x', { reason: 'kit_changed' }));
    });
    const again = await button('Soạn Bản m2');
    await waitFor(() => expect(again.disabled).toBe(false));
    fireEvent.click(again);
    await screen.findByText(/^Chưa gửi gì: file trong repo vừa đổi/);
    expect(sent(next)).toEqual([]);
  });

  it('AC-05-32: file của kit đổi hay mất → nói đúng tên file, mục đã lưu giữ nguyên; "Làm tiếp" thì hết báo', async () => {
    const { engine } = open(createFakeKitStates([half([{ path: '.claude/commands/lap-plan.md', now: 'changed' }, { path: '.claude/commands/bia\u202e.md', now: 'missing' }])]));
    const box = await screen.findByRole('region', { name: 'File của kit đã đổi sau khi AI đọc.' });
    expect(within(box).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['.claude/commands/lap-plan.md: nội dung đã đổi', '.claude/commands/bia⟨U+202E⟩.md: không còn trong repo']);
    expect((await states())[0]).toBe('Đã lưu');
    // Đứng trên danh sách, để người dùng thấy trước khi bấm "Soạn".
    expect(box.compareDocumentPosition((await items())[0] as HTMLElement) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(within(box).getByRole('button', { name: 'Làm tiếp' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'File của kit đã đổi sau khi AI đọc.' })).toBeNull());
    expect([called(engine, 'workflow.kitContinue'), sent(engine)]).toEqual([[ref], []]);
  });

  it('AC-05-32: kit đã đổi mà chưa chọn thì bấm "Soạn" chưa gửi gì, đưa tới câu báo; chọn "Làm tiếp" rồi bấm lại thì gửi', async () => {
    const { engine } = open(createFakeKitStates([half([{ path: '.claude/commands/lap-plan.md', now: 'changed' }])]));
    const box = await screen.findByRole('region', { name: 'File của kit đã đổi sau khi AI đọc.' });
    const shown: Element[] = [];
    box.scrollIntoView = () => void shown.push(box);
    const go = await button('Soạn Bản m2');
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);
    await waitFor(() => expect(document.activeElement).toBe(box));
    expect([shown, sent(engine), called(engine, 'workflow.kitMark'), (await states())[1]]).toEqual([[box], [], [], 'Chưa soạn']);
    fireEvent.click(within(box).getByRole('button', { name: 'Làm tiếp' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'File của kit đã đổi sau khi AI đọc.' })).toBeNull());
    fireEvent.click(await button('Soạn Bản m2'));
    await waitFor(async () => expect((await states())[1]).toBe('Đang soạn'));
    expect(sent(engine)).toHaveLength(1);
  });

  it('AC-05-32: "Đọc lại kit…" mở hộp với đúng các file của danh sách còn trong repo; chưa bấm gửi thì chưa gửi gì', async () => {
    const { engine } = open(createFakeKitStates([half([{ path: '.claude/commands/lap-plan.md', now: 'missing' }])]), { repo: [source('.claude/commands/moi.md', 'command'), ...REPO.slice(1)] });
    fireEvent.click(await button('Đọc lại kit…'));
    const dialog = await screen.findByRole('dialog', { name: 'Nhờ AI đọc kit' }, { timeout: 5_000 });
    await within(dialog).findByText('Đã chọn 1 file.');
    expect(within(dialog).getByRole<HTMLInputElement>('checkbox', { name: 'ra-mat.md' }).checked).toBe(true);
    expect(sent(engine)).toEqual([]);
  });

  it('R14: "Bỏ qua" → mục mờ, hết nút soạn, mở lại vẫn vậy; "Đưa lại" → về "Chưa soạn"; không gửi gì cho AI', async () => {
    const { engine } = open(createFakeKitStates());
    const skip = await button('Bỏ qua Bản m2');
    await waitFor(() => expect(skip.disabled).toBe(false));
    fireEvent.click(skip);
    await waitFor(async () => expect((await states())[1]).toBe('Đã bỏ qua'));
    const li = (await items())[1] as HTMLElement;
    expect([li.className, within(li).getAllByRole('button').map((b) => b.textContent)]).toEqual(['is-skipped', ['Đưa lại']]);
    cleanup();
    renderWithEngine(<ChatPane sessionId={session.id} />, { engine });
    const back = await button('Đưa lại Bản m2');
    await waitFor(() => expect(back.disabled).toBe(false));
    fireEvent.click(back);
    await waitFor(async () => expect((await states())[1]).toBe('Chưa soạn'));
    expect([called(engine, 'workflow.kitStart').length, sent(engine)]).toEqual([1, []]);
  });

  it('không nhớ được việc bỏ qua → nói rõ ở mục đó, mục vẫn "Chưa soạn"; mục đã bỏ qua mà mất file thì không báo sai', async () => {
    const { engine } = open(createFakeKitStates());
    engine.handle('workflow.kitMark', () => {
      throw new ApiFailure(apiError('internal', 'x'));
    });
    const skip = await button('Bỏ qua Bản m2');
    await waitFor(() => expect(skip.disabled).toBe(false));
    fireEvent.click(skip);
    expect((await screen.findByRole('alert')).textContent).toMatch(/^Chưa đọc hay ghi được tiến độ/);
    expect((await states())[1]).toBe('Chưa soạn');
    cleanup();
    open(createFakeKitStates([{ ref, changed: [], items: FIVE.map(({ id }) => ({ id, state: 'skipped' })) }]), { repo: [] });
    await waitFor(async () => expect(await states()).toEqual(Array(5).fill('Đã bỏ qua')));
    expect(screen.queryByText(/^Danh sách có mục sai/)).toBeNull();
  });

  it('file của mục đã lưu mất khỏi repo → mục đó không bị báo sai; mục khác dựa vào file đã mất thì báo', async () => {
    open(createFakeKitStates([half()]), { repo: [] });
    await screen.findByText('Danh sách có mục sai. Lý do ghi ở từng mục.');
    expect((await items()).map((li) => li.querySelectorAll('.sh-error-line').length)).toEqual([0, 1, 0, 1, 1]);
  });

  it('nhờ AI sửa danh sách sau khi đã lưu → mục đã lưu vẫn là đã lưu ở danh sách mới; danh sách cũ chỉ để xem', async () => {
    setup({ entries: talk([ask, reply(FIVE)], [ask, reply(FIVE)]), kits: createFakeKitStates([half([{ path: 'x.md', now: 'changed' }])]) });
    await waitFor(() => expect(screen.getAllByRole('group', { name: 'Workflow nên có' }).map((g) => within(g).getAllByText(/^Đã lưu/).length)).toEqual([2, 2]));
    expect(screen.getAllByRole('button', { name: /^Soạn (lại )?Bản/ }).map((b) => b.getAttribute('aria-label'))).toEqual(['Soạn Bản m2', 'Soạn lại Bản m4', 'Soạn Bản m5']);
    expect(screen.queryByText(/File của kit đã đổi/)).toBeNull();
  });

  it('AC-05-32: chọn "Làm tiếp" khi file của một mục đã mất → đọc lại file, báo và khoá đúng mục đó; bấm trước khi biết thì không gửi', async () => {
    const repo = [...REPO];
    const { engine } = open(createFakeKitStates([half([{ path: '.claude/commands/lap-plan.md', now: 'missing' }])]), { repo });
    const box = await screen.findByRole('region', { name: 'File của kit đã đổi sau khi AI đọc.' });
    await waitFor(async () => expect((await button('Soạn Bản m2')).disabled).toBe(false));
    // Repo đổi sau lần kiểm đầu.
    repo.splice(0, 1);
    within(box).getByRole('button', { name: 'Làm tiếp' }).focus();
    fireEvent.click(within(box).getByRole('button', { name: 'Làm tiếp' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'File của kit đã đổi sau khi AI đọc.' })).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Workflow nên có' }));
    await waitFor(async () => expect((await items()).map((li) => li.querySelectorAll('.sh-error-line').length)).toEqual(FIVE.map((w, i) => Number(i % 2 === 1 || i === 4) * Number(w.files.includes('.claude/commands/lap-plan.md')))));
    expect(sent(engine)).toEqual([]);
  });

  it('file nguồn mất sau khi danh sách đã kiểm → bấm "Soạn" thì không gửi, nói rõ, và câu báo kit đã đổi hiện ngay', async () => {
    const repo = [...REPO];
    const kits = createFakeKitStates([half()]);
    const { engine } = open(kits, { repo });
    const go = await button('Soạn Bản m2');
    await waitFor(() => expect(go.disabled).toBe(false));
    repo.length = 0;
    kits.change([{ path: '.claude/commands/lap-plan.md', now: 'missing' }]);
    expect(screen.queryByRole('region', { name: 'File của kit đã đổi sau khi AI đọc.' })).toBeNull();
    fireEvent.click(go);
    await screen.findByText(/^Chưa gửi gì: file trong repo vừa đổi/);
    expect((await screen.findByRole('region', { name: 'File của kit đã đổi sau khi AI đọc.' })).textContent).toContain('.claude/commands/lap-plan.md');
    expect([sent(engine), (await states())[1]]).toEqual([[], 'Chưa soạn']);
  });

  it('bỏ qua mục đang soạn rồi đưa lại → vẫn "Đang soạn"', async () => {
    const { engine } = open(createFakeKitStates());
    const go = await button('Soạn Bản m2');
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);
    await waitFor(async () => expect((await states())[1]).toBe('Đang soạn'));
    const asked = { id: 'e:00000009', stepRunId: fakeId(1, '01S'), turn: 2, ts: 2, item: { type: 'user' as const, text: sent(engine)[0]?.text ?? '' } };
    cleanup();
    registerFakeTranscript(engine, new Map([[session.id, [...talk([ask, reply(FIVE)]), asked]]]));
    renderWithEngine(<ChatPane sessionId={session.id} />, { engine });
    const skip = await button('Bỏ qua Bản m2');
    await waitFor(() => expect(skip.disabled).toBe(false));
    fireEvent.click(skip);
    await waitFor(async () => expect((await states())[1]).toBe('Đã bỏ qua'));
    fireEvent.click(await button('Đưa lại Bản m2'));
    await waitFor(async () => expect((await states())[1]).toBe('Đang soạn'));
  });

  it('đọc lại kit ra danh sách mới → mục cũ giữ dấu, và dấu được nhớ sang danh sách mới khi bắt đầu làm', async () => {
    const was: WorkflowKitState = { ref, changed: [], items: [{ id: 'm1', state: 'todo' }, { id: 'm2', state: 'skipped' }, { id: 'm3', state: 'todo' }, { id: 'm4', state: 'draft' }, { id: 'm5', state: 'todo' }] };
    const { engine } = setup({ entries: talk([ask, reply(FIVE)], [ask, reply(FIVE)]), kits: createFakeKitStates([was]) });
    const last = () => within(screen.getAllByRole('group', { name: 'Workflow nên có' }).at(-1) as HTMLElement);
    const marks = () => [...last().getAllByRole('list')[0]?.querySelectorAll('.wf-aikit-state') ?? []].map((e) => e.textContent);
    await waitFor(() => expect(marks()).toEqual(['Chưa soạn', 'Đã bỏ qua', 'Chưa soạn', 'Đang soạn', 'Chưa soạn']));
    const go = await button('Soạn Bản m1');
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);
    await waitFor(() => expect(marks()).toEqual(['Đang soạn', 'Đã bỏ qua', 'Chưa soạn', 'Đang soạn', 'Chưa soạn']));
    const next = { ...ref, turn: 2 };
    expect(called(engine, 'workflow.kitMark')).toEqual([{ id: 'm2', state: 'skipped' }, { id: 'm4', state: 'draft' }, { id: 'm1', state: 'draft' }].map((item) => ({ ...next, item })));
  });

  it('workflow của mục đã lưu bị xoá → mục về "Đang soạn", soạn lại được, không có "Bỏ qua"; file còn mà hỏng, hay không đọc được danh sách thì vẫn "Đã lưu"', async () => {
    const { engine } = open(createFakeKitStates([half()]), { saved: ['m1'] });
    await waitFor(async () => expect((await states())[2]).toBe('Đang soạn'));
    expect([(await states())[0], within((await items())[2] as HTMLElement).getAllByRole('button').map((b) => b.textContent)]).toEqual(['Đã lưu', ['Soạn lại']]);
    engine.handle('workflow.list', () => ({ items: [], skipped: [{ file: 'D:\\aidev\\workflows\\ten-khac.yaml', message: 'hỏng', source: 'user', reason: 'invalid' as never }] }));
    act(() => engine.emit('workflows', [{ type: 'workflows_changed', ids: ['m1'] }]));
    await waitFor(async () => expect([(await states())[0], (await states())[2]]).toEqual(['Đang soạn', 'Đã lưu với id ten-khac']));
    engine.handle('workflow.list', () => {
      throw new ApiFailure(apiError('internal', 'x'));
    });
    act(() => engine.emit('workflows', [{ type: 'workflows_changed', ids: ['m1'] }]));
    await waitFor(async () => expect((await states())[0]).toBe('Đã lưu'));
  });

  it('AC-05-32: file của kit đổi lúc đang ở cửa sổ khác → quay lại thì báo', async () => {
    const kits = createFakeKitStates([half()]);
    open(kits);
    await waitFor(async () => expect((await states())[1]).toBe('Chưa soạn'));
    kits.change([{ path: '.claude/commands/lap-plan.md', now: 'changed' }]);
    expect(screen.queryByRole('region', { name: 'File của kit đã đổi sau khi AI đọc.' })).toBeNull();
    act(() => void window.dispatchEvent(new Event('visibilitychange')));
    await screen.findByRole('region', { name: 'File của kit đã đổi sau khi AI đọc.' });
  });

  it('chưa đọc được tiến độ → nói rõ, khoá nút để không soạn lại mục đã lưu; workflow lưu ở cửa sổ khác thì tự hiện "Đã lưu"', async () => {
    const kits = createFakeKitStates([half()]);
    const { engine } = open(kits);
    await waitFor(async () => expect((await states())[4]).toBe('Chưa soạn'));
    kits.handlers['workflow.kitMark']({ ...ref, item: { id: 'm5', state: 'saved', savedAs: 'm5' } });
    act(() => engine.emit('workflows', [{ type: 'workflows_changed', ids: ['m5'] }]));
    await waitFor(async () => expect((await states())[4]).toBe('Đã lưu'));
    cleanup();
    engine.handle('workflow.kitStates', () => {
      throw new Error('hỏng');
    });
    renderWithEngine(<ChatPane sessionId={session.id} />, { engine });
    await screen.findByText(/^Chưa đọc hay ghi được tiến độ/, {}, { timeout: 8_000 });
    expect((await button('Soạn Bản m2')).disabled).toBe(true);
  }, 15_000);
});
