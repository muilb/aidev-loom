// @vitest-environment jsdom
// T-12-36: Settings › Giới hạn trên engine giả (F12 R8, R9).
import { BudgetSettingsSchema, type BudgetSettings } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { FakeHandlers } from '../src/dev/fake-engine.ts';
import { createFakeAgents, fakeProvider } from '../src/screens/settings/fake-agents.ts';
import { createFakeUsage } from '../src/screens/settings/fake-usage.ts';
import { checkBudgetSettings, checkSlots, type BudgetDraft } from '../src/screens/settings/limits-model.ts';
import { STATUS_FLUSH_MS } from '../src/shell/status/useCoalescedTopic.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);

const BUDGET: BudgetSettings = {
  chat: { tokens: 300_000, turns: 40, minutes: null },
  session: { tokens: 2_000_000, turns: 200, minutes: 240 },
  tree: { tokens: 20_000_000, turns: 2_000 },
};
const claude = { ...fakeProvider('claude'), turns: { running: 1, waiting: 0, maxConcurrent: 2 }, rateLimited24h: 3 };

async function setup(lng: 'vi' | 'ja' = 'vi', extra: FakeHandlers = {}) {
  const settings = seededSettings({ lastScreen: 'settings', settings: { category: 'limits' } }, lng);
  const agents = createFakeAgents({ providers: [claude, fakeProvider('codex', {}, false)] });
  const { engine, queryClient } = await renderInShell({ ...settings.handlers, ...agents.handlers, ...createFakeUsage(), ...extra }, lng);
  const user = userEvent.setup();
  const replace = async (el: HTMLElement, v: string) => {
    await user.clear(el);
    if (v !== '') await user.type(el, v);
  };
  const updates = () => engine.calls.filter((c) => c.name === 'settings.update').map((c) => c.input as Record<string, unknown>).filter((i) => !('ui' in i));
  return { settings, engine, queryClient, user, replace, updates };
}

const parallel = async () => within(await screen.findByRole('form', { name: 'Chạy song song' }));
const budget = async () => within(await screen.findByRole('form', { name: 'Budget' }));
const save = (form: ReturnType<typeof within>) => form.getByRole('button', { name: 'Lưu' }) as HTMLButtonElement;
const hintOf = (el: HTMLElement) => document.getElementById(el.getAttribute('aria-describedby') ?? '')?.textContent;

