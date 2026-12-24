// @vitest-environment jsdom
// T-12-35: Settings › Agent › Vai trò tuỳ chỉnh (F12 R6c) trên engine giả — hộp "Thêm vai trò", chuỗi lọc theo năng lực của
// vai trò gốc (AC-12-20 UI), lồng dưới vai trò gốc + số workflow, không đổi base, xoá có cảnh báo danh sách workflow, vai trò
// của project chỉ xem và lỗi `.aidev/roles.yaml` đổi `base` (AC-12-21 UI).
import { ApiFailure, apiError, WORKFLOW_SCHEMA, WorkflowSchema, type ApiParsedInput, type ProviderStatus, type RoleDefinition, type RoleListItem } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeRoles, type FakeProjectRoles } from '../src/screens/projects/fake-roles.ts';
import { FAKE_PROJECT_IDS, createFakeProjects } from '../src/screens/projects/fake.ts';
import { definitionOf, roleIdProblem, toDefinition, usesRole, EMPTY_ROLE_FORM } from '../src/screens/settings/custom-role-model.ts';
import { createFakeAgents, fakeProvider } from '../src/screens/settings/fake-agents.ts';
import { FAKE_BUILT_IN_IMPLEMENT } from '../src/screens/workflows/fake.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);

const LAZY = { timeout: 5000 };
const CLAUDE = fakeProvider('claude');
/** Codex: không ghi file → không cho implementer (AC-12-10, AC-12-20). */
const CODEX: ProviderStatus = fakeProvider('codex', { models: [{ id: 'gpt-5', alias: 'default', family: 'gpt-5', capabilities: { structuredOutput: true, effort: [] }, costTier: 'mid' }] }, false);
const SEC: RoleDefinition = { id: 'security-reviewer', base: 'reviewer', label: 'Reviewer bảo mật', description: 'Soát secret', chain: [{ provider: 'claude', model: 'opus' }] };

/** Workflow cấp app giả: `review-sec` và `audit-all` dùng `security-reviewer`, `implement` không. */
const WORKFLOWS: Record<string, string[]> = { 'review-sec': ['security-reviewer'], implement: ['implementer'], 'audit-all': ['planner', 'security-reviewer'] };
const workflowHandlers = {
  'workflow.list': () => ({ items: Object.keys(WORKFLOWS).map((id) => ({ ...FAKE_BUILT_IN_IMPLEMENT, id, title: `WF ${id}` })) }),
  'workflow.get': ({ id }: ApiParsedInput<'workflow.get'>) => ({
    workflow: WorkflowSchema.parse({ schema: WORKFLOW_SCHEMA, id, title: `WF ${id}`, steps: (WORKFLOWS[id] ?? []).map((role, i) => ({ id: `s${i}`, uses: 'agent', with: { role, profile: 'read-only', prompt: 'x' } })) }),
    source: 'built-in' as const,
    hash: 'a'.repeat(64),
  }),
};

async function setup({ roles = [], project }: { roles?: RoleDefinition[]; project?: FakeProjectRoles } = {}) {
  const settings = seededSettings({ lastScreen: 'settings', settings: { category: 'agent' } });
  settings.setCustomRoles(roles);
  const projects = createFakeProjects();
  const env = await renderInShell({
    ...settings.handlers,
    ...createFakeAgents({ providers: [CLAUDE, CODEX] }).handlers,
    ...projects.handlers,
    ...createFakeRoles({ settings: settings.current, setCustomRoles: settings.setCustomRoles, projects: projects.list, workflowRoles: () => Object.values(WORKFLOWS), roles: project ? { [FAKE_PROJECT_IDS.webShop]: project } : {} }).handlers,
    ...workflowHandlers,
  });
  const calls = (name: string) => env.engine.calls.filter((c) => c.name === name).map((c) => c.input);
  return { ...env, settings, calls, user: userEvent.setup() };
}

const openAdd = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('button', { name: 'Thêm vai trò' }, LAZY));
  return screen.findByRole('dialog', { name: 'Thêm vai trò tuỳ chỉnh' });
};
const providerOptions = (box: HTMLElement) => [...within(box).getByRole<HTMLSelectElement>('combobox', { name: 'Provider dòng 1' }).options].map((o) => o.value);

