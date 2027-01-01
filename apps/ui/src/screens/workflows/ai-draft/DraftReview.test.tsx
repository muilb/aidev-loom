// @vitest-environment jsdom
// T-05-46: màn xem bản nháp workflow do AI viết, với engine giả (F05 R12; AC-05-21, AC-05-22, AC-05-35).
import { ApiFailure, apiError, type ApiInput, type ParamDecl, type WorkflowDraftIssue } from '@aidev/contracts';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeEngine, type FakeHandlers } from '../../../dev/fake-engine.ts';
import { renderWithEngine } from '../../sessions/test-utils.tsx';
import { createFakeWorkflows } from '../fake.ts';
import { DraftReview, type DraftReviewProps } from './DraftReview.tsx';
import { askedParams, fillParams, typedErrors } from './sample-params.ts';
import type { OpenDraft } from './useOpenDraft.ts';
import type { AiDraft } from './useDraftReview.ts';

afterEach(cleanup);

const SESSION = '01J00000000000000000000SES';
const PROJECT = '01J00000000000000000000PRJ';
const agent = (id: string, extra = '') => `  - id: ${id}\n    uses: agent\n${extra}    with: { role: implementer, profile: workspace-write, prompt_file: prompts/${id}.md }\n`;
const step = (id: string, uses: string, extra = '') => `  - id: ${id}\n    uses: ${uses}\n${extra}`;
const CHECK = step('kiem', 'check', '    with: { checks: [unit] }\n');
const FLOW = agent('code') + CHECK + step('duyet', 'approval') + step('pr', 'git.pr');
const draftOf = (steps = FLOW, params = ''): AiDraft => ({
  yaml: `schema: aidev/workflow@1\nid: sua-loi\ntitle: Sửa lỗi kho\n${params}steps:\n${steps}`,
  prompts: [{ path: 'prompts/code.md', text: 'Sửa đúng một lỗi.\u200bXong thì dừng.' }],
  missing: [],
  mapping: { map: [] },
  reasons: new Map([['code', 'Sửa trước rồi mới hỏi người duyệt.']]),
});

function setup({ over = {}, lng = 'vi', ...props }: Partial<DraftReviewProps> & { over?: FakeHandlers; lng?: 'vi' | 'ja' } = {}) {
  const engine = createFakeEngine({ handlers: { ...createFakeWorkflows().handlers, ...over } });
  const on = { onFix: vi.fn<DraftReviewProps['onFix']>(() => Promise.resolve()), open: vi.fn<OpenDraft['open']>(), onClose: vi.fn<DraftReviewProps['onClose']>() };
  const draft = props.draft ?? draftOf();
  const { open, ...rest } = on;
  renderWithEngine(<DraftReview projectId={PROJECT} sessionId={SESSION} draft={draft} opened={{ opening: false, error: null, open, accept: vi.fn() }} canSend {...rest} {...props} />, { engine, lng });
  const runs = () => engine.calls.filter((c) => c.name === 'workflow.dryRun').map((c) => (c.input as ApiInput<'workflow.dryRun'>).scenario.params);
  return { engine, runs, draft, ...on };
}
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const allowed = async () => within(await screen.findByRole('region', { name: 'Workflow này được phép' })).getAllByRole('listitem').map((l) => l.textContent);
const ran = () => screen.findByText(/^Chạy tới hết workflow/);