describe('Settings › Giới hạn › Chạy song song (T-12-36)', () => {
  it('AC-12-05 (UI): maxParallel 0 / 9 / không phải số nguyên → lỗi tại ô, không lưu được; 8 → lưu đúng khoá đã đổi', async () => {
    const env = await setup();
    const form = await parallel();
    const input = form.getByRole('textbox', { name: 'Số session chạy cùng lúc' });
    expect(input).toHaveProperty('value', '2');
    expect(save(form).disabled).toBe(true);
    for (const bad of ['0', '9', '1.5', '']) {
      await env.replace(input, bad);
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(hintOf(input)).toBe('Nhập số nguyên từ 1 đến 8.');
      expect(save(form).disabled).toBe(true);
      await env.user.type(input, '{Enter}');
    }
    expect(env.updates()).toEqual([]);
    await env.replace(input, '8');
    await env.user.click(save(form));
    expect(await form.findByText('Đã lưu.')).toBeTruthy();
    expect(env.updates()).toEqual([{ limits: { maxParallel: 8 } }]);
    expect(env.settings.current().limits.maxParallel).toBe(8);
    expect(save(form).disabled).toBe(true);
  });

  it('AC-12-24 (UI): maxConcurrent theo provider; đổi lần lượt hai provider không làm mất provider kia', async () => {
    const env = await setup();
    const form = await parallel();
    await env.replace(await form.findByRole('textbox', { name: 'Số lượt agent Claude chạy cùng lúc' }), '4');
    await env.user.click(save(form));
    await waitFor(() => expect(env.settings.current().limits.providers).toEqual({ claude: { maxConcurrent: 4 } }));
    await env.replace(form.getByRole('textbox', { name: 'Số lượt agent Codex chạy cùng lúc' }), '1');
    await env.user.click(save(form));
    await waitFor(() => expect(env.settings.current().limits.providers).toEqual({ claude: { maxConcurrent: 4 }, codex: { maxConcurrent: 1 } }));
  });

  it('AC-12-24 (UI), F12 R8: số lượt đang chạy / đang chờ theo topic `slots`, số lần 429 đọc lại khi provider vừa bị giới hạn', async () => {
    let limited = 3;
    const env = await setup('vi', { 'providers.status': () => ({ items: [{ ...claude, rateLimited24h: limited }] }) });
    const form = await parallel();
    expect(await form.findByText('Đang chạy 1 · Đang chờ 0 · Bị giới hạn tốc độ (429) 3 lần trong 24 giờ qua')).toBeTruthy();
    const push = (rateLimitedUntil: number | null) =>
      act(() => env.engine.emit('slots', [{ type: 'slots', running: 4, maxParallel: 4, queued: 0, providers: [{ provider: 'claude', running: 2, waiting: 2, max: 2, rateLimitedUntil }] }]));
    push(null);
    expect(await form.findByText('Đang chạy 2 · Đang chờ 2 · Bị giới hạn tốc độ (429) 3 lần trong 24 giờ qua')).toBeTruthy();
    limited = 4;
    push(Date.now() + 5_000);
    expect(await form.findByText(/\(429\) 4 lần/)).toBeTruthy();
  });

  it('T-03-38: provider bị giới hạn khi lần đọc đầu còn dở → số lần 429 vẫn là số mới', async () => {
    let limited = 3;
    const held: (() => void)[] = [];
    const env = await setup('vi', {
      'providers.status': () => {
        const answer = { items: [{ ...claude, rateLimited24h: limited }] };
        return limited === 3 ? new Promise((ok) => held.push(() => ok(answer))) : answer;
      },
    } as FakeHandlers);
    const form = await parallel();
    await waitFor(() => expect(held.length).toBeGreaterThan(0));
    limited = 4;
    act(() => env.engine.emit('slots', [{ type: 'slots', running: 1, maxParallel: 4, queued: 0, providers: [{ provider: 'claude', running: 1, waiting: 0, max: 2, rateLimitedUntil: Date.now() + 5_000 }] }]));
    // Số lượt gộp mỗi STATUS_FLUSH_MS rồi mới tới màn.
    await act(() => new Promise((ok) => setTimeout(ok, STATUS_FLUSH_MS + 50)));
    await act(async () => held.forEach((go) => go()));
    expect(await form.findByText(/\(429\) 4 lần/)).toBeTruthy();
  });

  it('F12 R8: không đọc được providers.status → báo mã lỗi, vẫn sửa được hai ô chung; engine từ chối lưu → hiện mã, giữ giá trị đang gõ', async () => {
    const env = await setup('vi', {
      'providers.status': () => {
        throw { error: { code: 'internal', message: 'x' } };
      },
    });
    const form = await parallel();
    expect(await form.findByText('Không đọc được trạng thái provider (mã internal).')).toBeTruthy();
    env.engine.handle('settings.update', () => {
      throw { error: { code: 'invalid_input', message: 'x' } };
    });
    const input = form.getByRole('textbox', { name: 'Số session có worktree chạy cùng lúc trong một project' });
    await env.replace(input, '5');
    await env.user.click(save(form));
    expect(await form.findByText('Không lưu được (mã invalid_input).')).toBeTruthy();
    expect(input).toHaveProperty('value', '5');
  });

  it('checkSlots: gõ lại đúng giá trị đang lưu → không có gì để gửi; giữ provider không còn trong registry', () => {
    const limits = { maxParallel: 2, maxPerProject: 2, providers: { old: { maxConcurrent: 3 } } };
    expect(checkSlots({ maxParallel: '2', 'provider:claude': '2' }, limits).patch).toBeUndefined();
    expect(checkSlots({ 'provider:claude': '1', 'provider:codex': '3' }, limits).patch).toEqual({ providers: { old: { maxConcurrent: 3 }, claude: { maxConcurrent: 1 }, codex: { maxConcurrent: 3 } } });
  });
});