describe('custom-role-model (T-12-35)', () => {
  const items = [{ id: 'tester', source: 'app' }, { id: 'web-only', source: 'project' }] as RoleListItem[];

  it('F12 R6c: id sai dạng / trùng vai trò gốc / trùng vai trò cấp app; trùng vai trò project thì được (ghi đè)', () => {
    expect(roleIdProblem('Tester', items)).toBe('format');
    expect(roleIdProblem('t', items)).toBe('format');
    expect(roleIdProblem('reviewer', items)).toBe('builtin');
    expect(roleIdProblem('tester', items)).toBe('taken');
    expect(roleIdProblem('web-only', items)).toBeNull();
    expect(roleIdProblem('qa-bot', items)).toBeNull();
  });

  it('F12 R6c: định nghĩa gửi đi bỏ phần trống; `diversity` chỉ khi base reviewer; chuỗi trống = dùng chuỗi của base', () => {
    expect(toDefinition({ ...EMPTY_ROLE_FORM, id: 'tester', label: ' Tester ', description: '  ', diversity: 'none' })).toEqual({ id: 'tester', base: 'implementer', label: 'Tester' });
    expect(toDefinition({ ...EMPTY_ROLE_FORM, id: 'sec', label: 'S', base: 'reviewer', diversity: 'provider', onUnavailable: 'next', chain: [{ provider: 'claude', model: ' opus ' }] })).toEqual({
      id: 'sec', base: 'reviewer', label: 'S', chain: [{ provider: 'claude', model: 'opus' }], diversity: 'provider', onUnavailable: 'next',
    });
    const item = { ...SEC, source: 'app', projectId: null, chain: SEC.chain ?? null, overridesApp: false, workflowsUsing: 0, overriddenBy: [], uncommitted: false } as RoleListItem;
    expect(definitionOf(item)).toEqual(SEC);
    expect(definitionOf(item, { chain: null })).toEqual({ id: SEC.id, base: 'reviewer', label: SEC.label, description: 'Soát secret' });
    expect(definitionOf(item, { onUnavailable: 'next' })).toEqual({ ...SEC, onUnavailable: 'next' });
    expect(usesRole({ steps: [{ id: 'a', uses: 'agent', with: { role: 'tester', prompt: 'x' } }] }, 'tester')).toBe(true);
    expect(usesRole({ steps: [{ id: 'a', uses: 'check', with: { role: 'tester' } }] }, 'tester')).toBe(false);
  });
});

