// @vitest-environment jsdom
// T-12-06: màn Projects trên engine giả.
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { EngineProvider } from '../src/engine/EngineProvider.tsx';
import { createQueryClient } from '../src/engine/query-client.ts';
import { createI18n } from '../src/i18n/i18n.ts';
import ProjectsScreen, { type ProjectsScreenProps } from '../src/screens/projects/index.tsx';
import { FAKE_COMMANDS_HASH, FAKE_PROJECT_IDS, createFakeProjects, defaultFakeProjects, fakeProject } from '../src/screens/projects/fake.ts';
import { tabForHealth } from '../src/screens/projects/model.ts';
import { createFakeAgents, fakeResolution } from '../src/screens/settings/fake-agents.ts';
import { createFakeSettings } from '../src/screens/settings/fake.ts';

afterEach(cleanup);

const OK = { trustRequired: false, requiresUpdate: false, fetchStale: false, identityMissing: false };

function setup(props: ProjectsScreenProps = {}, projects = defaultFakeProjects()) {
  const store = createFakeProjects(projects);
  const settings = createFakeSettings();
  const agents = createFakeAgents({
    resolutions: [
      fakeResolution('implementer'),
      fakeResolution('reviewer', { selected: { provider: 'claude', model: 'claude-sonnet-5-5' }, skipped: [{ ref: { provider: 'codex', model: 'gpt-5' }, reason: 'not_logged_in' }] }),
    ],
  });
  const engine = createFakeEngine({ handlers: { ...store.handlers, ...settings.handlers, ...agents.handlers } });
  render(
    <EngineProvider transport={engine}>
      <QueryClientProvider client={createQueryClient()}>
        <I18nextProvider i18n={createI18n('vi')}>
          <ProjectsScreen {...props} />
        </I18nextProvider>
      </QueryClientProvider>
    </EngineProvider>,
  );
  return { store, settings, engine, user: userEvent.setup() };
}

async function addByPath(user: ReturnType<typeof userEvent.setup>, path: string) {
  await user.click(await screen.findByRole('button', { name: '+ Thêm project' }));
  await user.type(screen.getByRole('textbox', { name: 'Đường dẫn thư mục repo' }), path);
  await user.click(screen.getByRole('button', { name: 'Thêm' }));
}

describe('Projects (T-12-06)', () => {
  it('AC-12-01 (UI): thêm thư mục con của repo → lỗi "không phải thư mục gốc", hiện đường dẫn gốc đúng', async () => {
    const env = setup();
    await addByPath(env.user, 'D:\\repos\\shop\\src');
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('Thư mục này không phải thư mục gốc repo git.')).toBeTruthy();
    expect(within(alert).getByText('D:\\repos\\shop')).toBeTruthy();
    await env.user.click(within(alert).getByRole('button', { name: 'Dùng thư mục gốc' }));
    expect(await screen.findByRole('heading', { name: 'Xác nhận project shop' })).toBeTruthy();
  });

  it('AC-12-31 (UI, Phase 1): repo thiếu user.email + không có origin → thêm được, 2 cảnh báo, badge "thiếu danh tính"', async () => {
    const env = setup();
    await addByPath(env.user, 'D:\\repos\\noident');
    expect(await screen.findByText(/Thiếu user.name \/ user.email/)).toBeTruthy();
    expect(screen.getByText('Không có remote origin.')).toBeTruthy();
    await env.user.click(screen.getByRole('button', { name: 'Để sau' }));
    expect(await screen.findByRole('heading', { name: 'noident' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'noident: Thiếu danh tính git — mở để xử lý' })).toBeTruthy();
    expect(screen.getByText(/Thiếu danh tính git — đặt bằng git config/)).toBeTruthy();
  });

  it('F12 R2: màn xác nhận liệt kê toàn bộ lệnh + cảnh báo; "Tin cậy project này" gửi đúng commandsHash', async () => {
    const env = setup();
    await addByPath(env.user, 'D:\\repos\\with checks');
    expect(await screen.findByText('Các lệnh này sẽ chạy trên máy bạn với quyền của tài khoản bạn.')).toBeTruthy();
    expect(screen.getByText('pnpm test')).toBeTruthy();
    await env.user.click(screen.getByRole('button', { name: 'Tin cậy project này' }));
    await waitFor(() => expect(env.store.list().find((p) => p.name === 'with checks')?.trust.state).toBe('trusted'));
    expect(env.engine.calls.find((c) => c.name === 'project.trust')?.input).toMatchObject({ commandsHash: FAKE_COMMANDS_HASH });
    expect(await screen.findByText('Đã tin cậy')).toBeTruthy();
  });

  it('README Q7: chọn thư mục qua bridge desktop; huỷ hộp thoại → không gọi project.register', async () => {
    const pickFolder = vi.fn<() => Promise<string | null>>().mockResolvedValueOnce(null).mockResolvedValueOnce('D:\\repos\\Dự án mới');
    const env = setup({ pickFolder });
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
    const env = setup({}, projects);
    await env.user.click(await screen.findByRole('button', { name: 'api: Cần cập nhật aidev — mở để xử lý' }));
    expect(await screen.findByRole('heading', { name: 'api' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Ràng buộc nhóm' }).getAttribute('aria-selected')).toBe('true');
    await waitFor(() => expect(env.settings.current().ui.projects).toEqual({ projectId: FAKE_PROJECT_IDS.api, tab: 'team' }));
  });

  it('F12 R24: mở từ nơi khác với projectId + tab; tab Agent hiện kết quả resolve + lý do bỏ qua (R7)', async () => {
    setup({ projectId: FAKE_PROJECT_IDS.webShop, tab: 'agent' });
    expect(await screen.findByRole('heading', { name: 'web-shop' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Agent' }).getAttribute('aria-selected')).toBe('true');
    expect(await screen.findByText('codex / gpt-5: chưa đăng nhập')).toBeTruthy();
    expect(screen.getByText('claude / claude-opus-5-5')).toBeTruthy();
  });

  it('NFR-09: đổi tab bằng phím mũi tên; tab Phase 2 hiện "có ở phase sau"', async () => {
    const env = setup();
    await screen.findByRole('heading', { name: 'web-shop' });
    screen.getByRole('tab', { name: 'Tổng quan' }).focus();
    await env.user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Checks' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('Tính năng này có ở phase sau.')).toBeTruthy();
  });

  it('F12 R3, R4: đổi tên + branch base; gỡ project có xác nhận', async () => {
    const env = setup();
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