describe('Settings › Giới hạn › Budget (T-12-36)', () => {
  it('AC-12-07 (UI), F12 R9: nâng trần token của session tới trần cứng 10.000.000; vượt → lỗi tại ô', async () => {
    const env = await setup();
    const form = await budget();
    const tokens = within(form.getByRole('group', { name: 'Trần của mỗi session' })).getByRole('textbox', { name: 'Token' });
    await env.replace(tokens, '10000001');
    expect(hintOf(tokens)).toBe('Vượt trần 10.000.000.');
    expect(save(form).disabled).toBe(true);
    await env.replace(tokens, '10000000');
    await env.user.click(save(form));
    expect(await form.findByText('Đã lưu. Áp dụng cho session mới; session đã tạo giữ budget cũ.')).toBeTruthy();
    expect(env.updates()).toEqual([{ budget: { session: { tokens: 10_000_000, turns: 200, minutes: 240 } } }]);
  });

  it('F12 R9: hạ trần session dưới mặc định chat → lỗi ở ô của chat; hạ cả hai → lưu trong một lần', async () => {
    const env = await setup();
    const form = await budget();
    const session = within(form.getByRole('group', { name: 'Trần của mỗi session' }));
    const chat = within(form.getByRole('group', { name: 'Mặc định của chat' }));
    await env.replace(session.getByRole('textbox', { name: 'Token' }), '200000');
    expect(hintOf(chat.getByRole('textbox', { name: 'Token' }))).toBe('Vượt trần 200.000.');
    expect(save(form).disabled).toBe(true);
    await env.replace(chat.getByRole('textbox', { name: 'Token' }), '100000');
    await env.replace(chat.getByRole('textbox', { name: 'Phút' }), '60');
    await env.user.click(save(form));
    await waitFor(() => expect(env.settings.current().budget).toEqual({ ...BUDGET, session: { ...BUDGET.session, tokens: 200_000 }, chat: { tokens: 100_000, turns: 40, minutes: 60 } }));
  });

  it('F12 R9 (T-12-25): engine trả budget_over_cap / tree_below_session theo mục → hiện tên mục và lý do', async () => {
    const env = await setup();
    env.engine.handle('settings.update', () => {
      throw { error: { code: 'invalid_input', message: 'x', reason: 'budget_over_cap', fieldErrors: { 'budget.chat': 'budget_over_cap', 'budget.tree': 'tree_below_session' } } };
    });
    const form = await budget();
    await env.replace(within(form.getByRole('group', { name: 'Trần của cây session' })).getByRole('textbox', { name: 'Token' }), '3000000');
    await env.user.click(save(form));
    expect(await form.findByText('Mặc định của chat: vượt trần cho phép. Trần của cây session: thấp hơn trần của mỗi session.')).toBeTruthy();
  });

  it('F12 R9: lưu xong → trần đang nhớ ở khung chat (`settings.get` không input) và Xem trước của Session mới bị đánh dấu cũ', async () => {
    const env = await setup();
    const form = await budget();
    const keys = [['settings.get'], ['workflow.preview', { id: 'chat' }]];
    for (const k of keys) env.queryClient.setQueryData(k, {});
    await env.replace(within(form.getByRole('group', { name: 'Mặc định của chat' })).getByRole('textbox', { name: 'Số lượt agent' }), '50');
    await env.user.click(save(form));
    for (const k of keys) await waitFor(() => expect(env.queryClient.getQueryState(k)?.isInvalidated).toBe(true));
  });

  it('checkBudgetSettings khớp BudgetSettingsSchema của contracts trên các giá trị biên', () => {
    const cases: BudgetDraft[] = [
      { 'session.tokens': '10000000' },
      { 'session.tokens': '10000001' },
      { 'session.turns': '200' },
      { 'session.turns': '201' },
      { 'session.minutes': '240' },
      { 'session.minutes': '241' },
      { 'session.minutes': '' },
      { 'session.minutes': '30', 'chat.minutes': '31' },
      { 'chat.minutes': '' },
      { 'chat.tokens': '2000000' },
      { 'chat.tokens': '2000001' },
      { 'chat.turns': '0' },
      { 'chat.tokens': '1.5' },
      { 'tree.tokens': '20000000' },
      { 'tree.tokens': '20000001' },
      { 'tree.tokens': '2000000' },
      { 'tree.tokens': '1999999' },
      { 'tree.turns': '199' },
      { 'tree.turns': '2001' },
      { 'tree.tokens': '5000000', 'session.tokens': '5000001' },
    ];
    for (const draft of cases) {
      const next = structuredClone(BUDGET) as unknown as Record<string, Record<string, number | null>>;
      for (const [k, raw] of Object.entries(draft)) {
        const [s, f] = k.split('.') as [string, string];
        (next[s] as Record<string, number | null>)[f] = raw === '' ? null : Number(raw);
      }
      const { errors } = checkBudgetSettings(draft, BUDGET);
      expect([draft, Object.keys(errors).length === 0]).toEqual([draft, BudgetSettingsSchema.safeParse(next).success]);
    }
    expect(checkBudgetSettings({ 'chat.turns': '40' }, BUDGET).patch).toBeUndefined();
    // Ô trần session sai không kéo lỗi sang chat / cây.
    expect(Object.keys(checkBudgetSettings({ 'session.tokens': '99999999' }, BUDGET).errors)).toEqual(['session.tokens']);
  });
});