describe('Settings › Agent › Vai trò tuỳ chỉnh (T-12-35)', () => {
  it('AC-12-20 (UI): tạo `tester` base implementer, chuỗi trống → `role.save` không có chuỗi; ô chọn agent không có Codex; hiện lồng dưới Implementer', async () => {
    const env = await setup();
    const dlg = await openAdd(env.user);
    await env.user.type(within(dlg).getByLabelText('Id'), 'tester');
    await env.user.type(within(dlg).getByLabelText('Nhãn'), 'Tester');
    await env.user.click(within(dlg).getByRole('button', { name: 'Thêm dòng' }));
    expect(providerOptions(dlg)).toEqual(['claude']);
    // Đổi base sang reviewer → bỏ dòng cũ; dòng mới có Codex (reviewer nhận provider không ghi file).
    await env.user.selectOptions(within(dlg).getByLabelText('Vai trò gốc'), 'reviewer');
    expect(within(dlg).queryByRole('combobox', { name: 'Provider dòng 1' })).toBeNull();
    await env.user.click(within(dlg).getByRole('button', { name: 'Thêm dòng' }));
    expect(providerOptions(dlg)).toEqual(['claude', 'codex']);
    await env.user.selectOptions(within(dlg).getByLabelText('Vai trò gốc'), 'implementer');
    expect(within(dlg).queryByRole('combobox', { name: 'Khác biệt với implementer' })).toBeNull();
    await env.user.click(within(dlg).getByRole('button', { name: 'Tạo vai trò' }));
    await waitFor(() => expect(env.calls('role.save')).toEqual([{ id: 'tester', base: 'implementer', label: 'Tester' }]));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const nested = await screen.findByRole('list', { name: 'Vai trò tuỳ chỉnh dựa trên Implementer (viết code)' });
    const box = within(nested).getByRole('group', { name: 'Tester (tester)' });
    expect(within(box).getByText('Theo vai trò gốc')).toBeTruthy();
    expect(within(box).getByText('Vai trò gốc: Implementer (viết code) (không đổi được) · Dùng trong 0 workflow')).toBeTruthy();
    // Chuỗi đang dùng = chuỗi implementer; ô chọn của vai trò không có Codex; không có ô đổi base.
    expect(within(within(box).getByRole('list', { name: 'Chuỗi của vai trò gốc' })).getAllByRole('listitem')[0]?.textContent).toMatch(/^claude \/ /);
    await env.user.click(within(box).getByRole('button', { name: 'Thêm dòng' }));
    expect(providerOptions(box)).toEqual(['claude']);
    expect(within(box).queryByLabelText('Vai trò gốc')).toBeNull();
    expect(within(box).queryByRole('combobox', { name: 'Khác biệt với implementer' })).toBeNull();
  });

  it('F12 R6c: id trùng vai trò gốc / vai trò đã có hoặc thiếu nhãn → không tạo được; lỗi engine giữ nguyên nội dung hộp', async () => {
    const env = await setup({ roles: [SEC] });
    const dlg = await openAdd(env.user);
    const create = within(dlg).getByRole<HTMLButtonElement>('button', { name: 'Tạo vai trò' });
    await env.user.type(within(dlg).getByLabelText('Id'), 'reviewer');
    expect(within(dlg).getByText('Trùng tên vai trò gốc.')).toBeTruthy();
    await env.user.clear(within(dlg).getByLabelText('Id'));
    await env.user.type(within(dlg).getByLabelText('Id'), 'security-reviewer');
    expect(within(dlg).getByText('Đã có vai trò với id này.')).toBeTruthy();
    await env.user.type(within(dlg).getByLabelText('Nhãn'), 'X');
    expect(create.disabled).toBe(true);
    await env.user.clear(within(dlg).getByLabelText('Id'));
    await env.user.type(within(dlg).getByLabelText('Id'), 'qa');
    expect(create.disabled).toBe(false);
    await env.user.clear(within(dlg).getByLabelText('Nhãn'));
    expect(create.disabled).toBe(true);
    expect(env.calls('role.save')).toEqual([]);
    // Engine từ chối (ví dụ chuỗi không thoả năng lực) → báo mã, hộp vẫn mở với nội dung cũ.
    env.engine.handle('role.save', () => {
      throw new ApiFailure(apiError('invalid_input', 'chuỗi', { reason: 'role_capability' }));
    });
    await env.user.type(within(dlg).getByLabelText('Nhãn'), 'QA');
    await env.user.click(create);
    expect((await within(dlg).findByRole('alert')).textContent).toMatch(/Không lưu được vai trò tuỳ chỉnh/);
    expect(within(dlg).getByLabelText<HTMLInputElement>('Id').value).toBe('qa');
  });

  it('F12 R6c: base reviewer → `diversity` (`none` hỏi xác nhận) và `onUnavailable` vào `role.save`', async () => {
    const env = await setup();
    const dlg = await openAdd(env.user);
    await env.user.type(within(dlg).getByLabelText('Id'), 'sec');
    await env.user.type(within(dlg).getByLabelText('Nhãn'), 'Sec');
    await env.user.selectOptions(within(dlg).getByLabelText('Vai trò gốc'), 'reviewer');
    await env.user.selectOptions(within(dlg).getByRole('combobox', { name: 'Khác biệt với implementer' }), 'none');
    await env.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Bỏ yêu cầu' }));
    await env.user.selectOptions(within(dlg).getByRole('combobox', { name: 'Khi model lỗi lúc chạy (không dùng được / hết hạn mức)' }), 'next');
    await env.user.click(within(dlg).getByRole('button', { name: 'Tạo vai trò' }));
    await waitFor(() => expect(env.settings.current().agents.customRoles).toEqual([{ id: 'sec', base: 'reviewer', label: 'Sec', diversity: 'none', onUnavailable: 'next' }]));
  });

  it('F12 R6c: sửa vai trò đã có — chuỗi riêng / về chuỗi của base / onUnavailable, giữ nhãn, mô tả, base', async () => {
    const env = await setup({ roles: [SEC] });
    const box = await screen.findByRole('group', { name: 'Reviewer bảo mật (security-reviewer)' }, LAZY);
    expect(within(screen.getByRole('list', { name: 'Vai trò tuỳ chỉnh dựa trên Reviewer (review)' })).getByRole('group')).toBe(box);
    expect(within(box).getByText('Chuỗi riêng')).toBeTruthy();
    expect(within(box).getByText('Soát secret')).toBeTruthy();
    expect(within(box).getByText(/Dùng trong 2 workflow/)).toBeTruthy();
    await env.user.selectOptions(within(box).getByRole('combobox', { name: 'Khi model lỗi lúc chạy (không dùng được / hết hạn mức)' }), 'next');
    await waitFor(() => expect(env.calls('role.save')).toEqual([{ ...SEC, onUnavailable: 'next' }]));
    await env.user.click(within(await screen.findByRole('group', { name: 'Reviewer bảo mật (security-reviewer)' })).getByRole('button', { name: 'Dùng chuỗi của vai trò gốc' }));
    await waitFor(() => expect(env.settings.current().agents.customRoles).toEqual([{ id: SEC.id, base: 'reviewer', label: SEC.label, description: 'Soát secret', onUnavailable: 'next' }]));
    expect(within(await screen.findByRole('group', { name: 'Reviewer bảo mật (security-reviewer)' })).getByText('Theo vai trò gốc')).toBeTruthy();
    // Vai trò gốc không đổi: không lần lưu nào đổi base, và lệnh của vai trò gốc không bị gọi.
    expect(env.calls('role.save').every((c) => (c as RoleDefinition).base === 'reviewer')).toBe(true);
    expect(env.calls('settings.update')).toEqual([]);
  });

  it('F12 R6c: xoá vai trò đang được workflow dùng → cảnh báo kèm danh sách workflow; huỷ thì không xoá, đồng ý thì `role.remove`', async () => {
    const env = await setup({ roles: [SEC, { id: 'tester', base: 'implementer', label: 'Tester' }] });
    const box = await screen.findByRole('group', { name: 'Reviewer bảo mật (security-reviewer)' }, LAZY);
    await env.user.click(within(box).getByRole('button', { name: 'Xoá vai trò' }));
    let dlg = await screen.findByRole('alertdialog', { name: 'Xoá vai trò Reviewer bảo mật?' });
    expect(within(dlg).getByText('2 workflow đang dùng vai trò này sẽ lỗi validate và không tạo session được:')).toBeTruthy();
    const list = await within(dlg).findByRole('list', { name: 'Workflow đang dùng vai trò' });
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['WF review-sec review-sec', 'WF audit-all audit-all']);
    await env.user.click(within(dlg).getByRole('button', { name: 'Huỷ' }));
    expect(env.calls('role.remove')).toEqual([]);

    await env.user.click(within(box).getByRole('button', { name: 'Xoá vai trò' }));
    dlg = await screen.findByRole('alertdialog');
    await env.user.click(within(dlg).getByRole('button', { name: 'Xoá vai trò' }));
    await waitFor(() => expect(env.settings.current().agents.customRoles?.map((r) => r.id)).toEqual(['tester']));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Reviewer bảo mật (security-reviewer)' })).toBeNull());
    expect(env.calls('role.remove')).toEqual([{ id: 'security-reviewer' }]);

    // Vai trò không workflow nào dùng: không đọc workflow, câu "không workflow nào".
    const reads = env.calls('workflow.get').length;
    await env.user.click(within(screen.getByRole('group', { name: 'Tester (tester)' })).getByRole('button', { name: 'Xoá vai trò' }));
    expect(within(await screen.findByRole('alertdialog')).getByText('Không workflow nào đang dùng vai trò này.')).toBeTruthy();
    expect(env.calls('workflow.get')).toHaveLength(reads);
  });

  it('AC-12-21 (UI): `.aidev/roles.yaml` đổi base của vai trò app → lỗi cấu hình ở Settings kèm tên project; vai trò project chỉ xem', async () => {
    const project: FakeProjectRoles = {
      items: [{ id: 'tester', base: 'implementer', label: 'Tester nhóm', chain: [{ provider: 'claude', model: 'sonnet' }] }],
      errors: [{ file: '.aidev/roles.yaml', path: '/roles/security-reviewer', message: 'base đổi', roleId: 'security-reviewer', reason: 'base_changed' }],
      uncommitted: true,
    };
    const env = await setup({ roles: [SEC, { id: 'tester', base: 'implementer', label: 'Tester' }], project });
    const section = await screen.findByRole('region', { name: 'Vai trò của project' }, LAZY);
    expect(await within(section).findByRole('heading', { name: 'web-shop' })).toBeTruthy();
    expect(within(section).getByRole('alert').textContent).toMatch(/\.aidev\/roles\.yaml \/roles\/security-reviewer: không đổi được vai trò gốc/);
    await env.user.selectOptions(within(section).getByLabelText('Xem vai trò của project'), FAKE_PROJECT_IDS.webShop);
    const table = await within(section).findByRole('table');
    const row = within(table).getByRole('row', { name: /Tester nhóm/ });
    expect(within(row).getByText('project')).toBeTruthy();
    expect(within(row).getByText('ghi đè')).toBeTruthy();
    expect(table.querySelectorAll('input, select, button, textarea')).toHaveLength(0);
    expect(within(section).getByRole('note').textContent).toMatch(/\.aidev\/roles\.yaml/);
  });
});
