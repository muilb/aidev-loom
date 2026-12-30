// @vitest-environment jsdom
// T-12-08: Settings › Agent trên engine giả.
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeProjects } from '../src/screens/projects/fake.ts';
import { assignmentToSave, eligibleModels, eligibleProviders, move, rowStatus } from '../src/screens/settings/agent-model.ts';
import { createFakeAgents, fakeProvider, fakeResolution } from '../src/screens/settings/fake-agents.ts';
import { openRole, renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);

const CLAUDE = fakeProvider('claude');
/** Provider giả `write: false`, chưa đăng nhập (AC-12-10, R5). */
const CODEX = fakeProvider('codex', { auth: { state: 'missing', detail: 'không có khoá' } }, false);

async function setup(claude = CLAUDE) {
  const settings = seededSettings({ lastScreen: 'settings', settings: { category: 'agent' } });
  const agents = createFakeAgents({ providers: [claude, CODEX], resolutions: [fakeResolution('implementer'), fakeResolution('reviewer')] });
  const { engine, i18n } = await renderInShell({ ...settings.handlers, ...agents.handlers, ...createFakeProjects().handlers });
  return { settings, agents, engine, i18n, user: userEvent.setup() };
}

/** Các dòng đang sửa: `provider / model`. */
const chainOf = (box: HTMLElement) =>
  within(within(box).getByRole('list', { name: /^Chuỗi agent/ })).queryAllByRole('listitem').map((li) => [within(li).getByRole('combobox', { name: /^Provider/ }), within(li).getByRole('combobox', { name: /^Model/ })].map((e) => (e as HTMLInputElement).value).join(' / '));
const group = openRole;

