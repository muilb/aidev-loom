// @vitest-environment jsdom
// T-12-06: màn Projects trên engine giả, gắn trong khung thật (vị trí = `useScreenLocation`, tab = `useScreenExtra`).
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FAKE_COMMANDS_HASH, FAKE_PROJECT_IDS, createFakeProjects, defaultFakeProjects, fakeProject } from '../src/screens/projects/fake.ts';
import { healthIssues, tabForHealth, type ProjectTab } from '../src/screens/projects/model.ts';
import { createFakeAgents, fakeResolution } from '../src/screens/settings/fake-agents.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

type BridgeHolder = { aidev?: unknown };

afterEach(() => {
  cleanup();
  delete (window as BridgeHolder).aidev;
});

interface SetupOpts {
  projectId?: string;
  tab?: ProjectTab;
  /** Hộp thoại chọn thư mục của bridge desktop (`window.aidev.dialog.pickFolder`). */
  pickFolder?: () => Promise<string | null>;
}

const OK = { trustRequired: false, requiresUpdate: false, fetchStale: false, identityMissing: false, teamConfigDiffers: false };

async function setup(opts: SetupOpts = {}, projects = defaultFakeProjects()) {
  const store = createFakeProjects(projects);
  const settings = seededSettings({ lastScreen: 'projects', projects: { projectId: opts.projectId ?? null, tab: opts.tab ?? 'overview' } });
  if (opts.pickFolder) (window as BridgeHolder).aidev = { dialog: { pickFolder: opts.pickFolder } };
  const agents = createFakeAgents({
    resolutions: [
      fakeResolution('implementer'),
      fakeResolution('reviewer', { selected: { provider: 'claude', model: 'claude-sonnet-5-5' }, skipped: [{ ref: { provider: 'codex', model: 'gpt-5' }, reason: 'not_logged_in' }] }),
    ],
  });
  const { engine } = await renderInShell({ ...store.handlers, ...settings.handlers, ...agents.handlers });
  return { store, settings, engine, user: userEvent.setup() };
}

async function addByPath(user: ReturnType<typeof userEvent.setup>, path: string) {
  await user.click(await screen.findByRole('button', { name: '+ Thêm project' }));
  await user.type(screen.getByRole('textbox', { name: 'Đường dẫn thư mục repo' }), path);
  await user.click(screen.getByRole('button', { name: 'Thêm' }));
}