describe('Settings › Giới hạn › Token đã dùng (T-12-36)', () => {
  it('F12 R9, 02 §14.2: hiện riêng từng loại token theo provider trong 24 giờ, input trừ phần cache, có dòng tổng', async () => {
    const usage = createFakeUsage([
      { key: 'claude', turns: 3, input: 1_000, output: 50, cacheRead: 600, cacheWrite: 300 },
      { key: 'codex', turns: 1, input: 200, output: 10, cacheRead: 0, cacheWrite: 0 },
    ]);
    const env = await setup('vi', usage);
    const table = await screen.findByRole('table', { name: 'Token đã dùng trong 24 giờ qua' });
    const rows = within(table).getAllByRole('row').map((r) => [...r.children].map((c) => c.textContent));
    expect(rows).toEqual([
      ['Provider', 'Input không cache', 'Ghi cache', 'Đọc cache', 'Output', 'Tính vào budget'],
      ['Claude', '100', '300', '600', '50', '510'],
      ['Codex', '200', '0', '0', '10', '210'],
      ['Tổng', '300', '300', '600', '60', '720'],
    ]);
    const input = env.engine.calls.find((c) => c.name === 'usage.report')?.input as { groupBy: string; range: { from: number; to: number } };
    expect(input.groupBy).toBe('provider');
    expect(input.range.to - input.range.from).toBe(86_400_000);
  });

  it('chưa có lượt nào / engine chưa có usage.report / lỗi khác', async () => {
    await setup('vi', createFakeUsage([]));
    expect(await screen.findByText('Không có lượt agent nào trong 24 giờ qua.')).toBeTruthy();
    cleanup();
    const fail = (code: 'unsupported' | 'internal') => ({
      'usage.report': () => {
        throw { error: { code, message: 'x' } };
      },
    });
    await setup('vi', fail('unsupported'));
    expect(await screen.findByText('Chưa có số liệu.')).toBeTruthy();
    cleanup();
    await setup('vi', fail('internal'));
    expect(await screen.findByText('Không đọc được số liệu token (mã internal).')).toBeTruthy();
  });

  it('tiếng Nhật: tiêu đề, nhãn, lỗi khoảng', async () => {
    const env = await setup('ja');
    const form = within(await screen.findByRole('form', { name: '並列実行' }));
    await env.replace(form.getByRole('textbox', { name: '同時に実行するセッション数' }), '9');
    expect(form.getByText('1～8 の整数を入力してください。')).toBeTruthy();
    expect(screen.getByRole('group', { name: 'セッションごとの上限' })).toBeTruthy();
    expect(await screen.findByRole('columnheader', { name: 'キャッシュ読み取り' })).toBeTruthy();
  });
});

describe('Settings › Giới hạn: hàng lưu (T-12-55, F12 R25)', () => {
  it('F12 R25: mỗi thẻ đếm riêng số thay đổi; ô sai thì Lưu tắt nhưng Hoàn tác được; Hoàn tác về giá trị đang lưu, không gửi gì', async () => {
    const env = await setup();
    const [slots, money] = [await parallel(), await budget()];
    const undo = (f: typeof slots) => f.getByRole('button', { name: 'Hoàn tác' }) as HTMLButtonElement;
    const token = within(money.getByRole('group', { name: 'Trần của mỗi session' })).getByRole('textbox', { name: 'Token' });
    expect(slots.getByText('Chưa có thay đổi')).toBeTruthy();
    expect(undo(slots).disabled).toBe(true);
    await env.replace(slots.getByRole('textbox', { name: 'Số session chạy cùng lúc' }), '9');
    await env.replace(slots.getByRole('textbox', { name: 'Số session có worktree chạy cùng lúc trong một project' }), '3');
    await env.replace(token, '10000001');
    expect(slots.getByText('2 thay đổi chưa lưu')).toBeTruthy();
    expect(money.getByText('1 thay đổi chưa lưu')).toBeTruthy();
    expect([save(slots).disabled, save(money).disabled]).toEqual([true, true]);
    await env.user.click(undo(slots));
    expect(slots.getByRole('textbox', { name: 'Số session chạy cùng lúc' })).toHaveProperty('value', '2');
    expect(token).toHaveProperty('value', '10.000.001');
    await env.user.click(undo(money));
    expect(token).toHaveProperty('value', '2.000.000');
    expect(env.updates()).toEqual([]);
  });

  it('F12 R25: lưu lỗi → câu lỗi ở hàng lưu; Hoàn tác bỏ cả câu lỗi', async () => {
    const env = await setup('vi', {
      'settings.update': () => {
        throw { error: { code: 'internal', message: 'x' } };
      },
    });
    for (const [form, box, value] of [
      [await parallel(), 'Số session chạy cùng lúc', '3'],
      [await budget(), 'Token', '1500000'],
    ] as const) {
      await env.replace(form.getAllByRole('textbox', { name: box })[0] as HTMLElement, value);
      await env.user.click(save(form));
      expect(await form.findByText(/internal/)).toBeTruthy();
      await env.user.click(form.getByRole('button', { name: 'Hoàn tác' }));
      expect(form.getByText('Chưa có thay đổi')).toBeTruthy();
    }
  });
});

