// @vitest-environment jsdom
// Sửa workflow đã lưu bằng lời (F05 R12, AC-05-34; T-05-60): nhờ sửa, so với bản đang lưu, nhận. Engine giả, kho bản nháp thật.
import { type TranscriptEntry, type WorkflowDraftBlock, workflowJsonSchemas, workflowMessage } from '@aidev/contracts';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeEngine, type FakeHandlers } from '../../../dev/fake-engine.ts';
import { ShellContext, type ShellApi } from '../../../shell/context.tsx';
import { createDraftStore, DraftContext } from '../../../shell/drafts.ts';
import { fakeSession } from '../../sessions/fake/sessions.ts';
import { renderWithEngine } from '../../sessions/test-utils.tsx';
import { myDraftKey, myDrafts } from '../editor/my-drafts.ts';
import { createFakeWorkflows } from '../fake.ts';
import { draftTargetId, parseDraftTarget } from './draft-ref.ts';
import { workflowFile } from './edit-file.ts';
import { editOf } from './edited.ts';
import WorkflowDraftView from './WorkflowDraftView.tsx';

afterEach(cleanup);

const FROM = { sessionId: '01J00000000000000000000SES', stepRunId: '01J00000000000000000000RVN', turn: 3 };
const yaml = (title: string, note = '# giữ bước kiểm\n') =>
  `schema: aidev/workflow@1\nid: sua-loi\ntitle: ${title}\n${note}steps:\n  - id: code\n    uses: agent\n    with: { role: implementer, profile: workspace-write, prompt_file: prompts/sua-loi/code.md }\n  - id: kiem\n    uses: check\n    with: { checks: [unit] }\n`;
const SAVED = { yaml: yaml('Sửa lỗi'), prompts: [{ path: 'prompts/sua-loi/code.md', text: 'Sửa một lỗi.\n' }] };
const block = (over: Partial<WorkflowDraftBlock> = {}): WorkflowDraftBlock => ({ yaml: yaml('Sửa lỗi kho'), prompts: [{ path: 'prompts/sua-loi/code.md', text: 'Sửa đúng một lỗi.' }], why: [], map: [], missing: [], ...over });

/** Phần kèm của tin nhờ soạn; bộ này chỉ cần câu đứng trước. */
const NO_CONTEXT = { roles: [], checks: null, workflows: [], budget: { tokens: null, turns: null, minutes: null }, schemas: workflowJsonSchemas() };

const sent = (names: string[]) => (names.length === 0 ? {} : { attachments: names.map((name, i) => ({ id: `${i}`.padStart(26, '0'), name, kind: 'text' as const, bytes: 10, state: 'kept' as const })) });

function setup({ from = block(), windowKind = 'main' as ShellApi['windowKind'], asked = (_hash: string): string[] => [], over = {} as FakeHandlers } = {}) {
  const flows = createFakeWorkflows({ mine: [SAVED] });
  const hash = flows.mine.source('sua-loi').hash;
  const engine = createFakeEngine({ handlers: { ...flows.handlers, 'session.get': () => ({ ...fakeSession({ chat: true }), ...sent(asked(hash)) }), ...over } });
  const store = createDraftStore();
  const shell = { windowKind, activeScreen: 'sessions', setExtra: vi.fn(), navigate: vi.fn() };
  const onClose = vi.fn();
  renderWithEngine(
    <ShellContext value={shell as unknown as ShellApi}>
      <DraftContext value={store}>
        <WorkflowDraftView projectId="01J00000000000000000000PRJ" block={from} from={FROM} canSend ask={() => Promise.resolve()} onClose={onClose} />
      </DraftContext>
    </ShellContext>,
    { engine },
  );
  const writes = () => engine.calls.map((c) => c.name).filter((n) => /save|trust|delete/.test(n));
  return { flows, store, shell, onClose, writes, hash: () => flows.mine.source('sua-loi').hash };
}
async function compare(title = 'Sửa lỗi') {
  const open = await screen.findByRole<HTMLButtonElement>('button', { name: 'So với bản đang lưu' });
  await waitFor(() => expect(open.disabled).toBe(false));
  fireEvent.click(open);
  return within(await screen.findByRole('dialog', { name: `So bản AI sửa với bản đang lưu: ${title}` }));
}
const ACCEPT = { name: 'Nhận và mở trong ô soạn' };

