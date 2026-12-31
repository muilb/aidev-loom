// @vitest-environment jsdom
// T-12-34: Settings › Agent Phase 2 trên engine giả — Codex trong chuỗi reviewer và trạng thái đăng nhập (AC-12-18 UI), cảnh
// báo ngay khi chuỗi rỗng / toàn mục không dùng được (AC-12-19 UI), chú thích "project X đang ghi đè" (AC-12-29 UI), reviewer
// `diversity` / `onUnavailable` (F12 R6b), dòng bị chặn bởi `readScope` (F12 R6), đích `provider:<id>` của khung (AC-16-05).
import { type AppSettings, DEFAULT_ROLE_ASSIGNMENTS, type ProviderStatus } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeRoles } from '../src/screens/projects/fake-roles.ts';
import { FAKE_PROJECT_IDS, createFakeProjects, defaultFakeProjects, fakeProject } from '../src/screens/projects/fake.ts';
import { chainProblem, rowStatus } from '../src/screens/settings/agent-model.ts';
import { createFakeAgents, fakeProvider } from '../src/screens/settings/fake-agents.ts';
import { openRole, renderInShell, roleRow, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);

const LAZY = { timeout: 5000 };
const CLAUDE = fakeProvider('claude');
/** Codex giả: không ghi file, không ép được phạm vi đọc (`readScope: 'none'`); model đầu catalog có alias `default` (T-12-21). */
const codex = (state: ProviderStatus['auth']['state']) =>
  fakeProvider('codex', { auth: { state, detail: 'chi tiết riêng' }, models: [{ id: 'gpt-5', alias: 'default', family: 'gpt-5', capabilities: { structuredOutput: true, effort: [] }, costTier: 'mid' }] }, false);
/** Thêm ba project giả nữa (tổng năm) cho chú thích nhiều project. */
const EXTRA = ['shop-admin', 'mobile', 'docs'].map((name, i) => fakeProject({ id: `01JF00000000000000000000E${i}`, name, path: `D:\\repos\\${name}` }));

interface Setup {
  providers?: ProviderStatus[];
  readScope?: AppSettings['security']['readScope'];
  category?: 'agent' | 'general';
  overrides?: readonly string[];
  extraProjects?: boolean;
}

async function setup({ providers = [CLAUDE, codex('missing')], readScope = 'worktree', category = 'agent', overrides = [], extraProjects = false }: Setup = {}) {
  const settings = seededSettings({ lastScreen: 'settings', settings: { category } });
  settings.handlers['settings.update']({ security: { readScope } });
  const projects = createFakeProjects(extraProjects ? [...defaultFakeProjects(), ...EXTRA] : undefined);
  for (const id of overrides) projects.handlers['project.update']({ projectId: id, settings: { agents: { roles: { reviewer: { chain: [{ provider: 'claude', model: 'opus' }] } } } } });
  const env = await renderInShell({
    ...settings.handlers,
    ...createFakeAgents({ providers }).handlers,
    ...projects.handlers,
    ...createFakeRoles({ settings: settings.current, projects: projects.list }).handlers,
  });
  const updates = () => env.engine.calls.filter((c) => c.name === 'settings.update').map((c) => c.input);
  return { ...env, settings, updates, user: userEvent.setup() };
}

const reviewer = () => openRole('Reviewer (review)');
const defaults = (box: HTMLElement) => within(within(box).getByRole('list', { name: 'Chuỗi mặc định' })).getAllByRole('listitem').map((li) => li.textContent);

describe('agent-model Phase 2 (T-12-34)', () => {
  it('F12 R6: bị chặn bởi readScope chỉ khi chỉ đọc trong worktree và provider không ép được; đăng nhập `unknown` không chặn', () => {
    const open = codex('ok');
    expect(rowStatus({ provider: 'codex', model: 'default' }, [open], undefined, 'worktree')).toBe('read_scope');
    expect(rowStatus({ provider: 'codex', model: 'default' }, [open], undefined, 'unrestricted')).toBe('ok');
    expect(rowStatus({ provider: 'codex', model: 'default' }, [open])).toBe('ok');
    expect(rowStatus({ provider: 'claude', model: 'opus' }, [CLAUDE], undefined, 'worktree')).toBe('ok');
    // Thứ tự như resolve của engine: chưa đăng nhập trước, rồi model, rồi phạm vi đọc.
    expect(rowStatus({ provider: 'codex', model: 'default' }, [codex('missing')], undefined, 'worktree')).toBe('not_logged_in');
    expect(rowStatus({ provider: 'codex', model: 'default' }, [codex('invalid')], undefined, 'worktree')).toBe('not_logged_in');
    expect(rowStatus({ provider: 'codex', model: 'nope' }, [open], undefined, 'worktree')).toBe('model_not_found');
    expect(rowStatus({ provider: 'claude', model: 'opus' }, [fakeProvider('claude', { auth: { state: 'unknown' } })])).toBe('auth_unknown');
  });

  it('AC-12-19: chainProblem — rỗng, toàn mục không dùng được, có mục dùng được (kể cả đăng nhập không rõ)', () => {
    expect(chainProblem([], [CLAUDE])).toBe('empty');
    expect(chainProblem([{ provider: 'codex', model: 'default' }, { provider: 'x', model: 'y' }], [CLAUDE, codex('missing')])).toBe('unusable');
    expect(chainProblem([{ provider: 'codex', model: 'default' }], [codex('ok')], undefined, 'worktree')).toBe('unusable');
    expect(chainProblem([{ provider: 'codex', model: 'default' }, { provider: 'claude', model: 'opus' }], [CLAUDE, codex('missing')])).toBeNull();
    expect(chainProblem([{ provider: 'claude', model: 'opus' }], [fakeProvider('claude', { auth: { state: 'unknown' } })])).toBeNull();
  });
});

