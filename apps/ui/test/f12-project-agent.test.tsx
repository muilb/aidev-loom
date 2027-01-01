// @vitest-environment jsdom
// T-12-29: tab Agent của project (F12 R6b, R6c, R19; AC-12-15, AC-12-29) trên engine giả, gắn trong khung thật.
import { ApiFailure, apiError, type AppSettings, type ProjectSettingsPatch, type RoleListItem } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { FakeHandlers } from '../src/dev/fake-engine.ts';
import { createFakeProjectConfig, type FakeConfigSeed } from '../src/screens/projects/fake-config.ts';
import { createFakeRoles, type FakeProjectRoles } from '../src/screens/projects/fake-roles.ts';
import { FAKE_PROJECT_IDS, createFakeProjects } from '../src/screens/projects/fake.ts';
import { effectiveRoles, inheritedChain, overrideWith } from '../src/screens/projects/roles-model.ts';
import { rowStatus } from '../src/screens/settings/agent-model.ts';
import { createFakeAgents, fakeProvider } from '../src/screens/settings/fake-agents.ts';
import { JEV_HOSTS } from '../src/screens/settings/jev-model.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

const ID = FAKE_PROJECT_IDS.webShop;
/** Lần nạp lười màn đầu tiên. */
const LAZY = { timeout: 5000 };
const CLAUDE = fakeProvider('claude');
const CODEX = fakeProvider('codex', {}, false);
const boom = (reason?: string) => () => {
  throw new ApiFailure(apiError(reason ? 'invalid_input' : 'internal', 'x', reason ? { reason } : {}));
};

afterEach(cleanup);

interface Options {
  saved?: ProjectSettingsPatch;
  config?: FakeConfigSeed;
  roles?: FakeProjectRoles;
  app?: { decisions?: { profile: 'aimlapi'; model: string }; customRoles?: NonNullable<AppSettings['agents']['customRoles']>; roles?: AppSettings['agents']['roles'] };
  over?: FakeHandlers;
}

async function open({ saved, config, roles, app = {}, over = {} }: Options = {}) {
  const store = createFakeProjects();
  if (saved) store.handlers['project.update']({ projectId: ID, settings: saved });
  const settings = seededSettings({ lastScreen: 'projects', projects: { projectId: ID, tab: 'agent' } });
  if (app.decisions) settings.handlers['settings.update']({ decisions: app.decisions });
  if (app.roles) settings.handlers['settings.update']({ agents: { roles: app.roles } });
  const current = (): AppSettings => ({ ...settings.current(), agents: { ...settings.current().agents, ...(app.customRoles ? { customRoles: app.customRoles } : {}) } });
  const env = await renderInShell({
    ...store.handlers,
    ...settings.handlers,
    ...createFakeAgents({ providers: [CLAUDE, CODEX] }).handlers,
    ...createFakeProjectConfig(config).handlers,
    ...createFakeRoles({ settings: current, projects: store.list, roles: roles ? { [ID]: roles } : {} }).handlers,
    ...over,
  });
  await screen.findByRole('tab', { name: 'Agent', selected: true }, LAZY);
  const project = () => {
    const p = store.list().find((x) => x.id === ID);
    if (!p) throw new Error('không có project giả');
    return p;
  };
  const inputs = (name: string) => env.engine.calls.filter((c) => c.name === name).map((c) => c.input);
  return { ...env, user: userEvent.setup(), appSettings: settings, saved: () => project().settings, inputs, updates: () => inputs('project.update').map((i) => (i as { settings: unknown }).settings) };
}

const jevBox = () => screen.findByRole<HTMLInputElement>('checkbox', { name: 'Bật Jev cho project này' }, LAZY);
const role = (name: string) => screen.findByRole('group', { name }, LAZY);
const press = (env: { user: ReturnType<typeof userEvent.setup> }, box: HTMLElement, name: string) => env.user.click(within(box).getByRole('button', { name }));