describe('màn xem bản nháp workflow (T-05-46)', () => {
  it('F05 R12: bản đạt thì chạy thử ngay, kiểm theo project của chat, và mở được; không lệnh nào ghi gì', async () => {
    const { engine, open, draft } = setup();
    await ran();
    expect(screen.queryByRole('button', { name: 'Nhờ AI sửa lỗi' })).toBeNull();
    expect(screen.getByText('Sửa trước rồi mới hỏi người duyệt.')).toBeTruthy();
    fireEvent.click(button('Mở trong ô soạn'));
    expect(open).toHaveBeenCalledWith(draft);
    expect([...new Set(engine.calls.map((c) => c.name))].sort()).toEqual(['workflow.dryRun', 'workflow.list', 'workflow.validate']);
    expect(engine.calls.find((c) => c.name === 'workflow.validate')?.input).toMatchObject({ projectId: PROJECT, yaml: draft.yaml, author: 'ai' });
  });

  it('AC-05-21: trái luật riêng thì báo lỗi, không mở được và không chạy thử; hết lỗi thì mở được', async () => {
    const { runs, onFix } = setup({ draft: draftOf(agent('code') + CHECK + step('pr', 'git.pr')) });
    await screen.findByText('Sửa lỗi ở trên rồi app mới chạy thử được.');
    expect(button('Mở trong ô soạn').disabled).toBe(true);
    expect(runs()).toEqual([]);
    const line = within(screen.getByRole('region', { name: 'Bản nháp có 1 lỗi' })).getByRole('listitem').textContent;
    fireEvent.click(button('Nhờ AI sửa lỗi'));
    await waitFor(() => expect(onFix).toHaveBeenCalledWith([line]));
    cleanup();
    setup();
    await ran();
    expect(button('Mở trong ô soạn').disabled).toBe(false);
  });

  it('F05 R12: lỗi khác luật riêng thì có số dòng, nhờ AI sửa được, mà vẫn mở ra sửa tay được', async () => {
    const { onFix } = setup({ draft: draftOf(agent('code', '    on_fail: { goto: khong-co, max_attempts: 2 }\n')) });
    const errors = await screen.findByRole('region', { name: 'Bản nháp có 1 lỗi' });
    const line = within(errors).getByRole('listitem').textContent;
    expect(line).toMatch(/^Dòng \d+: goto phải trỏ/);
    expect(button('Mở trong ô soạn').disabled).toBe(false);
    fireEvent.click(button('Nhờ AI sửa lỗi'));
    await waitFor(() => expect(onFix).toHaveBeenCalledWith([line]));
  });

  it('F05 R12: không đọc được YAML thì không mở được, và khung được phép nói chưa biết chứ không nói là không', async () => {
    setup({
      over: { 'workflow.validate': () => ({ issues: [{ severity: 'error', code: 'yaml_syntax', path: [], line: 3, column: 1, message: 'hỏng' }], steps: null }) },
    });
    await screen.findByRole('region', { name: 'Bản nháp có 1 lỗi' });
    expect(button('Mở trong ô soạn').disabled).toBe(true);
    expect((await allowed()).slice(0, 6)).toEqual([
      'Chưa biết có sửa file hay không', 'Chưa biết có tạo PR hay không', 'Chưa biết có dừng chờ bạn duyệt hay không',
      'Chưa biết có bước kiểm tra hay không', 'Chưa biết có gọi lệnh "/…" hay không', 'Chưa biết có dùng skill hay không',
    ]);
  });

  it('AC-05-22: khung được phép theo YAML dù lời AI nói khác, việc không có cũng nói rõ', async () => {
    const reasons = new Map([['code', 'Workflow này không tạo PR và không sửa file.']]);
    setup({ draft: { ...draftOf(agent('code') + step('pr', 'git.pr')), reasons } });
    await screen.findByText('Sửa lỗi ở trên rồi app mới chạy thử được.');
    const REST = ['Không có bước kiểm tra nào', 'Không gọi lệnh "/…" nào', 'Không dùng skill nào'];
    expect(await allowed()).toEqual(['Sửa file trong worktree, ở bước: code', 'Tạo PR lên GitHub, ở bước: pr', 'Không dừng chờ bạn duyệt lần nào', ...REST, '1 file prompt Xem toàn văn']);
  });

  it('AC-05-22: bước duyệt có điều kiện thì ghi rõ có thể bị bỏ qua, tách khỏi bước chắc chắn dừng', async () => {
    const maybe = step('duyet-pr', 'approval', '    when: params.pr == true\n');
    setup({ draft: draftOf(agent('code') + CHECK + maybe) });
    const line = 'Chỉ dừng chờ bạn duyệt khi đúng điều kiện "when" của bước, không thì bỏ qua: duyet-pr';
    await ran();
    expect((await allowed()).slice(2, 4)).toEqual([line, 'Kiểm tra, ở bước: kiem']);
    cleanup();
    setup({ draft: draftOf(FLOW + maybe) });
    await ran();
    expect((await allowed()).slice(2, 4)).toEqual(['Dừng chờ bạn duyệt, ở bước: duyet', line]);
  });

  it('T-05-65: khung được phép nêu bước kiểm tra có thể bị bỏ qua, lệnh "/…" và skill mà engine đọc ra', async () => {
    const grants = { edits: [], prs: [], approvals: [], promptFiles: [], checks: ['kiem', 'soat'], commands: ['sua-loi', '{{params.x}}'], skills: ['tom-tat'] };
    const row = (id: string, when: string | null) => ({ id, uses: 'check', skipped: false, auto: false, when, onFail: 'stop' as const });
    const answer = (g: { skills?: 'all' }) => ({ 'workflow.validate': () => ({ issues: [], params: {}, labels: {}, grants: { ...grants, ...g }, steps: [row('kiem', null), row('soat', 'params.pr == true')] }) });
    setup({ over: answer({}) });
    await screen.findByText(/^Kiểm tra, ở bước/);
    expect((await allowed()).slice(3, 7)).toEqual([
      'Kiểm tra, ở bước: kiem', 'Chỉ kiểm tra khi đúng điều kiện "when" của bước, không thì bỏ qua: soat', 'Gọi lệnh ở đầu prompt: /sua-loi, /{{params.x}}', 'Dùng skill: tom-tat',
    ]);
    cleanup();
    setup({ over: answer({ skills: 'all' }) });
    await screen.findByText('Dùng được mọi skill của repo');
  });

  it('F05 R12: hiện toàn văn prompt, ký tự ẩn thành dạng thấy được', async () => {
    setup();
    await ran();
    const prompt = screen.getByRole('region', { name: 'prompts/code.md' });
    expect(prompt.textContent).toContain('Sửa đúng một lỗi.⟨U+200B⟩Xong thì dừng.');
    fireEvent.click(button('Xem toàn văn'));
    expect(document.activeElement?.textContent).toBe('Toàn văn prompt và YAML');
  });

  it('F05 R12: chạy thử không tới cuối là lỗi của bản nháp, nhờ AI sửa được', async () => {
    setup({ over: { 'workflow.dryRun': () => ({ runs: [{ stepId: 'code', attempt: 1, result: 'failed' }], end: { state: 'failed', reason: 'stuck' } }) } });
    const errors = await screen.findByRole('region', { name: 'Bản nháp có 1 lỗi' });
    expect(errors.textContent).toContain('Chạy thử không tới cuối. Dừng ở bước code');
    expect(button('Nhờ AI sửa lỗi')).toBeTruthy();
  });

  it('F05 R12: engine lỗi lúc kiểm hay lúc chạy thử thì không đổ cho bản nháp, bấm Thử lại được', async () => {
    let down = true;
    const fake = createFakeWorkflows().handlers;
    const lost = () => new ApiFailure(apiError('internal', 'fake'));
    setup({ over: { 'workflow.validate': (i) => { if (down) throw lost(); return fake['workflow.validate'](i); }, 'workflow.dryRun': (i) => { if (down) throw lost(); return fake['workflow.dryRun'](i); } } });
    await screen.findByText(/Chưa kiểm được bản nháp \(mã internal\)/);
    expect(button('Mở trong ô soạn').disabled).toBe(true);
    down = false;
    fireEvent.click(button('Thử lại'));
    await ran();
    cleanup();
    setup({ over: { 'workflow.dryRun': () => { throw lost(); } } });
    await screen.findByText(/Không chạy thử được \(mã internal\)/);
    expect(screen.queryByRole('button', { name: 'Nhờ AI sửa lỗi' })).toBeNull();
    expect(button('Mở trong ô soạn').disabled).toBe(false);
  });

  it('F05 R12: chat đang bận thì chưa nhờ sửa được; gửi hỏng thì báo và bấm lại được', async () => {
    const draft = draftOf(step('pr', 'git.pr'));
    setup({ draft, canSend: false });
    expect((await screen.findByRole<HTMLButtonElement>('button', { name: 'Nhờ AI sửa lỗi' })).disabled).toBe(true);
    cleanup();
    setup({ draft, onFix: () => Promise.reject(new ApiFailure(apiError('conflict', 'bận'))) });
    fireEvent.click(await screen.findByRole('button', { name: 'Nhờ AI sửa lỗi' }));
    await screen.findByText('Không gửi được (conflict).');
    expect(button('Nhờ AI sửa lỗi').disabled).toBe(false);
  });

  it('NFR-09: mở ra thì đọc tên màn; Esc đóng, nhưng Esc của bộ gõ thì không', async () => {
    const { onClose } = setup({ lng: 'ja' });
    const title = screen.getByRole('heading', { name: '下書き: Sửa lỗi kho' });
    expect(document.activeElement).toBe(title);
    fireEvent.keyDown(title, { key: 'Escape', isComposing: true });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(title, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
    await screen.findByText('試し実行');
  });
});

describe('tham số khi chạy thử (AC-05-35)', () => {
  const TICKET = 'params:\n  ticket: {"type":"string","required":true,"pattern":"^KH-[0-9]+$","label":"Mã phiếu"}\n';

  it('AC-05-35: chữ bắt buộc có pattern, không có mặc định thì hỏi, không coi là lỗi; nhập đúng thì chạy tới cuối', async () => {
    const { runs } = setup({ draft: draftOf(FLOW, TICKET) });
    await screen.findByText('Chưa chạy thử, cần giá trị cho: Mã phiếu.');
    expect(screen.queryByRole('button', { name: 'Nhờ AI sửa lỗi' })).toBeNull();
    expect(button('Mở trong ô soạn').disabled).toBe(false);
    const box = screen.getByRole('textbox', { name: /Mã phiếu/ });
    fireEvent.click(button('Chạy'));
    fireEvent.change(box, { target: { value: 'sai' } });
    fireEvent.click(button('Chạy'));
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(runs()).toEqual([]);
    fireEvent.change(box, { target: { value: 'KH-101' } });
    fireEvent.click(button('Chạy'));
    await ran();
    expect(runs()).toEqual([{ ticket: 'KH-101' }]);
    expect(screen.getByText('(bạn nhập)').parentElement?.textContent).toContain('Mã phiếu: KH-101');
  });

  it('AC-05-35: pattern sai cú pháp thì là lỗi ở đúng dòng, nhờ AI sửa được; không hỏi giá trị và không chạy thử', async () => {
    // Engine giả không kiểm pattern; engine thật vẫn trả `params` kèm lỗi này (`workflow-library/test/validate.test.ts`).
    const validate = createFakeWorkflows().handlers['workflow.validate'];
    const bad: WorkflowDraftIssue = { severity: 'error', code: 'bad_pattern', path: ['params', 'ticket', 'pattern'], line: 5, column: 1, message: '' };
    const over = { 'workflow.validate': (input: Parameters<typeof validate>[0]) => ({ ...validate(input), issues: [bad] }) };
    const { runs, onFix } = setup({ draft: draftOf(FLOW, TICKET.replace('[0-9]+', '([0-9]+')), over });
    const line = within(await screen.findByRole('region', { name: 'Bản nháp có 1 lỗi' })).getByRole('listitem').textContent;
    expect(line).toMatch(/^Dòng 5: .*biểu thức/);
    expect(screen.queryByRole('textbox', { name: /Mã phiếu/ })).toBeNull();
    expect(runs()).toEqual([]);
    fireEvent.click(button('Nhờ AI sửa lỗi'));
    await waitFor(() => expect(onFix).toHaveBeenCalledWith([line]));
  });

  it('AC-05-35: enum, bật/tắt bắt buộc thì chạy ngay không hỏi, kết quả hiện giá trị đã tự điền', async () => {
    const { runs } = setup({ draft: draftOf(FLOW, 'params:\n  muc: {"type":"enum","values":["nhanh","ky"],"required":true}\n  gap: {"type":"boolean","required":true}\n  nhan: {"type":"string","default":"kho"}\n') });
    await ran();
    expect(runs()).toEqual([{ muc: 'nhanh', gap: false }]);
    const used = screen.getAllByText(/^\((app tự điền|mặc định)\)$/).map((e) => e.parentElement?.textContent);
    expect(used).toEqual(['muc: nhanh (app tự điền)', 'gap: tắt (app tự điền)', 'nhan: kho (mặc định)']);
  });

  it('AC-05-35: mỗi loại tham số bắt buộc, trừ chữ có pattern, đều có giá trị mà engine nhận', () => {
    const decls: Record<string, ParamDecl> = {
      a: { type: 'string', required: true }, b: { type: 'integer', required: true }, c: { type: 'boolean', required: true }, d: { type: 'enum', values: ['x', 'y'], required: true },
      e: { type: 'list', required: true }, f: { type: 'string', required: true, pattern: '^z$' }, g: { type: 'string', required: true, pattern: '^z$', default: 'z' }, h: { type: 'string', pattern: '^z$' }, i: { type: 'string', required: true, default: ' ' },
    };
    expect(Object.keys(askedParams(decls))).toEqual(['f']);
    const { params, used } = fillParams(decls, {});
    expect(params).toEqual({ a: 'sample', b: 1, c: false, d: 'x', e: ['sample'], i: 'sample' });
    expect(used.map((u) => u.from)).toEqual(['sample', 'sample', 'sample', 'sample', 'sample', 'empty', 'default', 'empty', 'sample']);
    expect(typedErrors(askedParams(decls), {})).toEqual({ f: 'required' });
    expect(typedErrors(askedParams(decls), { f: 'z' })).toEqual({});
  });
});