describe('Settings › Agent Phase 2 (T-12-34)', () => {
  it('AC-12-18 (UI): Codex chưa đăng nhập ở danh sách provider và trong chuỗi reviewer mặc định, kèm hướng dẫn; không lộ chi tiết', async () => {
    await setup();
    const box = await reviewer();
    expect(defaults(box)).toEqual(['codex / default Chưa đăng nhập', 'claude / opus Dùng được', 'claude / sonnet Dùng được']);
    const item = screen.getByRole('listitem', { name: 'Codex' });
    expect(within(item).getByText('Chưa đăng nhập')).toBeTruthy();
    expect(within(item).getByText('codex login')).toBeTruthy();
    expect(screen.queryByText(/chi tiết riêng/)).toBeNull();
    // Còn mục Claude dùng được → không cảnh báo chuỗi.
    expect(within(box).queryByRole('alert')).toBeNull();
  });

  it('F12 R6: Codex đã đăng nhập nhưng app chỉ cho đọc trong worktree → "Bị chặn bởi phạm vi đọc"; bỏ giới hạn → dùng được', async () => {
    await setup({ providers: [CLAUDE, codex('ok')] });
    expect(defaults(await reviewer())[0]).toBe('codex / default Bị chặn bởi phạm vi đọc (readScope)');
    cleanup();
    await setup({ providers: [CLAUDE, codex('ok')], readScope: 'unrestricted' });
    expect(defaults(await reviewer())[0]).toBe('codex / default Dùng được');
  });

  it('AC-12-44: phạm vi đọc chỉ trong worktree → thẻ Codex có dòng lý do, dòng `codex / default` ở reviewer, planner, assistant màu cảnh báo; chưa đăng nhập → màu lỗi', async () => {
    const rows = async (label: string) => {
      const boxes = await Promise.all(['Reviewer (review)', 'Planner (lập kế hoạch)', 'Assistant (chat)'].map(roleRow));
      const badges = boxes.flatMap((b) => within(b).getAllByText(label));
      expect(badges).toHaveLength(3);
      for (const b of badges) expect(b.closest('li')?.textContent).toContain('codex / default');
      return new Set(badges.map((b) => b.className));
    };
    const reason = () => within(screen.getByRole('listitem', { name: 'Codex' })).queryByText(/phạm vi đọc đang là "Chỉ trong worktree".*Projects › Bảo mật/);
    const env = await setup({ providers: [CLAUDE, codex('ok')] });
    expect(await rows('Bị chặn bởi phạm vi đọc (readScope)')).toEqual(new Set(['st-warn']));
    expect(reason()?.className).toBe('st-warn');
    expect(within(screen.getByRole('listitem', { name: 'Claude' })).queryByText(/phạm vi đọc/)).toBeNull();
    // Đổi ở Settings › Bảo mật: chuỗi giữ nguyên dòng Codex, chỉ đổi trạng thái.
    await act(async () => {
      env.settings.handlers['settings.update']({ security: { readScope: 'unrestricted' } });
      await env.queryClient.invalidateQueries({ queryKey: ['settings.get'] });
    });
    await waitFor(() => expect(reason()).toBeNull());
    const lines = await Promise.all(['Reviewer (review)', 'Planner (lập kế hoạch)', 'Assistant (chat)'].map(async (r) => within(await roleRow(r)).getAllByRole('listitem').map((l) => l.textContent).filter((x) => x.includes('codex / default'))));
    expect(lines).toEqual([['codex / default Đang dùng'], ['codex / default Dùng được'], ['codex / default Dùng được']]);
    expect(defaults(await reviewer())[0]).toBe('codex / default Dùng được');
    cleanup();
    await setup({ providers: [CLAUDE, codex('missing')] });
    // Thẻ provider cũng ghi "Chưa đăng nhập", nên chỉ xét trong ba hàng vai trò.
    expect(await rows('Chưa đăng nhập')).toEqual(new Set(['st-error']));
    expect(reason()).toBeNull();
  });

  it('AC-12-19 (UI): xoá hết dòng → cảnh báo chuỗi rỗng ngay; chuỗi chỉ còn Codex chưa đăng nhập → cảnh báo không mục nào dùng được, trước khi lưu', async () => {
    const env = await setup();
    const box = await reviewer();
    await env.user.click(within(box).getByRole('button', { name: 'Thêm dòng' }));
    expect(within(box).queryByRole('alert')).toBeNull();
    await env.user.selectOptions(within(box).getByRole('combobox', { name: 'Provider dòng 1' }), 'codex');
    expect(within(box).getByRole('alert').textContent).toBe('Không mục nào trong chuỗi dùng được — session cần vai trò này sẽ không tạo được.');
    expect(env.updates()).toEqual([]);
    await env.user.click(within(box).getByRole('button', { name: 'Lưu' }));
    await waitFor(() => expect(env.settings.current().agents.roles.reviewer?.chain).toEqual([{ provider: 'codex', model: 'claude-opus-5-5' }]));
    const saved = await reviewer();
    expect(within(saved).getByRole('alert').textContent).toMatch(/Không mục nào/);
    await env.user.click(within(saved).getByRole('button', { name: 'Xoá dòng 1' }));
    expect(within(saved).getByRole('alert').textContent).toBe('Chuỗi trống — thêm ít nhất một dòng hoặc dùng mặc định.');
  });

  it('AC-12-19 (UI): chuỗi mặc định toàn mục không dùng được (mọi provider chưa đăng nhập) → cảnh báo ngay khi mở', async () => {
    await setup({ providers: [fakeProvider('claude', { auth: { state: 'missing' } }), codex('missing')] });
    expect(within(await roleRow('Reviewer (review)')).getByRole('alert').textContent).toMatch(/Không mục nào trong chuỗi dùng được/);
  });

  it('F12 R6b: diversity `none` phải xác nhận — huỷ thì không gửi gì; đồng ý → lưu kèm chuỗi đang dùng; onUnavailable `next` lưu ngay', async () => {
    const env = await setup();
    const box = await reviewer();
    const diversity = within(box).getByRole<HTMLSelectElement>('combobox', { name: 'Khác biệt với implementer' });
    expect(diversity.value).toBe('model');
    await env.user.selectOptions(diversity, 'none');
    const dlg = await screen.findByRole('alertdialog');
    expect(within(dlg).getByText(/dễ bỏ sót lỗi của chính model đó/)).toBeTruthy();
    await env.user.click(within(dlg).getByRole('button', { name: 'Huỷ' }));
    expect(env.updates()).toEqual([]);
    expect(diversity.value).toBe('model');

    await env.user.selectOptions(diversity, 'none');
    await env.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Bỏ yêu cầu' }));
    const chain = [{ provider: 'codex', model: 'default' }, { provider: 'claude', model: 'opus' }, { provider: 'claude', model: 'sonnet' }];
    await waitFor(() => expect(env.updates()).toEqual([{ agents: { roles: { reviewer: { chain, diversity: 'none' } } } }]));
    const after = await reviewer();
    await waitFor(() => expect(within(after).getByRole<HTMLSelectElement>('combobox', { name: 'Khác biệt với implementer' }).value).toBe('none'));
    expect(within(after).getByText('Reviewer có thể dùng cùng model với implementer.')).toBeTruthy();

    await env.user.selectOptions(within(after).getByRole('combobox', { name: 'Khi model lỗi lúc chạy (không dùng được / hết hạn mức)' }), 'next');
    await waitFor(() => expect(env.settings.current().agents.roles.reviewer).toEqual({ chain, diversity: 'none', onUnavailable: 'next' }));
    // Đổi sang `provider` không cần hỏi.
    await env.user.selectOptions(within(await reviewer()).getByRole('combobox', { name: 'Khác biệt với implementer' }), 'provider');
    await waitFor(() => expect(env.settings.current().agents.roles.reviewer?.diversity).toBe('provider'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    // Tuỳ chọn reviewer chỉ có ở reviewer.
    expect(within(await openRole('Implementer (viết code)')).queryByRole('combobox', { name: 'Khác biệt với implementer' })).toBeNull();
  });

  it('F12 R6b (T-12-51): implementer, planner chọn được onUnavailable, lưu kèm chuỗi đang dùng; sửa chuỗi sau đó giữ nguyên; assistant không có', async () => {
    const env = await setup();
    const UNAVAILABLE = 'Khi model lỗi lúc chạy (không dùng được / hết hạn mức)';
    const group = openRole;
    const pick = async (name: string) => within(await group(name)).getByRole<HTMLSelectElement>('combobox', { name: UNAVAILABLE });
    const names = { implementer: 'Implementer (viết code)', planner: 'Planner (lập kế hoạch)' } as const;
    for (const role of ['implementer', 'planner'] as const) {
      expect((await pick(names[role])).value).toBe('fail');
      expect(within(await group(names[role])).queryByRole('combobox', { name: 'Khác biệt với implementer' })).toBeNull();
      await env.user.selectOptions(await pick(names[role]), 'next');
      await waitFor(() => expect(env.settings.current().agents.roles[role]).toEqual({ chain: DEFAULT_ROLE_ASSIGNMENTS[role].chain, onUnavailable: 'next' }));
      await waitFor(async () => expect((await pick(names[role])).value).toBe('next'));
    }
    const box = await group(names.planner);
    await env.user.click(within(box).getByRole('button', { name: 'Xoá dòng 1' }));
    await env.user.click(within(box).getByRole('button', { name: 'Lưu' }));
    await waitFor(() => expect(env.settings.current().agents.roles.planner).toEqual({ chain: DEFAULT_ROLE_ASSIGNMENTS.planner.chain.slice(1), onUnavailable: 'next' }));
    expect(within(await group('Assistant (chat)')).queryByRole('combobox', { name: UNAVAILABLE })).toBeNull();
  });

  it('AC-12-29 (UI): project web-shop ghi đè chuỗi reviewer → Settings hiện "web-shop đang ghi đè", không có ô sửa theo project', async () => {
    await setup({ overrides: [FAKE_PROJECT_IDS.webShop] });
    const box = await roleRow('Reviewer (review)');
    const note = await within(box).findByText('web-shop đang ghi đè chuỗi này (sửa ở Projects › tab Agent của project).');
    expect(note.querySelectorAll('input, select, button, textarea')).toHaveLength(0);
    expect(within(await roleRow('Implementer (viết code)')).queryByText(/đang ghi đè/)).toBeNull();
    // Mọi ô trong khung vai trò là của cài đặt app: không ô nào mang tên project (sửa theo project chỉ ở màn Projects).
    for (const name of ['Implementer (viết code)', 'Reviewer (review)', 'Planner (lập kế hoạch)', 'Assistant (chat)']) {
      const groups = [await openRole(name), await roleRow(name)];
      const controls = groups.flatMap((g) => [...g.querySelectorAll<HTMLElement>('input, select, button, textarea')]);
      expect(controls.length).toBeGreaterThan(0);
      expect(controls.filter((c) => /web-shop/.test(`${c.getAttribute('aria-label') ?? ''} ${c.id} ${c.tagName === 'SELECT' ? '' : (c.textContent ?? '')}`))).toEqual([]);
      expect(groups.flatMap((g) => [...g.querySelectorAll('option')]).filter((o) => /web-shop/.test(o.textContent ?? ''))).toEqual([]);
    }
  });

  it('AC-12-29 (UI): nhiều project ghi đè → ba tên đầu + số còn lại; giao diện 日本語', async () => {
    const ids = [...Object.values(FAKE_PROJECT_IDS), ...EXTRA.map((p) => p.id)];
    const env = await setup({ overrides: ids, extraProjects: true });
    const box = await roleRow('Reviewer (review)');
    const n = ids.length;
    expect(n).toBe(5);
    expect(await within(box).findByText(new RegExp(`và ${n - 3} project khác đang ghi đè`))).toBeTruthy();
    await act(() => env.i18n.changeLanguage('ja'));
    expect(await screen.findByText(new RegExp(`ほか ${n - 3} 件のプロジェクトがこのチェーンを上書きしています`))).toBeTruthy();
    expect(within(await openRole('Reviewer（レビュー）')).getByRole('combobox', { name: 'implementer との違い' })).toBeTruthy();
  });

  it('AC-16-05 (Settings): bấm `codex chưa đăng nhập` trên thanh trạng thái → Settings › Agent, cuộn tới provider Codex và focus', async () => {
    const scroll = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    try {
      const env = await setup({ category: 'general' });
      await env.user.click(await screen.findByRole('button', { name: 'codex chưa đăng nhập' }, LAZY));
      const item = await screen.findByRole('listitem', { name: 'Codex' }, LAZY);
      await waitFor(() => expect(document.activeElement).toBe(item));
      expect(scroll.mock.contexts).toContain(item);
      // Bấm lại (đích mới) → tới lại; bấm Claude → tới Claude.
      (document.activeElement as HTMLElement).blur();
      await env.user.click(screen.getByRole('button', { name: 'codex chưa đăng nhập' }));
      await waitFor(() => expect(document.activeElement).toBe(item));
      await env.user.click(screen.getByRole('button', { name: 'claude ok' }));
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('listitem', { name: 'Claude' })));
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});