describe('Tab Agent: Jev theo project (T-12-29, F12 R19)', () => {
  it('AC-12-15 (UI): bật → hộp xác nhận nêu dữ liệu gửi đi và host; Enter / Esc / "Giữ tắt" không gửi gì; đồng ý → lưu đúng một khoá', async () => {
    const env = await open();
    for (const leave of ['{Enter}', '{Escape}', 'click']) {
      await env.user.click(await jevBox());
      const dlg = await screen.findByRole('alertdialog', { name: 'Bật Jev cho project này?' });
      expect(dlg.textContent).toContain('project web-shop');
      expect(dlg.textContent).toMatch(/mô tả task, diff .*finding.*Secret mà app nhận ra sẽ được che/);
      expect(dlg.textContent).toContain('Host nhận: api.typesafe.ai (TypeSafe trực tiếp)');
      expect(dlg.textContent).toContain('kể cả session đang chạy');
      expect(document.activeElement?.textContent).toBe('Giữ tắt');
      if (leave === 'click') await press(env, dlg, 'Giữ tắt');
      else await env.user.keyboard(leave);
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(env.updates()).toEqual([]);
      expect((await jevBox()).checked).toBe(false);
    }
    await env.user.click(await jevBox());
    await env.user.click(await screen.findByRole('button', { name: 'Bật Jev' }));
    await waitFor(async () => expect((await jevBox()).checked).toBe(true));
    expect(env.updates()).toEqual([{ decisions: { mode: 'on' } }]);
    expect(await screen.findByText(/^Đang bật: .*api\.typesafe\.ai/)).toBeTruthy();
    // Tắt: lưu ngay, không hỏi.
    await env.user.click(await jevBox());
    await waitFor(() => expect(env.saved().decisions.mode).toBe('off'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(env.updates()).toHaveLength(2);
  });

  it('AC-12-15 (UI): host theo profile đang đặt, đọc lại ngay trước khi hỏi (cửa sổ khác vừa đổi sang AIML API)', async () => {
    const env = await open();
    await jevBox();
    expect(screen.getByText(/api\.typesafe\.ai/)).toBeTruthy();
    env.appSettings.handlers['settings.update']({ decisions: { profile: 'aimlapi', model: 'typesafe/jev-1.14' } });
    await env.user.click(await jevBox());
    const dlg = await screen.findByRole('alertdialog');
    expect(dlg.textContent).toContain('Host nhận: api.aimlapi.com (AIML API)');
    expect(dlg.textContent).toContain('chưa được kiểm với API thật');
    expect(dlg.textContent).not.toContain('typesafe.ai');
  });

  it('AC-12-15 (UI): không đọc lại được cài đặt Jev → không biết host nên không hỏi, không bật, nói rõ lý do', async () => {
    const env = await open();
    await jevBox();
    env.engine.handle('settings.get', boom());
    await env.user.click(await jevBox());
    expect((await screen.findByText(/không biết dữ liệu sẽ gửi tới đâu/)).textContent).toContain('internal');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(env.updates()).toEqual([]);
  });

  it('F12 R19, F14 R1: JEV_HOSTS trùng URL trong decision-jev', () => {
    const src = readFileSync(resolve(fileURLToPath(import.meta.url), '../../../../packages/providers/decision-jev/src/profiles.ts'), 'utf8');
    const hosts = [...src.matchAll(/id: '(\w+)',[^}]*?decideUrl: '([^']+)'/g)].map((m) => [m[1], new URL(m[2] ?? '').host]);
    expect(Object.fromEntries(hosts)).toEqual(JEV_HOSTS);
  });

  it('F12 R19: shadow lưu riêng một khoá, không hỏi; đang shadow thì hộp bật Jev nói dữ liệu vẫn được gửi', async () => {
    const env = await open();
    await jevBox();
    await env.user.click(screen.getByRole('checkbox', { name: 'Chỉ ghi lại câu trả lời (shadow)' }));
    await waitFor(() => expect(env.saved().decisions).toEqual({ mode: 'off', shadow: true }));
    expect(env.updates()).toEqual([{ decisions: { shadow: true } }]);
    await waitFor(async () => expect((await jevBox()).matches(':disabled')).toBe(false));
    await env.user.click(await jevBox());
    const dlg = await screen.findByRole('alertdialog');
    expect(dlg.textContent).toContain('dữ liệu vẫn được gửi');
    expect(dlg.textContent).not.toContain('không hỏi bạn');
  });

  it('F12 R19, AC-02-24: lựa chọn cũ (`workflowSuggest`) hiện là tắt; bật thì lưu khoá mới; đang chỉ ghi lại thì nói không gợi ý', async () => {
    const env = await open({ saved: { workflowSuggest: true } });
    await jevBox();
    const box = () => screen.getByRole<HTMLInputElement>('checkbox', { name: 'Gợi ý workflow bằng Jev' });
    expect(box().checked).toBe(false);
    const hint = () => document.getElementById(box().getAttribute('aria-describedby') ?? '')?.textContent ?? '';
    expect(hint()).toMatch(/ngừng gõ và trước khi bấm Bắt đầu.*Không gửi khi đang chọn Chat/);
    expect(hint()).not.toContain('Đang chỉ ghi lại');
    await env.user.click(box());
    await waitFor(() => expect(box().checked).toBe(true));
    expect(env.updates()).toEqual([{ suggestWorkflow: true }]);
    await env.user.click(screen.getByRole('checkbox', { name: 'Chỉ ghi lại câu trả lời (shadow)' }));
    await waitFor(() => expect(hint()).toContain('Đang chỉ ghi lại nên không gợi ý.'));
  });

  it('AC-12-26 (UI): restrict.decisions: deny → khoá, nhãn "Nhóm quy định", giá trị bật đã lưu không có hiệu lực; bấm không gửi gì', async () => {
    const env = await open({ saved: { decisions: { mode: 'on' } }, config: { team: { restrict: { decisions: 'deny' }, source: { decisions: 'team' } } } });
    const box = await jevBox();
    expect(box.matches(':disabled')).toBe(true);
    expect(box.checked).toBe(false);
    const note = within(screen.getByRole('group', { name: 'Jev' })).getByRole('note').textContent;
    expect(note).toContain('Nhóm quy định.');
    expect(note).toContain('không có hiệu lực');
    await env.user.click(box);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(env.updates()).toEqual([]);
  });

  it.each([
    ['project.config lỗi', { over: { 'project.config': boom() } }],
    ['file ràng buộc không đọc được', { config: { problems: [{ source: 'team' as const, file: '.aidev/project.yaml', reason: 'invalid' as const, message: 'x' }] } }],
  ])('F12 R2c, R19: %s → không bật được Jev nhưng đang bật thì tắt được', async (_n, opts: Options) => {
    await open(opts);
    expect((await jevBox()).matches(':disabled')).toBe(true);
    expect(screen.getByText(/Chưa bật được Jev; tắt thì vẫn được/)).toBeTruthy();
    cleanup();
    const env = await open({ ...opts, saved: { decisions: { mode: 'on' } } });
    expect((await jevBox()).checked).toBe(true);
    await env.user.click(await jevBox());
    await waitFor(() => expect(env.saved().decisions.mode).toBe('off'));
  });

  it('T-12-81: project.yaml hỏng → một câu ngắn và nút mở tab Ràng buộc nhóm; Jev đang bật vẫn bật, không tự gửi gì', async () => {
    const env = await open({ saved: { decisions: { mode: 'on' } }, config: { problems: [{ source: 'team', file: '.aidev/project.yaml', reason: 'invalid', message: 'x' }] } });
    expect((await jevBox()).checked).toBe(true);
    const jev = screen.getByRole('group', { name: 'Jev' });
    expect(jev.textContent).not.toContain('Chưa tạo được session');
    expect(env.updates()).toEqual([]);
    await env.user.click(within(jev).getByRole('button', { name: 'Ràng buộc nhóm' }));
    const team = await screen.findByRole('tabpanel', { name: 'Ràng buộc nhóm' });
    expect((await within(team).findByRole('alert')).textContent).toContain('Chưa tạo được session cho tới khi sửa file này trên origin');
  });

  it('AC-12-26 (UI): engine từ chối lúc lưu → báo đúng lý do, ô vẫn tắt', async () => {
    const env = await open({ over: { 'project.update': boom('team_restricted') } });
    await env.user.click(await jevBox());
    await env.user.click(await screen.findByRole('button', { name: 'Bật Jev' }));
    expect((await screen.findByRole('alert')).textContent).toContain('ràng buộc của nhóm');
    expect((await jevBox()).checked).toBe(false);
  });
});

describe('Tab Agent: ghi đè chuỗi theo vai trò (T-12-29, F12 R6b)', () => {
  it('AC-12-29 (UI): ghi đè chuỗi reviewer → chỉ gửi vai trò đó qua project.update, cài đặt app không đổi, roles.list ghi web-shop đang ghi đè; "Bỏ ghi đè" gửi null', async () => {
    const env = await open();
    const box = await role('Reviewer (review)');
    expect(within(box).getByText('Chưa ghi đè')).toBeTruthy();
    expect(within(within(box).getByRole('list', { name: 'Chuỗi đang dùng' })).getAllByRole('listitem').map((li) => li.querySelector('code')?.textContent)).toEqual(['codex / default', 'claude / opus', 'claude / sonnet']);
    const resolves = env.inputs('agents.resolve').length;
    await press(env, box, 'Ghi đè chuỗi này');
    await press(env, box, 'Xoá dòng 2');
    await press(env, box, 'Đưa dòng 2 lên');
    await press(env, box, 'Lưu');
    expect(await within(box).findByText('Project ghi đè')).toBeTruthy();
    const chain = [{ provider: 'claude', model: 'sonnet' }, { provider: 'codex', model: 'default' }];
    // `diversity` đang dùng được chép theo: sửa chuỗi không đổi quy tắc chọn.
    expect(env.updates()).toEqual([{ agents: { roles: { reviewer: { chain, diversity: 'model' } } } }]);
    expect(env.inputs('settings.update').filter((i) => 'agents' in (i as object))).toEqual([]);
    const { items } = await env.engine.call('roles.list', {});
    expect(items.find((i) => i.id === 'reviewer')?.overriddenBy).toEqual([{ projectId: ID, name: 'web-shop' }]);
    // Kết quả thực tế được đọc lại (R7).
    expect(env.inputs('agents.resolve').length).toBeGreaterThan(resolves);
    await press(env, box, 'Bỏ ghi đè');
    expect(await within(box).findByText('Chưa ghi đè')).toBeTruthy();
    expect(env.updates().at(-1)).toEqual({ agents: { roles: { reviewer: null } } });
    expect(within(box).getByRole('list', { name: 'Chuỗi đang dùng' })).toBeTruthy();
    expect(box.contains(document.activeElement)).toBe(true);
  });

  it('F12 R6b: "Huỷ" bỏ nháp, không gửi gì; focus ở lại trong khung của vai trò', async () => {
    const env = await open();
    const box = await role('Planner (lập kế hoạch)');
    await press(env, box, 'Ghi đè chuỗi này');
    expect(within(box).getAllByRole('combobox', { name: /^Model dòng/ })).toHaveLength(3);
    expect(box.contains(document.activeElement)).toBe(true);
    await press(env, box, 'Huỷ');
    expect(within(box).queryByRole('combobox', { name: 'Model dòng 1' })).toBeNull();
    expect(box.contains(document.activeElement)).toBe(true);
    expect(env.updates()).toEqual([]);
  });

  it('F12 R6b: lưu lỗi → báo ngay dưới vai trò, giữ nguyên các dòng đã nhập và nháp của vai trò khác; "Bỏ ghi đè" lỗi → chuỗi đã lưu vẫn hiện', async () => {
    const env = await open({ saved: { agents: { roles: { assistant: { chain: [{ provider: 'claude', model: 'opus' }] } } } }, over: { 'project.update': boom() } });
    const impl = await role('Implementer (viết code)');
    const planner = await role('Planner (lập kế hoạch)');
    await press(env, planner, 'Ghi đè chuỗi này');
    await press(env, impl, 'Ghi đè chuỗi này');
    const model = within(impl).getByRole<HTMLInputElement>('combobox', { name: 'Model dòng 1' });
    await env.user.clear(model);
    await env.user.type(model, 'claude-tay-5');
    await press(env, impl, 'Lưu');
    expect((await screen.findByRole('alert')).textContent).toContain('internal');
    expect(within(impl).getByRole<HTMLInputElement>('combobox', { name: 'Model dòng 1' }).value).toBe('claude-tay-5');
    expect(within(planner).getAllByRole('combobox', { name: /^Model dòng/ })).toHaveLength(3);
    const asst = await role('Assistant (chat)');
    await press(env, asst, 'Bỏ ghi đè');
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2));
    expect(within(asst).getByRole<HTMLInputElement>('combobox', { name: 'Model dòng 1' }).value).toBe('opus');
  });

  it('F12 R6b: đọc lại vai trò lỗi sau khi lưu → báo lỗi nhưng không gỡ phần đang sửa của vai trò khác', async () => {
    const env = await open();
    const planner = await role('Planner (lập kế hoạch)');
    await press(env, planner, 'Ghi đè chuỗi này');
    env.engine.handle('roles.list', boom());
    const impl = await role('Implementer (viết code)');
    await press(env, impl, 'Ghi đè chuỗi này');
    await press(env, impl, 'Lưu');
    expect(await within(impl).findByText('Project ghi đè')).toBeTruthy();
    expect((await within(screen.getByRole('region', { name: 'Ghi đè chuỗi agent' })).findByRole('alert')).textContent).toContain('internal');
    expect(within(await role('Planner (lập kế hoạch)')).getAllByRole('combobox', { name: /^Model dòng/ })).toHaveLength(3);
  });

  it('AC-12-28, AC-12-10 (UI): restrict.providers → nhãn nhóm quy định, dòng ngoài danh sách ghi "Nhóm không cho dùng", chỉ thêm được provider được phép', async () => {
    const env = await open({ config: { team: { restrict: { providers: ['claude'] }, source: { providers: 'team' } } } });
    const box = await role('Reviewer (review)');
    expect(await screen.findByText(/Chỉ dùng được: claude\./)).toBeTruthy();
    await press(env, box, 'Ghi đè chuỗi này');
    const [codex] = within(box).getAllByRole('listitem');
    if (!codex) throw new Error('thiếu dòng');
    expect(within(codex).getByText('Nhóm không cho dùng')).toBeTruthy();
    const provider = within(codex).getByRole<HTMLSelectElement>('combobox', { name: 'Provider dòng 1' });
    // Ô chọn hiện đúng provider đang có, không hiện nhầm Claude.
    expect(provider.value).toBe('codex');
    await press(env, box, 'Thêm dòng');
    expect(within(within(box).getByRole('combobox', { name: 'Provider dòng 4' })).getAllByRole('option').map((o) => o.textContent)).toEqual(['Claude']);
    expect(rowStatus({ provider: 'codex', model: 'default' }, [CLAUDE, CODEX], [])).toBe('team_restricted');
  });

  it('F12 R6c, AC-12-10 (UI): vai trò tuỳ chỉnh lọc năng lực theo vai trò gốc, chuỗi trống theo ghi đè của vai trò gốc; lưu chỉ gồm chuỗi', async () => {
    const env = await open({
      saved: { agents: { roles: { implementer: { chain: [{ provider: 'claude', model: 'haiku' }] } } } },
      roles: { items: [{ id: 'tester', base: 'implementer', label: 'Kiểm thử' }] },
    });
    const box = await role('Kiểm thử (tester)');
    expect(within(box).getByText('Đang dùng chuỗi của vai trò gốc: Implementer (viết code).')).toBeTruthy();
    expect(within(box).getByText('claude / haiku')).toBeTruthy();
    await press(env, box, 'Ghi đè chuỗi này');
    expect(within(within(box).getByRole('combobox', { name: 'Provider dòng 1' })).getAllByRole('option').map((o) => o.textContent)).toEqual(['Claude']);
    await press(env, box, 'Lưu');
    await waitFor(() => expect(env.updates()).toEqual([{ agents: { roles: { tester: { chain: [{ provider: 'claude', model: 'haiku' }] } } } }]));
  });

  it('F12 R6b: đang tải → báo; roles.list lỗi → "Thử lại" đọc lại, mục khác vẫn dùng được', async () => {
    let fail = true;
    const env = await open({ over: { 'providers.status': () => (fail ? boom()() : { items: [CLAUDE] }) } });
    const section = await screen.findByRole('region', { name: 'Ghi đè chuỗi agent' }, LAZY);
    const alert = await within(section).findByRole('alert');
    expect(alert.textContent).toContain('internal');
    expect(await jevBox()).toBeTruthy();
    fail = false;
    await env.user.click(within(alert).getByRole('button', { name: 'Thử lại' }));
    expect(document.activeElement).toBe(section);
    expect(await role('Implementer (viết code)')).toBeTruthy();
  });
});