describe('Projects (T-12-06)', () => {
  it('AC-12-01 (UI): thêm thư mục con của repo → lỗi "không phải thư mục gốc", hiện đường dẫn gốc đúng', async () => {
    const env = await setup();
    await addByPath(env.user, 'D:\\repos\\shop\\src');
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('Thư mục này không phải thư mục gốc repo git.')).toBeTruthy();
    expect(within(alert).getByText('D:\\repos\\shop')).toBeTruthy();
    await env.user.click(within(alert).getByRole('button', { name: 'Dùng thư mục gốc' }));
    expect(await screen.findByRole('heading', { name: 'Xác nhận project shop' })).toBeTruthy();
  });

  it('AC-12-31 (UI, Phase 1): repo thiếu user.email + không có origin → thêm được, 2 cảnh báo, badge "thiếu danh tính"', async () => {
    const env = await setup();
    await addByPath(env.user, 'D:\\repos\\noident');
    expect(await screen.findByText(/Thiếu user.name \/ user.email/)).toBeTruthy();
    expect(screen.getByText('Không có remote origin.')).toBeTruthy();
    await env.user.click(screen.getByRole('button', { name: 'Để sau' }));
    expect(await screen.findByRole('heading', { name: 'noident' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'noident: Thiếu danh tính git — mở để xử lý' })).toBeTruthy();
    expect(screen.getByText(/Thiếu danh tính git — đặt bằng git config/)).toBeTruthy();
  });

  it('F12 R2: màn xác nhận liệt kê toàn bộ lệnh + cảnh báo; "Tin cậy project này" gửi đúng commandsHash', async () => {
    const env = await setup();
    await addByPath(env.user, 'D:\\repos\\with checks');
    expect(await screen.findByText('Các lệnh này sẽ chạy trên máy bạn với quyền của tài khoản bạn.')).toBeTruthy();
    expect(screen.getByText('pnpm test')).toBeTruthy();
    await env.user.click(screen.getByRole('button', { name: 'Tin cậy project này' }));
    await waitFor(() => expect(env.store.list().find((p) => p.name === 'with checks')?.trust.state).toBe('trusted'));
    expect(env.engine.calls.find((c) => c.name === 'project.trust')?.input).toMatchObject({ configSha: 'd'.repeat(40), commandsHash: FAKE_COMMANDS_HASH });
    expect(env.engine.calls.some((c) => c.name === 'project.trustInfo')).toBe(true);
    expect(await screen.findByText('Đã tin cậy')).toBeTruthy();
  });

  it('F12 R2 (T-05-63): đang tin cậy thì nút nói rõ; xong là đóng màn, không chờ đọc lại cấu hình và danh sách model', async () => {
    const env = await setup();
    await addByPath(env.user, 'D:\\repos\\slow checks');
    await screen.findByText('pnpm test');
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const call = env.engine.call.bind(env.engine);
    let trusted = false;
    vi.spyOn(env.engine, 'call').mockImplementation(async (name, input) => {
      if (name === 'project.trust') await gate;
      // Sau khi tin cậy, các lần đọc lại này không bao giờ xong.
      if (trusted && (name === 'project.config' || name === 'agents.resolve')) return new Promise<never>(() => {});
      const out = await call(name, input);
      if (name === 'project.trust') trusted = true;
      return out;
    });
    await env.user.click(screen.getByRole('button', { name: 'Tin cậy project này' }));
    expect((await screen.findByRole<HTMLButtonElement>('button', { name: 'Đang tin cậy…' })).disabled).toBe(true);
    release();
    expect(await screen.findByText('Đã tin cậy')).toBeTruthy();
  });

  it('AC-12-37: "Để sau" → badge "chưa tin cậy"; tab Tổng quan › "Xem và tin cậy" mở lại đúng danh sách lệnh của trustInfo → trusted', async () => {
    const env = await setup();
    await addByPath(env.user, 'D:\\repos\\later checks');
    await env.user.click(await screen.findByRole('button', { name: 'Để sau' }));
    const badge = await screen.findByRole('button', { name: 'later checks: Chưa tin cậy — mở để xử lý' });
    expect(env.store.list().find((p) => p.name === 'later checks')?.trust.state).toBe('untrusted');
    await env.user.click(badge);
    const trustRow = await screen.findByRole('region', { name: 'Tin cậy' });
    expect(within(trustRow).getByText('Chưa tin cậy')).toBeTruthy();
    await env.user.click(within(trustRow).getByRole('button', { name: 'Xem và tin cậy' }));
    expect(await screen.findByText('pnpm test')).toBeTruthy();
    await env.user.click(screen.getByRole('button', { name: 'Tin cậy project này' }));
    await waitFor(() => expect(env.store.list().find((p) => p.name === 'later checks')?.trust.state).toBe('trusted'));
    expect(await screen.findByText('Đã tin cậy')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Tin cậy' })).toBeNull();
    expect(screen.queryByRole('button', { name: /later checks: Chưa tin cậy/ })).toBeNull();
  });

  it('AC-12-38: lệnh đổi giữa lúc xem và lúc bấm → conflict, không tin cậy; UI tải lại lệnh mới, bấm lại thì gửi hash mới', async () => {
    const env = await setup();
    await addByPath(env.user, 'D:\\repos\\race checks');
    expect(await screen.findByText('pnpm test')).toBeTruthy();
    const id = env.store.list().find((p) => p.name === 'race checks')?.id ?? '';
    env.store.changeCommands(id, [{ kind: 'check.run', name: 'unit', run: 'pnpm test:ci', file: '.aidev/checks.yaml' }]);
    await env.user.click(screen.getByRole('button', { name: 'Tin cậy project này' }));
    expect(await screen.findByText(/Lệnh trong .aidev\/ vừa đổi/)).toBeTruthy();
    expect(env.store.list().find((p) => p.id === id)?.trust.state).toBe('untrusted');
    expect(await screen.findByText('pnpm test:ci')).toBeTruthy();
    // T-12-27: bản vừa thay → phải đánh dấu đã đọc cho đúng bản mới.
    await env.user.click(await screen.findByRole('checkbox', { name: 'Tôi đã đọc hết các lệnh trên' }));
    await env.user.click(screen.getByRole('button', { name: 'Tin cậy project này' }));
    await waitFor(() => expect(env.store.list().find((p) => p.id === id)?.trust.state).toBe('trusted'));
    const trusts = env.engine.calls.filter((c) => c.name === 'project.trust').map((c) => c.input);
    expect(trusts).toEqual([
      { projectId: id, configSha: 'd'.repeat(40), commandsHash: FAKE_COMMANDS_HASH },
      { projectId: id, configSha: 'e'.repeat(40), commandsHash: 'e'.repeat(64) },
    ]);
  });

  it('F12 R2b, R22: needs_retrust → badge "Cần tin cậy lại" (một badge, không trùng health.trustRequired), tab Tổng quan', async () => {
    const projects = defaultFakeProjects();
    projects[1] = fakeProject({ id: FAKE_PROJECT_IDS.api, name: 'api', path: 'D:\\repos\\api', trust: { state: 'needs_retrust' }, health: { ...OK, trustRequired: true } });
    expect(healthIssues(projects[1].health, projects[1].trust).map((i) => i.key)).toEqual(['needsRetrust']);
    const env = await setup({}, projects);
    await env.user.click(await screen.findByRole('button', { name: 'api: Cần tin cậy lại — mở để xử lý' }));
    expect(await screen.findByText('Cần tin cậy lại (lệnh đã đổi)')).toBeTruthy();
    // T-12-27: màn tin cậy lại mở sẵn.
    expect(await screen.findByRole('button', { name: 'Tin cậy project này' })).toBeTruthy();
  });

  it('README Q7: chọn thư mục qua bridge desktop; huỷ hộp thoại → không gọi project.register', async () => {
    const pickFolder = vi.fn<() => Promise<string | null>>().mockResolvedValueOnce(null).mockResolvedValueOnce('D:\\repos\\Dự án mới');
    const env = await setup({ pickFolder });
    await env.user.click(await screen.findByRole('button', { name: '+ Thêm project' }));
    await env.user.click(screen.getByRole('button', { name: 'Chọn thư mục…' }));
    expect(env.engine.calls.some((c) => c.name === 'project.register')).toBe(false);
    await env.user.click(screen.getByRole('button', { name: 'Chọn thư mục…' }));
    expect(await screen.findByRole('heading', { name: 'Xác nhận project Dự án mới' })).toBeTruthy();
  });

  it('AC-12-30: bấm ⚠ trên project → mở đúng project, đúng tab chứa lý do ⚠ đầu tiên', async () => {
    expect(tabForHealth({ ...OK, requiresUpdate: true, identityMissing: true })).toBe('team');
    expect(tabForHealth({ ...OK, identityMissing: true })).toBe('overview');
    const projects = defaultFakeProjects();
    projects[1] = fakeProject({ id: FAKE_PROJECT_IDS.api, name: 'api', path: 'D:\\repos\\api', health: { ...OK, requiresUpdate: true } });
    const env = await setup({}, projects);
    await env.user.click(await screen.findByRole('button', { name: 'api: Cần cập nhật aidev — mở để xử lý' }));
    expect(await screen.findByRole('heading', { name: 'api' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Ràng buộc nhóm' }).getAttribute('aria-selected')).toBe('true');
    await waitFor(() => expect(env.settings.current().ui.projects).toEqual({ projectId: FAKE_PROJECT_IDS.api, tab: 'team' }));
  });

  it('F12 R24, F16 R10: mở lại đúng project + tab đã lưu (vị trí của khung); tab Agent hiện kết quả resolve + lý do bỏ qua (R7)', async () => {
    await setup({ projectId: FAKE_PROJECT_IDS.webShop, tab: 'agent' });
    expect(await screen.findByRole('heading', { name: 'web-shop' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Agent' }).getAttribute('aria-selected')).toBe('true');
    expect(await screen.findByText('codex / gpt-5: chưa đăng nhập')).toBeTruthy();
    expect(screen.getByText('claude / claude-opus-5-5')).toBeTruthy();
  });

  it('F12 R23: đầu trang có tên, nhãn tin cậy, đường dẫn; tab Tổng quan chia thẻ Git, Cài đặt, Bảng việc của nhóm, Gỡ khỏi app', async () => {
    await setup({ projectId: FAKE_PROJECT_IDS.webShop, tab: 'overview' });
    const head = (await screen.findByRole('heading', { name: 'web-shop', level: 2 })).closest('header') as HTMLElement;
    expect(within(head).getByText('Đã tin cậy').dataset.tone).toBe('ok');
    expect(head.querySelector('code')?.textContent).toBe('D:\\repos\\web shop');
    const panel = within(screen.getByRole('tabpanel'));
    expect(panel.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Git', 'Cài đặt', 'Bảng việc của nhóm', 'Gỡ khỏi app']);
    expect(panel.getByRole('region', { name: 'Gỡ khỏi app' }).textContent).toContain('Repo và worktree không bị xoá');
  });

  it('NFR-09: đổi tab bằng phím mũi tên; mọi tab đều là tab thật', async () => {
    const env = await setup();
    await screen.findByRole('heading', { name: 'web-shop' });
    screen.getByRole('tab', { name: 'Tổng quan' }).focus();
    await env.user.keyboard('{ArrowDown}');
    expect(screen.getByRole('tab', { name: 'Checks' }).getAttribute('aria-selected')).toBe('true');
    // Checks (T-12-31), Workflows (T-12-48), Memory (T-12-33) đều là tab thật: không còn chuỗi giữ chỗ.
    await env.user.keyboard('{ArrowDown}{ArrowDown}');
    expect(screen.getByRole('tab', { name: 'Memory' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('button', { name: 'Mở màn Memory' })).toBeTruthy();
    expect(screen.queryByText('Tính năng này có ở phase sau.')).toBeNull();
  });

  it('F12 R3, R4: đổi tên + branch base; gỡ project có xác nhận', async () => {
    const env = await setup();
    const name = await screen.findByRole('textbox', { name: 'Tên hiển thị' });
    await env.user.clear(name);
    await env.user.type(name, 'shop');
    await env.user.click(screen.getByRole('button', { name: 'Lưu' }));
    expect(await screen.findByText('Đã lưu — áp dụng cho session mới.')).toBeTruthy();
    expect(env.store.list()[0]?.name).toBe('shop');
    await env.user.click(screen.getByRole('button', { name: 'Gỡ khỏi app' }));
    await env.user.click(screen.getByRole('button', { name: 'Gỡ' }));
    await waitFor(() => expect(env.store.list().map((p) => p.name)).toEqual(['api']));
  });
});