describe('sửa workflow đã lưu bằng lời', () => {
  it('AC-05-34: màn so sánh hiện chỗ khác của workflow và prompt; đóng màn đó thì không có gì đổi', async () => {
    const t = setup();
    const dialog = await compare();
    const text = dialog.getByRole('group').textContent;
    for (const line of ['-title: Sửa lỗi\n', '+title: Sửa lỗi kho\n', '-Sửa một lỗi.\n', '+Sửa đúng một lỗi.\n']) expect(text).toContain(line);
    fireEvent.click(dialog.getByRole('button', { name: 'Đóng' }));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('So với bản đang lưu'));
    expect([myDrafts(t.store), t.writes(), t.onClose.mock.calls.length]).toEqual([[], [], 0]);
    expect(t.flows.mine.text('sua-loi')).toMatchObject(SAVED);
  });

  it('AC-05-34: nhận → mở trong ô soạn thành bản đang sửa của chính workflow đó, phải xác nhận khi Lưu; vẫn chưa ghi gì', async () => {
    const t = setup();
    fireEvent.click((await compare()).getByRole('button', ACCEPT));
    await waitFor(() => expect(t.shell.navigate).toHaveBeenCalledWith('workflows'));
    // Dấu xuống dòng cuối file của bản đang lưu được giữ.
    expect(myDrafts(t.store)).toEqual([{ id: 'sua-loi', draft: { yaml: yaml('Sửa lỗi kho'), prompts: [{ path: 'prompts/sua-loi/code.md', text: 'Sửa đúng một lỗi.\n' }], hash: t.hash(), base: 'unconfirmed' } }]);
    expect(t.shell.setExtra).toHaveBeenCalledWith({ workflows: { projectId: '01J00000000000000000000PRJ', workflow: { source: 'user', id: 'sua-loi' } } });
    expect(t.writes()).toEqual([]);
  });

  it.each([
    ['bấm "Soạn" ở một mục, rồi nhờ AI sửa lỗi', ['(id: muc-kho) Soạn workflow "Kho"', 'Workflow nháp vừa rồi chưa dùng được. Sửa các lỗi sau rồi gửi lại cả bản:\n- x'], { fromChat: { sessionId: FROM.sessionId, id: 'muc-kho' } }],
    ['tự gõ câu nhờ sửa', ['(id: muc-kho) Soạn workflow "Kho"', 'Sửa workflow sua-loi giúp tôi'], {}],
  ])('AC-05-32, AC-05-34: chat có danh sách của kit, %s → nhận bản sửa thì nhớ đúng mục của kit, không đoán', async (_n, asks, fromChat) => {
    const items = asks.map((text, i): TranscriptEntry => ({ id: `e:${i}`, stepRunId: FROM.stepRunId, turn: FROM.turn - asks.length + 1 + i, ts: i, item: { type: 'user', text: workflowMessage({ ...NO_CONTEXT, text }).text } }));
    const kit = { ref: { ...FROM, turn: 1 }, items: [{ id: 'muc-kho', state: 'draft' as const }, { id: 'sua-loi', state: 'todo' as const }], changed: [] };
    const t = setup({ over: { 'workflow.kitStates': () => ({ kits: [kit] }), 'session.transcript': () => ({ items, nextCursor: null }) } });
    fireEvent.click((await compare()).getByRole('button', ACCEPT));
    await waitFor(() => expect(t.shell.navigate).toHaveBeenCalledWith('workflows'));
    expect(myDrafts(t.store)).toEqual([{ id: 'sua-loi', draft: { yaml: yaml('Sửa lỗi kho'), prompts: [{ path: 'prompts/sua-loi/code.md', text: 'Sửa đúng một lỗi.\n' }], hash: t.hash(), base: 'unconfirmed', ...fromChat } }]);
  });

  it('AC-05-34: ô soạn đang có phần sửa dở của workflow này thì không nhận, phần đó còn nguyên', async () => {
    const t = setup();
    const mine = { ...SAVED, yaml: yaml('Đang gõ'), hash: t.hash() };
    t.store.set(myDraftKey('sua-loi'), mine);
    fireEvent.click((await compare()).getByRole('button', ACCEPT));
    expect((await screen.findByRole('alert')).textContent).toMatch(/đang có phần sửa dở trong ô soạn/);
    expect(t.store.get(myDraftKey('sua-loi'))).toBe(mine);
    expect(t.shell.navigate).not.toHaveBeenCalled();
  });

  it('AC-05-34: file đang lưu đổi sau khi mở màn so sánh thì không nhận, phải so lại', async () => {
    const t = setup();
    const dialog = await compare();
    t.flows.mine.put('sua-loi', { ...SAVED, yaml: yaml('Sửa tay') });
    fireEvent.click(dialog.getByRole('button', ACCEPT));
    expect((await screen.findByRole('alert')).textContent).toMatch(/^Bản đang lưu vừa đổi/);
    expect(myDrafts(t.store)).toEqual([]);
    // Mở ra đã là bản mới nhất, không báo là vừa đổi thêm.
    const again = await compare('Sửa tay');
    expect(again.getByRole('group').textContent).toContain('-title: Sửa tay\n');
    expect(again.queryByRole('alert')).toBeNull();
  });

  it('F05 R12: file đã đổi từ lúc nhờ AI → màn so sánh nói rõ; chưa đổi, hay chat không có file đó, thì không nói', async () => {
    const note = /^⚠ File workflow đã đổi từ lúc bạn nhờ AI/;
    setup({ asked: () => ['workflow-sua-loi-ffffffff.txt'] });
    expect(await (await compare()).findByText(note)).toBeTruthy();
    // Nhờ lại sau khi file đổi: lần gần nhất đứng trước. File của workflow khác không tính.
    for (const asked of [(h: string) => [`workflow-sua-loi-${h.slice(0, 8)}.txt`, 'workflow-sua-loi-ffffffff.txt'], () => ['workflow-sua-loi-kho-ffffffff.txt', 'ghi-chu.txt']]) {
      cleanup();
      setup({ asked });
      expect((await compare()).queryByText(note)).toBeNull();
    }
  });

  it('AC-05-22: chỗ bản đang lưu đã có sẵn chỉ là lưu ý, vẫn nhận được', async () => {
    const issue = (code: string, line: number) => ({ code, severity: 'warning' as const, path: ['steps', 0, 'with', 'agent'], line, column: 1, message: code });
    const fake = createFakeWorkflows({ mine: [SAVED] }).handlers['workflow.validate'];
    setup({ over: { 'workflow.validate': async (i) => ({ ...(await fake(i)), issues: [issue('ai_model', 6), issue('ai_budget', 3)] }) } });
    expect(within(await screen.findByRole('list', { name: 'Lưu ý' })).getAllByRole('listitem').map((l) => l.textContent)).toEqual([
      '⚠ Dòng 6: Bước này chọn model cụ thể. Bản đang lưu cũng vậy.', '⚠ Dòng 3: Ngân sách lớn hơn trần trong Cài đặt. Bản đang lưu cũng vậy.',
    ]);
    expect((await compare()).getByRole('button', ACCEPT)).toBeTruthy();
  });

  it('F05 R12: bước chắn vốn luôn chạy bị bỏ hay bớt chạy → màn so sánh nêu tên bước, theo bản đang lưu lúc mở', async () => {
    const issue = (code: string, message: string) => ({ code, severity: 'warning' as const, path: ['steps'], line: 4, column: 1, message });
    const fake = createFakeWorkflows({ mine: [SAVED] }).handlers['workflow.validate'];
    let issues = [issue('ai_budget', 'x')];
    setup({ over: { 'workflow.validate': async (i) => ({ ...(await fake(i)), issues }) } });
    const notes = (box: Awaited<ReturnType<typeof compare>>) => box.queryAllByText(/^⚠/).map((n: HTMLElement) => n.textContent);
    const first = await compare();
    expect(notes(first)).toEqual([]);
    fireEvent.click(first.getByRole('button', { name: 'Đóng' }));
    // File đang lưu vừa có thêm hai bước: lần kiểm lúc mở màn mới thấy.
    issues = [issue('guard_removed', 'bản sửa bỏ một bước vốn luôn chạy: test'), issue('guard_sometimes', 'bản sửa làm bước vốn luôn chạy có lúc không chạy: duyet'), issue('guard_after_pr', 'bản sửa tạo PR trước khi chạy bước: soat'), issue('guard_continues', 'bản sửa cho workflow chạy tiếp khi bước này không đạt: soat')];
    const said = ['⚠ Bản sửa bỏ bước “test”, bước này trước đây luôn chạy.', '⚠ Bước “duyet” trước đây luôn chạy, theo bản sửa thì có lúc sẽ không chạy.', '⚠ Theo bản sửa, PR được tạo trước khi chạy bước “soat”.', '⚠ Theo bản sửa, bước “soat” không đạt thì workflow vẫn chạy tiếp.'];
    const box = await compare();
    await waitFor(() => expect(notes(box)).toEqual(said));
    expect(box.getByRole('button', ACCEPT)).toBeTruthy();
    fireEvent.click(box.getByRole('button', { name: 'Đóng' }));
    expect(within(await screen.findByRole('list', { name: 'Lưu ý' })).getAllByRole('listitem').map((l) => l.textContent)).toEqual(said);
  });

  it('F05 R12: vẫn mở được thành workflow mới, bản đang lưu không bị đụng', async () => {
    const t = setup();
    const open = await screen.findByRole<HTMLButtonElement>('button', { name: 'Mở thành workflow mới' });
    await waitFor(() => expect(open.disabled).toBe(false));
    fireEvent.click(open);
    await waitFor(() => expect(myDrafts(t.store)).toMatchObject([{ id: 'sua-loi-2', draft: { hash: null } }]));
  });

  it('F05 R12: AI trả lại đúng bản đang lưu thì không có gì để nhận', async () => {
    setup({ from: block({ yaml: SAVED.yaml.trim(), prompts: [{ path: 'prompts/sua-loi/code.md', text: 'Sửa một lỗi.' }] }) });
    const dialog = await compare();
    expect(dialog.getByText('Hai bản có cùng nội dung.')).toBeTruthy();
    expect(dialog.queryByRole('button', ACCEPT)).toBeNull();
  });

  it('AC-05-34, F16 R12: ở cửa sổ riêng của session thì cửa sổ làm việc nhận, kèm mã của bản đã so', async () => {
    const t = setup({ windowKind: 'session' });
    fireEvent.click((await compare()).getByRole('button', ACCEPT));
    const id = `${FROM.stepRunId}-3-${t.hash().slice(0, 16)}`;
    expect(t.shell.navigate.mock.calls).toEqual([['workflows', FROM.sessionId, { kind: 'draft', id }]]);
    // Đi qua main được: tối đa 64 ký tự.
    expect(id).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(draftTargetId({ ...FROM, turn: 999_999_999 }, 'a'.repeat(64)).length).toBeLessThanOrEqual(64);
    expect(parseDraftTarget(`${FROM.sessionId}-${id}`)).toEqual({ ref: FROM, hash: t.hash().slice(0, 16) });
    expect(myDrafts(t.store)).toEqual([]);
  });
});