describe('Tab Agent: vai trò của project (T-12-29, F12 R6c)', () => {
  const app = { customRoles: [{ id: 'security-reviewer', base: 'reviewer' as const, label: 'App' }] };

  it('F12 R6c: chỉ xem, nhãn "project"; trùng id vai trò app → "ghi đè"; chưa commit → cảnh báo; ký tự vô hình hiện ra', async () => {
    await open({
      app,
      roles: {
        items: [
          { id: 'security-reviewer', base: 'reviewer', label: 'Bảo\u202e mật', chain: [{ provider: 'claude', model: 'opus' }] },
          { id: 'tester', base: 'implementer', label: 'Kiểm thử', instructions: 'roles/tester.md' },
        ],
        uncommitted: true,
      },
    });
    const section = await screen.findByRole('region', { name: 'Vai trò của project' }, LAZY);
    const own = await within(section).findByRole('row', { name: /security-reviewer/ });
    expect(own.textContent).toContain('Bảo⟨U+202E⟩ mật');
    expect(within(own).getByText('project')).toBeTruthy();
    expect(within(own).getByText('ghi đè')).toBeTruthy();
    const tester = within(section).getByRole('row', { name: /tester/ });
    expect(within(tester).queryByText('ghi đè')).toBeNull();
    expect(within(tester).getByText('Theo vai trò gốc')).toBeTruthy();
    // T-12-68 (F12 R6d): vai trò có file hướng dẫn thì hiện đường dẫn; vai trò khác thì không.
    expect(tester.textContent).toContain('File hướng dẫn: .aidev/roles/tester.md');
    expect(own.textContent).not.toContain('File hướng dẫn');
    expect(within(section).getByRole('note').textContent).toMatch(/^Chưa commit\. \.aidev\/roles\.yaml/);
    expect(within(section).queryAllByRole('button')).toHaveLength(0);
    // Mỗi id một khung ghi đè: bản project thay bản app.
    expect(screen.getAllByRole('group', { name: /security-reviewer/ })).toHaveLength(1);
  });

  it('F12 R6c: chưa có vai trò → nói rõ; roles.yaml mới tạo chưa commit chỉ project.config biết → vẫn cảnh báo', async () => {
    await open({ config: { files: [{ path: '.aidev/roles.yaml', uncommitted: true }] } });
    const section = await screen.findByRole('region', { name: 'Vai trò của project' }, LAZY);
    expect(await within(section).findByText('Project này chưa có vai trò riêng.')).toBeTruthy();
    expect((await within(section).findByRole('note')).textContent).toContain('Chưa commit.');
  });

  it('AC-12-21 (UI): khai lại vai trò app với base khác → lỗi cấu hình nêu file, mục và hậu quả', async () => {
    await open({ app, roles: { errors: [{ file: '.aidev/roles.yaml', path: '/roles/security-reviewer/base', message: 'x', roleId: 'security-reviewer', reason: 'base_changed' }] } });
    const alert = await screen.findByRole('alert', {}, LAZY);
    expect(alert.textContent).toContain('/roles/security-reviewer/base');
    expect(alert.textContent).toContain('không đổi được vai trò gốc');
  });

  it('Q7 của plan F12: nhãn {vi, ja} theo ngôn ngữ đang dùng; thiếu ja hoặc nhãn chuỗi cũ → giữ nguyên', async () => {
    const env = await open({
      roles: {
        items: [
          { id: 'db-reviewer', base: 'reviewer', label: { vi: 'Review CSDL', ja: 'DBレビュー' } },
          { id: 'tester', base: 'implementer', label: { vi: 'Kiểm thử' } },
          { id: 'docs-writer', base: 'implementer', label: 'Docs' },
        ],
      },
    });
    const section = await screen.findByRole('region', { name: 'Vai trò của project' }, LAZY);
    expect((await within(section).findByRole('row', { name: /db-reviewer/ })).textContent).toContain('Review CSDL');
    expect(await role('Review CSDL (db-reviewer)')).toBeTruthy();
    await act(() => env.i18n.changeLanguage('ja'));
    expect(within(section).getByRole('row', { name: /db-reviewer/ }).textContent).toContain('DBレビュー');
    expect(await role('DBレビュー（db-reviewer）')).toBeTruthy();
    expect(await role('Kiểm thử（tester）')).toBeTruthy();
    expect(await role('Docs（docs-writer）')).toBeTruthy();
  });

  it('AC-12-09: đổi sang 日本語 → tab Agent và hộp xác nhận Jev hiện tiếng Nhật', async () => {
    const env = await open();
    await jevBox();
    await act(() => env.i18n.changeLanguage('ja'));
    await env.user.click(await screen.findByRole('checkbox', { name: 'このプロジェクトで Jev を有効にする' }));
    expect((await screen.findByRole('alertdialog')).textContent).toContain('送信先：「TypeSafe（直接）」の api.typesafe.ai');
  });
});