describe('agent-model (T-12-08)', () => {
  it('AC-12-10: implementer không liệt kê provider `write: false`; reviewer chỉ model có structuredOutput', () => {
    expect(eligibleProviders('implementer', [CLAUDE, CODEX]).map((p) => p.manifest.id)).toEqual(['claude']);
    expect(eligibleProviders('reviewer', [CLAUDE, CODEX]).map((p) => p.manifest.id)).toEqual(['claude', 'codex']);
    expect(eligibleModels('reviewer', CLAUDE).map((m) => m.alias)).toEqual(['opus', 'sonnet']);
    expect(eligibleModels('implementer', CLAUDE)).toHaveLength(3);
    expect(rowStatus({ provider: 'codex', model: 'x' }, [CLAUDE, CODEX])).toBe('not_logged_in');
    expect(rowStatus({ provider: 'claude', model: 'opus' }, [CLAUDE])).toBe('ok');
    expect(rowStatus({ provider: 'claude', model: 'nope' }, [CLAUDE])).toBe('model_not_found');
    expect(rowStatus({ provider: 'x', model: 'y' }, [CLAUDE])).toBe('unknown_provider');
    expect(move(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
  });
});

describe('Settings › Agent (T-12-08)', () => {
  it('F12 R5: provider từ registry + trạng thái đăng nhập + hướng dẫn, không hiện chi tiết khoá', async () => {
    await setup();
    expect(await screen.findByText('Codex')).toBeTruthy();
    // Chuỗi reviewer mặc định cũng ghi "Chưa đăng nhập" cạnh `codex / default` (T-12-34): xét trong mục provider.
    expect(within(screen.getByRole('listitem', { name: 'Codex' })).getByText('Chưa đăng nhập')).toBeTruthy();
    expect(screen.getByText(/Cách đăng nhập: Mở terminal và chạy lệnh dưới đây để đăng nhập Codex/)).toBeTruthy();
    expect(screen.queryByText(/không có khoá/)).toBeNull();
  });

  it('F12 R5: loginCommand hiện nguyên văn + nút sao chép → clipboard đúng lệnh; không có điều khiển nào chạy lệnh', async () => {
    const env = await setup();
    expect(await screen.findByText('codex login')).toBeTruthy();
    await env.user.click(screen.getByRole('button', { name: 'Sao chép lệnh codex login' }));
    expect(await navigator.clipboard.readText()).toBe('codex login');
    expect(await screen.findByText('Đã sao chép — dán vào terminal của bạn.')).toBeTruthy();
    // Provider đã đăng nhập (Claude) không hiện hướng dẫn; màn Settings không có nút "chạy" / "đăng nhập" (thanh trạng thái của khung chỉ hiện trạng thái).
    expect(screen.queryByText('claude login')).toBeNull();
    expect(within(screen.getByRole('main')).queryAllByRole('button', { name: /chạy|đăng nhập|run|login/i }).filter((b) => b.textContent !== 'Sao chép').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual([]);
    expect(env.engine.calls.some((c) => /login|exec|run/i.test(c.name))).toBe(false);
  });

  it('AC-12-41: giao diện 日本語 → hướng dẫn đăng nhập tiếng Nhật (từ loginHintKey), lệnh nguyên văn + nút sao chép', async () => {
    const env = await setup();
    await screen.findByText('codex login');
    await act(() => env.i18n.changeLanguage('ja'));
    expect(await screen.findByText(/ログイン方法： ターミナルを開き、下のコマンドを実行して Codex にログイン/)).toBeTruthy();
    expect(screen.getByText('codex login')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'コマンド codex login をコピー' })).toBeTruthy();
    expect(screen.getAllByText('Codex').length).toBeGreaterThan(0);
  });

  it('T-16-62: danh sách model đang đọc lần đầu → màn vẫn mở, sửa vai trò được, ô model báo đang đọc; đọc xong thì ghi lúc đọc', async () => {
    const env = await setup({ ...CLAUDE, models: [], modelsPending: true, modelsReadAt: null });
    const claude = await screen.findByRole('listitem', { name: 'Claude' });
    expect(await within(claude).findByText('Đang đọc danh sách model…')).toBeTruthy();
    const box = await group('Implementer (viết code)');
    await env.user.click(within(box).getByRole('button', { name: 'Thêm dòng' }));
    expect(within(box).getByText('Đang đọc danh sách model…')).toBeTruthy();
    env.engine.handle('providers.status', () => ({ items: [{ ...CLAUDE, modelsPending: true, modelsReadAt: 1 }, CODEX] }));
    expect(await within(claude).findByText('Đang đọc lại danh sách model…', undefined, { timeout: 3000 })).toBeTruthy();
    env.engine.handle('providers.status', () => ({ items: [{ ...CLAUDE, modelsReadAt: Date.UTC(2026, 11, 29, 3, 0), modelsError: 'offline' }, CODEX] }));
    expect(await within(claude).findByText(/^Chưa đọc lại được danh sách model, đang hiện bản cũ/, undefined, { timeout: 3000 })).toBeTruthy();
    expect(within(claude).getByText(/^Danh sách model đọc lúc .*2026/)).toBeTruthy();
    expect(within(claude).queryByText(/^Không đọc được/)).toBeNull();
    expect(within(box).getByText(/^Chưa đọc lại được danh sách model/)).toBeTruthy();
    expect(within(box).queryByText(/^Đang đọc/)).toBeNull();
  });

  it('AC-12-10 (UI): ô chọn provider của implementer không có Codex, của reviewer có', async () => {
    const env = await setup();
    const impl = await group('Implementer (viết code)');
    await env.user.click(within(impl).getByRole('button', { name: 'Thêm dòng' }));
    const opts = within(within(impl).getByRole('combobox', { name: 'Provider dòng 1' })).getAllByRole('option');
    expect(opts.map((o) => o.textContent)).toEqual(['Claude']);
    const rev = await group('Reviewer (review)');
    await env.user.click(within(rev).getByRole('button', { name: 'Thêm dòng' }));
    expect(within(within(rev).getByRole('combobox', { name: 'Provider dòng 1' })).getAllByRole('option')).toHaveLength(2);
  });

  it('F12 R6: thêm dòng, nhập model tay, đổi thứ tự, lưu → settings.agents.roles; "Điền lại mặc định" rồi Lưu xoá chuỗi', async () => {
    const env = await setup();
    const impl = await group('Implementer (viết code)');
    await env.user.click(within(impl).getByRole('button', { name: 'Thêm dòng' }));
    await env.user.click(within(impl).getByRole('button', { name: 'Thêm dòng' }));
    const m2 = within(impl).getByRole('combobox', { name: 'Model dòng 2' });
    await env.user.clear(m2);
    await env.user.type(m2, 'claude-sonnet-5-5');
    await env.user.click(within(impl).getByRole('button', { name: 'Đưa dòng 2 lên' }));
    await env.user.click(within(impl).getByRole('button', { name: 'Lưu' }));
    await waitFor(() =>
      expect(env.settings.current().agents.roles.implementer?.chain).toEqual([
        { provider: 'claude', model: 'claude-sonnet-5-5' },
        { provider: 'claude', model: 'claude-opus-5-5' },
      ]),
    );
    // Lưu xong vai trò thành 'đã sửa' → khung vai trò dựng lại (key theo agentRoleSources): tìm lại nhóm.
    await env.user.click(await within(await group('Implementer (viết code)')).findByRole('button', { name: 'Điền lại mặc định' }));
    await env.user.click(within(await group('Implementer (viết code)')).getByRole('button', { name: 'Lưu' }));
    await waitFor(() => expect(env.settings.current().agents.roles.implementer).toBeUndefined());
  });

  it('AC-12-40: vai trò đã sửa hiện "Đã sửa" + "Điền lại mặc định"; bấm → khung sửa trùng agentDefaults, chưa gửi gì; Hoàn tác → về chuỗi đã sửa; Lưu → gửi đúng {roles:{implementer:null}}, nhãn "Mặc định", vai trò khác không đổi', async () => {
    const env = await setup();
    const press = async (name: string) => env.user.click(within(await group('Implementer (viết code)')).getByRole('button', { name }));
    const reviewerChain = [{ provider: 'codex', model: 'gpt-5' }];
    const impl = await group('Implementer (viết code)');
    expect(within(impl).getByText('Mặc định')).toBeTruthy();
    expect(within(impl).queryByRole('button', { name: 'Điền lại mặc định' })).toBeNull();
    const defaults = within(within(impl).getByRole('list', { name: 'Chuỗi mặc định' })).getAllByRole('listitem');
    expect(defaults.map((li) => li.querySelector('code')?.textContent)).toEqual(['claude / opus', 'claude / sonnet']);
    // Sửa implementer + reviewer.
    await env.user.click(within(impl).getByRole('button', { name: 'Thêm dòng' }));
    await env.user.click(within(impl).getByRole('button', { name: 'Lưu' }));
    const rev = await group('Reviewer (review)');
    await env.user.click(within(rev).getByRole('button', { name: 'Thêm dòng' }));
    await env.user.selectOptions(within(rev).getByRole('combobox', { name: 'Provider dòng 1' }), 'codex');
    const m = within(rev).getByRole('combobox', { name: 'Model dòng 1' });
    await env.user.clear(m);
    await env.user.type(m, 'gpt-5');
    await env.user.click(within(rev).getByRole('button', { name: 'Lưu' }));
    await waitFor(() => expect(env.settings.current().agents.roles.reviewer?.chain).toEqual(reviewerChain));
    expect(await within(await group('Implementer (viết code)')).findByText('Đã sửa')).toBeTruthy();
    const sent = () => env.engine.calls.filter((c) => c.name === 'settings.update').length;
    const before = sent();
    const edited = chainOf(await group('Implementer (viết code)'));
    await press('Điền lại mặc định');
    expect(chainOf(await group('Implementer (viết code)'))).toEqual(['claude / opus', 'claude / sonnet']);
    expect(within(await group('Implementer (viết code)')).getByText('Đã sửa')).toBeTruthy();
    await press('Hoàn tác');
    expect(chainOf(await group('Implementer (viết code)'))).toEqual(edited);
    expect(within(await group('Implementer (viết code)')).getByRole<HTMLButtonElement>('button', { name: 'Hoàn tác' }).disabled).toBe(true);
    expect(sent()).toBe(before);
    await press('Điền lại mặc định');
    await press('Lưu');
    await waitFor(() => expect(env.settings.current().agents.roles.implementer).toBeUndefined());
    const updates = env.engine.calls.filter((c) => c.name === 'settings.update').map((c) => c.input);
    expect(updates.at(-1)).toEqual({ agents: { roles: { implementer: null } } });
    const implAfter = await group('Implementer (viết code)');
    expect(await within(implAfter).findByText('Mặc định')).toBeTruthy();
    expect(within(within(implAfter).getByRole('list', { name: 'Chuỗi mặc định' })).getAllByRole('listitem').map((li) => li.querySelector('code')?.textContent)).toEqual(['claude / opus', 'claude / sonnet']);
    expect(env.settings.current().agents.roles.reviewer?.chain).toEqual(reviewerChain);
    expect(within(await group('Reviewer (review)')).getByText('Đã sửa')).toBeTruthy();
  });

  it('AC-12-45: điền lại mặc định, sửa thêm một dòng rồi Lưu → vẫn "Đã sửa" với đúng chuỗi vừa lưu', async () => {
    const env = await setup();
    const press = async (name: string) => env.user.click(within(await group('Implementer (viết code)')).getByRole('button', { name }));
    await press('Thêm dòng');
    await press('Lưu');
    await within(await group('Implementer (viết code)')).findByText('Đã sửa');
    await press('Điền lại mặc định');
    await press('Đưa dòng 2 lên');
    await press('Lưu');
    const chain = [{ provider: 'claude', model: 'sonnet' }, { provider: 'claude', model: 'opus' }];
    await waitFor(() => expect(env.settings.current().agents.roles.implementer?.chain).toEqual(chain));
    expect(within(await group('Implementer (viết code)')).getByText('Đã sửa')).toBeTruthy();
    expect(chainOf(await group('Implementer (viết code)'))).toEqual(['claude / sonnet', 'claude / opus']);
  });

  it('AC-12-40, F12 R6b: chỉ đổi tuỳ chọn (chuỗi vẫn trùng mặc định) → điền lại mặc định vẫn là một bản nháp; Lưu xoá cả tuỳ chọn', async () => {
    const env = await setup();
    const box = () => group('Implementer (viết code)');
    await env.user.selectOptions(within(await box()).getByRole('combobox', { name: /^Khi model lỗi/ }), 'next');
    await within(await box()).findByText('Đã sửa');
    await env.user.click(within(await box()).getByRole('button', { name: 'Điền lại mặc định' }));
    expect(within(await box()).getByRole('button', { name: 'Hoàn tác' })).toBeTruthy();
    await env.user.click(within(await box()).getByRole('button', { name: 'Lưu' }));
    expect(await within(await box()).findByText('Mặc định')).toBeTruthy();
    expect(env.settings.current().agents.roles.implementer).toBeUndefined();
  });

  it('AC-12-40, F12 R6b: assignmentToSave — tự sửa về đúng mặc định → null; đang có tuỳ chọn riêng thì giữ tuỳ chọn, chỉ điền lại mặc định mới xoá', () => {
    const defaults = [{ provider: 'claude', model: 'opus' }];
    const other = [{ provider: 'claude', model: 'sonnet' }];
    expect(assignmentToSave([...defaults], undefined, defaults)).toBeNull();
    expect(assignmentToSave([...defaults], { chain: other }, defaults)).toBeNull();
    expect(assignmentToSave([...defaults], { chain: other, diversity: 'provider' }, defaults)).toEqual({ chain: defaults, diversity: 'provider' });
    expect(assignmentToSave(null, { chain: other, diversity: 'provider' }, defaults)).toBeNull();
    expect(assignmentToSave(other, undefined, defaults)).toEqual({ chain: other });
  });

  it('AC-12-33: "Kiểm tra model" có hộp xác nhận tốn token; huỷ → không có lượt gọi nào; đồng ý → gọi đúng 1 lần', async () => {
    const env = await setup();
    const impl = await group('Implementer (viết code)');
    await env.user.click(within(impl).getByRole('button', { name: 'Thêm dòng' }));
    const m1 = within(impl).getByRole('combobox', { name: 'Model dòng 1' });
    await env.user.clear(m1);
    await env.user.type(m1, 'claude-tay-5');
    await env.user.click(within(impl).getByRole('button', { name: 'Kiểm tra model' }));
    const dlg = await screen.findByRole('alertdialog');
    expect(within(dlg).getByText('Lần kiểm tra này gọi model thật và tốn token.')).toBeTruthy();
    await env.user.click(within(dlg).getByRole('button', { name: 'Huỷ' }));
    expect(env.agents.testCalls).toHaveLength(0);
    expect(env.engine.calls.some((c) => c.name === 'agent.testModel')).toBe(false);

    await env.user.click(within(impl).getByRole('button', { name: 'Kiểm tra model' }));
    await env.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Kiểm tra' }));
    expect(await within(impl).findByText('Không dùng được (mã model_unavailable)')).toBeTruthy();
    expect(env.agents.testCalls).toEqual([{ provider: 'claude', model: 'claude-tay-5' }]);
  });

  it('F12 R7: kết quả resolve thực tế theo project được chọn', async () => {
    const env = await setup();
    const section = await screen.findByRole('region', { name: 'Kết quả resolve thực tế' });
    expect(await within(section).findByText('implementer')).toBeTruthy();
    await env.user.selectOptions(within(section).getByRole('combobox', { name: 'Project' }), 'web-shop');
    await waitFor(() => expect(env.engine.calls.some((c) => c.name === 'agents.resolve' && (c.input as { projectId?: string }).projectId !== undefined)).toBe(true));
  });
});