describe('bản AI sửa, ghép với bản đang lưu', () => {
  const saved = { yaml: SAVED.yaml.replaceAll('\n', '\r\n'), prompts: [...SAVED.prompts, { path: 'prompts/sua-loi/cu.md', text: 'cũ' }], hash: 'h1' };

  it('F05 R12: giữ kiểu xuống dòng Windows; prompt AI không gửi lại mà YAML còn dùng thì lấy bản đang lưu; prompt không dùng nữa thì thôi', () => {
    expect(editOf({ yaml: yaml('Mới').trimEnd(), prompts: [] }, saved)).toEqual({ yaml: yaml('Mới').replaceAll('\n', '\r\n'), prompts: SAVED.prompts, hash: 'h1', base: 'unconfirmed' });
    const moved = { path: 'prompts/sua-loi/moi.md', text: 'mới' };
    expect(editOf({ yaml: yaml('Mới').replace('code.md', 'moi.md'), prompts: [moved] }, saved).prompts).toEqual([moved]);
  });

  it('F05 R12: file gửi cho AI có đủ workflow và prompt, mỗi phần ghi rõ đường dẫn', async () => {
    const file = workflowFile('sua-loi', { ...SAVED, hash: '0123456789abcdef' });
    expect(file.name).toBe('workflow-sua-loi-01234567.txt');
    expect(await file.text()).toBe(`===== sua-loi.yaml =====\n${SAVED.yaml}\n===== prompts/sua-loi/code.md =====\nSửa một lỗi.\n`);
  });
});