describe('roles-model (T-12-29)', () => {
  const item = (over: Partial<RoleListItem>): RoleListItem => ({ id: 'reviewer', base: 'reviewer', source: 'builtin', projectId: null, label: null, chain: null, overridesApp: false, workflowsUsing: 0, overriddenBy: [], uncommitted: false, ...over });
  const opus = [{ provider: 'claude', model: 'opus' }];
  const haiku = [{ provider: 'claude', model: 'haiku' }];

  it('F12 R6b: chuỗi thừa hưởng theo thứ tự của resolveAgent', () => {
    const base = item({ chain: opus });
    const sec = item({ id: 'sec', source: 'app', label: 'x' });
    expect(inheritedChain(base, [base], {})).toEqual({ chain: opus, from: 'app' });
    expect(inheritedChain(sec, [base, sec], {})).toEqual({ chain: opus, from: 'base' });
    expect(inheritedChain(sec, [base, sec], { reviewer: { chain: haiku } })).toEqual({ chain: haiku, from: 'base' });
    expect(inheritedChain({ ...sec, chain: haiku }, [base, sec], {})).toEqual({ chain: haiku, from: 'role' });
    expect(effectiveRoles([base, sec, item({ id: 'sec', source: 'project', label: 'y' })]).map((r) => [r.id, r.source])).toEqual([['reviewer', 'builtin'], ['sec', 'project']]);
  });

  it('F12 R6b: ghi đè giữ diversity / onUnavailable đang dùng của vai trò gốc và của bản ghi đè cũ', () => {
    const base = item({ chain: opus, diversity: 'none', onUnavailable: 'next' });
    expect(overrideWith(haiku, base, undefined)).toEqual({ chain: haiku, diversity: 'none', onUnavailable: 'next' });
    expect(overrideWith(haiku, base, { chain: opus, diversity: 'provider' })).toEqual({ chain: haiku, diversity: 'provider' });
    expect(overrideWith(haiku, { ...base, id: 'sec', source: 'project' }, undefined)).toEqual({ chain: haiku });
  });
});