describe('Settings › Giới hạn: giữ bản nháp (T-12-52, F12 R25)', () => {
  const nav = (name: string) => screen.findByRole('button', { name });
  const maxParallel = async () => (await parallel()).getByRole('textbox', { name: 'Số session chạy cùng lúc' });
  const tokens = async () => within((await budget()).getByRole('group', { name: 'Trần của mỗi session' })).getByRole('textbox', { name: 'Token' });

  it('AC-12-43: sửa hai nhóm rồi qua danh mục khác, qua màn Audit và quay lại → không hỏi, còn dấu "chưa lưu" và đúng nội dung', async () => {
    const env = await setup();
    await env.replace(await maxParallel(), '9');
    await env.replace(await tokens(), '1500000');
    await env.user.click(await nav('Bảo mật'));
    expect(screen.queryByRole('form', { name: 'Budget' })).toBeNull();
    expect(await nav('Giới hạn chưa lưu')).toBeTruthy();
    await env.user.click(within(screen.getByRole('navigation')).getByRole('button', { name: /^Audit/ }));
    await env.user.click(within(screen.getByRole('navigation')).getByRole('button', { name: /^Settings/ }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await env.user.click(await nav('Giới hạn chưa lưu'));
    expect(await maxParallel()).toHaveProperty('value', '9');
    expect((await maxParallel()).getAttribute('aria-invalid')).toBe('true');
    expect(await tokens()).toHaveProperty('value', '1.500.000');
    expect(env.updates()).toEqual([]);
  });

  it('F12 R25: gõ lại giá trị đang lưu, hoặc lưu xong → hết dấu "chưa lưu"', async () => {
    const env = await setup();
    await env.replace(await maxParallel(), '3');
    expect(await nav('Giới hạn chưa lưu')).toBeTruthy();
    await env.replace(await maxParallel(), '2');
    expect(await nav('Giới hạn')).toBeTruthy();
    await env.replace(await maxParallel(), '3');
    await env.user.click(save(await parallel()));
    expect(await nav('Giới hạn')).toBeTruthy();
    expect(await maxParallel()).toHaveProperty('value', '3');
    await env.replace(await tokens(), '1500000');
    await env.user.click(save(await budget()));
    expect(await nav('Giới hạn')).toBeTruthy();
    expect(await tokens()).toHaveProperty('value', '1.500.000');
  });

  it('F12 R25: rời danh mục lúc đang lưu → lưu xong bản nháp vẫn được bỏ; lưu lỗi thì còn', async () => {
    let answer: (ok: boolean) => void = () => undefined;
    const settings = seededSettings({ lastScreen: 'settings', settings: { category: 'limits' } });
    const update = settings.handlers['settings.update'];
    if (!update) throw new Error('engine giả thiếu settings.update');
    const env = await setup('vi', {
      ...settings.handlers,
      'settings.update': async (input) => {
        if ('limits' in input && !(await new Promise<boolean>((r) => (answer = r)))) throw new Error('hỏng');
        return update(input);
      },
    });
    for (const [ok, name] of [[false, 'Giới hạn chưa lưu'], [true, 'Giới hạn']] as const) {
      await env.replace(await maxParallel(), '4');
      await env.user.click(save(await parallel()));
      await env.user.click(await nav('Bảo mật'));
      await act(async () => answer(ok));
      await env.user.click(await nav(name));
      expect(await maxParallel()).toHaveProperty('value', '4');
    }
  });
});
