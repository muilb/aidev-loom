// @vitest-environment jsdom
// T-03-19: tab Kiểm tra của màn session (F03 R6, F08 §5) trên engine giả.
import { ApiFailure, apiError, type CheckRunView, type Id, type StepView } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeCheckResult, fakeCheckRun, fakeImplementChecks, registerFakeChecks } from '../fake/checks.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeImplementSteps, registerFakeSteps } from '../fake/steps.ts';
import { fakeId, registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { SessionView } from '../view/SessionView.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const S = fakeSession({ n: 1, title: 'Thêm validate email', state: 'running' });

function setup(opts: { runs?: CheckRunView[]; steps?: StepView[]; lng?: 'vi' | 'ja' } = {}) {
  const engine = createFakeEngine();
  const store = new Map<Id, CheckRunView[]>([[S.id, opts.runs ?? fakeImplementChecks()]]);
  engine.handle('session.get', () => S);
  registerFakeTranscript(engine, new Map([[S.id, []]]));
  registerFakeChecks(engine, store);
  if (opts.steps) registerFakeSteps(engine, new Map([[S.id, opts.steps]]));
  const r = renderWithEngine(<SessionView sessionId={S.id} />, { engine, ...(opts.lng ? { lng: opts.lng } : {}) });
  return { ...r, engine, store, user: userEvent.setup() };
}

const block = (name: string) => screen.getByRole('region', { name });
const stepButton = (strip: HTMLElement, id: string) => {
  const b = strip.querySelector<HTMLButtonElement>(`[data-step="${id}"]`);
  if (!b) throw new Error(`không thấy bước ${id}`);
  return b;
};
const checkCalls = (engine: ReturnType<typeof createFakeEngine>) => engine.calls.filter((c) => c.name === 'session.checks');

describe('Tab Kiểm tra (F03 R6, T-03-19)', () => {
  it('mỗi lần chạy một khối: check ✓ / ✕ / ⟳ cache, thời lượng, summary, findings file:line + mức độ, output bung được', async () => {
    const { user } = setup();
    await user.click(await screen.findByRole('tab', { name: 'Kiểm tra' }));
    const regions = screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'));
    expect(regions).toEqual(['policy · lần thử 1', 'test · lần thử 2', 'test · lần thử 1']);
    const t2 = block('test · lần thử 2');
    expect(t2.querySelector('h3')?.textContent).toContain('✕');
    expect(t2.querySelector('h3')?.textContent).toContain('trượt');
    expect(t2.querySelector('h3')?.textContent).toContain('commit c0ffee1');
    const [lint, unit] = within(t2).getAllByRole('listitem').filter((li) => li.classList.contains('ck-check'));
    expect(lint?.querySelector('.ck-line')?.textContent).toBe('⟳đạt (dùng lại kết quả cache): lint0:00⟳ cache');
    expect(unit?.querySelector('.ck-line')?.textContent).toBe('✕không đạt: unit0:31exit 1');
    expect(within(t2).getByText('410 passed, 2 failed')).toBeTruthy();
    const rows = within(within(t2).getByRole('table', { name: '2 finding' })).getAllByRole('row');
    expect(rows.map((tr) => [...tr.children].map((c) => c.textContent))).toEqual([
      ['Mức độ', 'Vị trí', 'Nội dung'],
      ['lớn', 'src/validate/email.test.ts:12', 'expected true, got false'],
      ['thông tin', '—', 'Chạy 412 test'],
    ]);
    const output = t2.querySelector('details');
    expect(output?.open).toBe(false);
    await user.click(within(t2).getByText('Output (chỉ phần cuối)'));
    expect(output?.open).toBe(true);
    expect(output?.querySelector('pre')?.textContent).toContain('✕ rejects "a@"');
  });

  it('F03 R6: lần chạy cũ của một bước thu thành một dòng, bấm để mở; có lần mới hơn thì lần trước đó cũng thu lại', async () => {
    const { engine, store, user } = setup();
    await user.click(await screen.findByRole('tab', { name: 'Kiểm tra' }));
    const old = block('test · lần thử 1');
    const toggle = within(old).getByRole('button', { name: /test · lần thử 1: / });
    expect([toggle.getAttribute('aria-expanded'), old.querySelector('.ck-check')]).toEqual(['false', null]);
    expect(within(block('test · lần thử 2')).queryByRole('button')).toBeNull();
    expect(within(block('policy · lần thử 1')).queryByRole('button')).toBeNull();
    await user.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(within(old).getByText('flaky')).toBeTruthy();
    await user.click(toggle);
    expect(old.querySelector('.ck-check')).toBeNull();
    store.set(S.id, [fakeCheckRun('test', 9, [fakeCheckResult('unit')], { attempt: 3 }), ...fakeImplementChecks()]);
    act(() => engine.emit(`session:${S.id}`, [{ type: 'event', event: { id: 2, ts: 2_001, sessionId: S.id, type: 'check_result', actor: 'check', payload: {} } }]));
    expect((await screen.findByRole('region', { name: 'test · lần thử 3' })).querySelector('.ck-check')).toBeTruthy();
    expect(block('test · lần thử 2').querySelector('.ck-check')).toBeNull();
  });

  it('khối policy: bảng vi phạm (quy tắc, file, chi tiết), "có thể sai" cho quy tắc heuristic, nhãn "tự động"', async () => {
    const { user } = setup();
    await user.click(await screen.findByRole('tab', { name: 'Kiểm tra' }));
    const p = block('policy · lần thử 1');
    expect(p.querySelector('h3')?.textContent).toContain('tự động');
    const rows = within(within(p).getByRole('table', { name: '2 vi phạm policy' })).getAllByRole('row');
    expect(rows.map((r) => r.textContent)).toEqual([
      'Quy tắcFileChi tiết',
      'protected_paths.github/workflows/ci.ymlFile thuộc đường dẫn bảo vệ .github/**',
      'tests.forbid_new_skipcó thể saisrc/a.test.tsThêm test bị bỏ qua',
    ]);
  });

  it('lần chạy chưa xong → "Chưa có kết quả."; session chưa có lần chạy nào → câu báo trống', async () => {
    const { user } = setup({ runs: [fakeCheckRun('test', 7, null)] });
    await user.click(await screen.findByRole('tab', { name: 'Kiểm tra' }));
    expect(block('test · lần thử 1').querySelector('h3')?.textContent).toContain('▶');
    expect(screen.getByText('Chưa có kết quả.')).toBeTruthy();
    cleanup();
    const r = setup({ runs: [] });
    await r.user.click(await screen.findByRole('tab', { name: 'Kiểm tra' }));
    expect(screen.getByText('Chưa có lần chạy check / policy / review nào.')).toBeTruthy();
  });

  it('bấm bước ở dải bước → chỉ lần chạy của bước đó; bước không phải check → câu báo; dòng lọc vẫn hiện', async () => {
    const steps = fakeImplementSteps().map((s) => (s.stepId === 'test' ? { ...s, lastStepRunId: fakeId(5, '01R') } : s));
    const { engine, user } = setup({ steps });
    await user.click(await screen.findByRole('tab', { name: 'Kiểm tra' }));
    const strip = await screen.findByRole('navigation', { name: 'Dải bước' });
    await user.click(stepButton(strip, 'test'));
    await waitFor(() => expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['test · lần thử 2']));
    expect(checkCalls(engine).some((c) => (c.input as { stepRunId?: string }).stepRunId === fakeId(5, '01R'))).toBe(true);
    expect(screen.getByRole('tab', { name: 'Kiểm tra' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('Đang lọc theo bước test.')).toBeTruthy();
    await user.click(stepButton(strip, 'plan'));
    expect(await screen.findByText('Bước này không có kết quả check / policy / review.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Bỏ lọc' }));
    await waitFor(() => expect(screen.getAllByRole('region')).toHaveLength(3));
  });

  it('phân trang 20 lần chạy mỗi trang, "Tải thêm" lấy trang sau', async () => {
    const runs = Array.from({ length: 25 }, (_, i) => fakeCheckRun('test', 124 - i, [fakeCheckResult('unit')], { attempt: 25 - i }));
    const { user } = setup({ runs });
    await user.click(await screen.findByRole('tab', { name: 'Kiểm tra' }));
    expect(screen.getAllByRole('region')).toHaveLength(20);
    await user.click(screen.getByRole('button', { name: 'Tải thêm' }));
    await waitFor(() => expect(screen.getAllByRole('region')).toHaveLength(25));
    expect(screen.queryByRole('button', { name: 'Tải thêm' })).toBeNull();
  });

  it('làm mới theo event check_result / policy_override, không poll', async () => {
    const { engine, store, user } = setup();
    await user.click(await screen.findByRole('tab', { name: 'Kiểm tra' }));
    const n = checkCalls(engine).length;
    store.set(S.id, [fakeCheckRun('test', 9, [fakeCheckResult('unit')], { attempt: 3 }), ...fakeImplementChecks()]);
    act(() => engine.emit(`session:${S.id}`, [{ type: 'event', event: { id: 1, ts: 2_000, sessionId: S.id, type: 'agent_turn', actor: 'agent:coder', payload: {} } }]));
    expect(checkCalls(engine)).toHaveLength(n);
    act(() => engine.emit(`session:${S.id}`, [{ type: 'event', event: { id: 2, ts: 2_001, sessionId: S.id, type: 'check_result', actor: 'check', payload: {} } }]));
    expect(await screen.findByRole('region', { name: 'test · lần thử 3' })).toBeTruthy();
    store.set(S.id, [fakeCheckRun('test', 10, [fakeCheckResult('unit')], { attempt: 4 }), ...(store.get(S.id) ?? [])]);
    act(() => engine.emit(`session:${S.id}`, [{ type: 'event', event: { id: 3, ts: 2_002, sessionId: S.id, type: 'policy_override', actor: 'user', payload: {} } }]));
    expect(await screen.findByRole('region', { name: 'test · lần thử 4' })).toBeTruthy();
  });

  it('làm mới lỗi khi đã có dữ liệu → giữ kết quả cũ, báo lỗi phía trên', async () => {
    const { engine, user } = setup();
    await user.click(await screen.findByRole('tab', { name: 'Kiểm tra' }));
    engine.handle('session.checks', () => {
      throw new ApiFailure(apiError('internal', 'hỏng'));
    });
    act(() => engine.emit(`session:${S.id}`, [{ type: 'event', event: { id: 2, ts: 2_001, sessionId: S.id, type: 'check_result', actor: 'check', payload: {} } }]));
    expect((await screen.findByRole('alert')).textContent).toBe('Không tải được kết quả kiểm tra (internal).');
    expect(screen.getAllByRole('region')).toHaveLength(3);
  });

  it('tải theo bước lỗi → báo lỗi, không hiện kết quả của bộ lọc cũ hay "đang tải" mãi', async () => {
    const steps = fakeImplementSteps().map((s) => (s.stepId === 'test' ? { ...s, lastStepRunId: fakeId(5, '01R') } : s));
    const { engine, user } = setup({ steps });
    await user.click(await screen.findByRole('tab', { name: 'Kiểm tra' }));
    engine.handle('session.checks', ({ stepRunId }) => {
      if (stepRunId !== undefined) throw new ApiFailure(apiError('internal', 'hỏng'));
      return { items: [], nextCursor: null };
    });
    await user.click(stepButton(await screen.findByRole('navigation', { name: 'Dải bước' }), 'test'));
    expect((await screen.findByRole('alert')).textContent).toBe('Không tải được kết quả kiểm tra (internal).');
    expect(screen.queryAllByRole('region')).toHaveLength(0);
  });

  it('lần tải đầu lỗi, engine trả lời chậm: làm mới không gỡ tab Kiểm tra (không nhảy về Hội thoại)', async () => {
    const { engine, user } = setup();
    engine.handle('session.checks', async () => {
      await new Promise((r) => setTimeout(r, 40));
      throw new ApiFailure(apiError('internal', 'hỏng'));
    });
    await user.click(await screen.findByRole('tab', { name: 'Kiểm tra' }, { timeout: 500 }));
    expect((await screen.findByRole('alert')).textContent).toBe('Không tải được kết quả kiểm tra (internal).');
    const calls = checkCalls(engine).length;
    act(() => engine.emit(`session:${S.id}`, [{ type: 'event', event: { id: 2, ts: 2_001, sessionId: S.id, type: 'check_result', actor: 'check', payload: {} } }]));
    await waitFor(() => expect(checkCalls(engine).length).toBeGreaterThan(calls));
    expect(screen.getByRole('tab', { name: 'Kiểm tra' }).getAttribute('aria-selected')).toBe('true');
    await new Promise((r) => setTimeout(r, 60));
    expect(screen.getByRole('tab', { name: 'Kiểm tra' }).getAttribute('aria-selected')).toBe('true');
  });

  it('engine chưa có session.checks (unsupported) → không có tab Kiểm tra', async () => {
    const engine = createFakeEngine();
    engine.handle('session.get', () => S);
    registerFakeTranscript(engine, new Map([[S.id, []]]));
    renderWithEngine(<SessionView sessionId={S.id} />, { engine });
    await waitFor(() => expect(engine.calls.some((c) => c.name === 'session.checks')).toBe(true));
    await screen.findByRole('tab', { name: 'Hội thoại' });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('tab', { name: 'Kiểm tra' })).toBeNull();
  });

  it('đường dẫn trong finding / bảng policy bọc <bdi>, ký tự vô hình hiện ra; output hiện ký tự đảo hướng', async () => {
    const evil = 'src/ok\u202Etxt.exe';
    const run = fakeCheckRun('test', 1, [
      fakeCheckResult('unit', { status: 'failed', exitCode: 1, findings: [{ file: evil, line: 3, severity: 'major', message: 'sai\u2066 ở đây' }], outputTail: 'FAIL\u202E x\u200B\u{E0041}\tend' }),
    ]);
    const base = fakeImplementChecks()[0];
    if (base?.uses !== 'policy' || base.output === null) throw new Error('fixture policy');
    const policy: CheckRunView = { ...base, output: { ...base.output, violations: [{ rule: 'protected_paths', file: 'a\u200Bb', detail: 'x\u202Ey', heuristic: false }] } };
    const { user } = setup({ runs: [policy, run] });
    await user.click(await screen.findByRole('tab', { name: 'Kiểm tra' }));
    const loc = document.querySelector('.ck-loc bdi');
    expect(loc?.textContent).toBe('src/ok⟨U+202E⟩txt.exe:3');
    expect(document.querySelector('.ck-msg')?.textContent).toBe('sai⟨U+2066⟩ ở đây');
    expect(document.querySelector('.ck-output pre')?.textContent).toBe('FAIL⟨U+202E⟩ x⟨U+200B⟩⟨U+E0041⟩\tend');
    const row = within(screen.getByRole('table', { name: '1 vi phạm policy' })).getAllByRole('row')[1];
    expect(row?.querySelector('bdi')?.textContent).toBe('a⟨U+200B⟩b');
    expect(row?.textContent).toContain('x⟨U+202E⟩y');
  });

  it('JA: nhãn tab, khối, cache, mức độ', async () => {
    const { user } = setup({ lng: 'ja' });
    await user.click(await screen.findByRole('tab', { name: 'チェック' }));
    const t2 = block('test · 試行 2');
    expect(t2.textContent).toContain('⟳ キャッシュ');
    expect(t2.textContent).toContain('重要');
    expect(within(block('policy · 試行 1')).getByText('誤検知の可能性')).toBeTruthy();
  });
});
