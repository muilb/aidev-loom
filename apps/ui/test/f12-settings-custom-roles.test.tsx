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
import { definitionOf, labelErrors, labelFieldsOf, labelValid, roleIdProblem, toDefinition, toLabel, usesRole, EMPTY_ROLE_FORM } from '../src/screens/settings/custom-role-model.ts';
import { createFakeAgents, fakeProvider } from '../src/screens/settings/fake-agents.ts';
import { FAKE_BUILT_IN_IMPLEMENT } from '../src/screens/workflows/fake.ts';
import { openRole, renderInShell, roleRow, seededSettings } from './f12-shell-harness.tsx';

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

async function setup({ roles = [], project, lng = 'vi' }: { roles?: RoleDefinition[]; project?: FakeProjectRoles; lng?: 'vi' | 'ja' } = {}) {
  const settings = seededSettings({ lastScreen: 'settings', settings: { category: 'agent' } }, lng);
  settings.setCustomRoles(roles);
  const projects = createFakeProjects();
  const env = await renderInShell({
    ...settings.handlers,
    ...createFakeAgents({ providers: [CLAUDE, CODEX] }).handlers,
    ...projects.handlers,
    ...createFakeRoles({ settings: settings.current, setCustomRoles: settings.setCustomRoles, projects: projects.list, workflowRoles: () => Object.values(WORKFLOWS), roles: project ? { [FAKE_PROJECT_IDS.webShop]: project } : {} }).handlers,
    ...workflowHandlers,
  }, lng);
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
    expect(toDefinition({ ...EMPTY_ROLE_FORM, id: 'tester', labelVi: ' Tester ', labelJa: '  ', description: '  ', diversity: 'none' })).toEqual({ id: 'tester', base: 'implementer', label: { vi: 'Tester' } });
    expect(toDefinition({ ...EMPTY_ROLE_FORM, id: 'sec', labelJa: 'S', base: 'reviewer', diversity: 'provider', onUnavailable: 'next', chain: [{ provider: 'claude', model: ' opus ' }] })).toEqual({
      id: 'sec', base: 'reviewer', label: { ja: 'S' }, chain: [{ provider: 'claude', model: 'opus' }], diversity: 'provider', onUnavailable: 'next',
    });
    const item = { ...SEC, source: 'app', projectId: null, chain: SEC.chain ?? null, overridesApp: false, workflowsUsing: 0, overriddenBy: [], uncommitted: false } as RoleListItem;
    expect(definitionOf(item)).toEqual(SEC);
    expect(definitionOf(item, { chain: null })).toEqual({ id: SEC.id, base: 'reviewer', label: SEC.label, description: 'Soát secret' });
    expect(definitionOf(item, { onUnavailable: 'next' })).toEqual({ ...SEC, onUnavailable: 'next' });
    expect(usesRole({ steps: [{ id: 'a', uses: 'agent', with: { role: 'tester', prompt: 'x' } }] }, 'tester')).toBe(true);
    expect(usesRole({ steps: [{ id: 'a', uses: 'review', with: { reviewers: [{}, { role: 'tester' }] } }] }, 'tester')).toBe(true);
    expect(usesRole({ steps: [{ id: 'a', uses: 'check', with: { role: 'tester' } }] }, 'tester')).toBe(false);
  });
});

describe('Settings › Agent › Vai trò tuỳ chỉnh (T-12-35)', () => {
  it('AC-12-20 (UI): tạo `tester` base implementer, chuỗi trống → `role.save` không có chuỗi; ô chọn agent không có Codex; hiện lồng dưới Implementer', async () => {
    const env = await setup();
    const dlg = await openAdd(env.user);
    await env.user.type(within(dlg).getByLabelText('Id'), 'tester');
    await env.user.type(within(dlg).getByLabelText('Nhãn (VI)'), 'Tester');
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
    await waitFor(() => expect(env.calls('role.save')).toEqual([{ id: 'tester', base: 'implementer', label: { vi: 'Tester' } }]));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const row = await roleRow('Tester (tester)');
    // Hàng của vai trò tuỳ chỉnh nằm ngay dưới hàng của vai trò gốc.
    expect(row.previousElementSibling).toBe(await roleRow('Implementer (viết code)'));
    expect(within(row).getByText('tester · vai trò tuỳ chỉnh, dùng trong 0 workflow')).toBeTruthy();
    expect(within(row).getByText('Dùng chuỗi của Implementer')).toBeTruthy();
    const box = await openRole('Tester (tester)');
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
    await env.user.type(within(dlg).getByLabelText('Nhãn (VI)'), 'X');
    expect(create.disabled).toBe(true);
    await env.user.clear(within(dlg).getByLabelText('Id'));
    await env.user.type(within(dlg).getByLabelText('Id'), 'qa');
    expect(create.disabled).toBe(false);
    await env.user.clear(within(dlg).getByLabelText('Nhãn (VI)'));
    expect(create.disabled).toBe(true);
    expect(env.calls('role.save')).toEqual([]);
    // Engine từ chối (ví dụ chuỗi không thoả năng lực) → báo mã, hộp vẫn mở với nội dung cũ.
    env.engine.handle('role.save', () => {
      throw new ApiFailure(apiError('invalid_input', 'chuỗi', { reason: 'role_capability' }));
    });
    await env.user.type(within(dlg).getByLabelText('Nhãn (VI)'), 'QA');
    await env.user.click(create);
    expect((await within(dlg).findByRole('alert')).textContent).toMatch(/Không lưu được vai trò tuỳ chỉnh/);
    expect(within(dlg).getByLabelText<HTMLInputElement>('Id').value).toBe('qa');
  });

  it('F12 R6c: base reviewer → `diversity` (`none` hỏi xác nhận) và `onUnavailable` vào `role.save`', async () => {
    const env = await setup();
    const dlg = await openAdd(env.user);
    await env.user.type(within(dlg).getByLabelText('Id'), 'sec');
    await env.user.type(within(dlg).getByLabelText('Nhãn (VI)'), 'Sec');
    await env.user.selectOptions(within(dlg).getByLabelText('Vai trò gốc'), 'reviewer');
    await env.user.selectOptions(within(dlg).getByRole('combobox', { name: 'Khác biệt với implementer' }), 'none');
    await env.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Bỏ yêu cầu' }));
    await env.user.selectOptions(within(dlg).getByRole('combobox', { name: 'Khi model lỗi lúc chạy (không dùng được / hết hạn mức)' }), 'next');
    await env.user.click(within(dlg).getByRole('button', { name: 'Tạo vai trò' }));
    await waitFor(() => expect(env.settings.current().agents.customRoles).toEqual([{ id: 'sec', base: 'reviewer', label: { vi: 'Sec' }, diversity: 'none', onUnavailable: 'next' }]));
  });

  it('F12 R6c: sửa vai trò đã có — chuỗi riêng / về chuỗi của base / onUnavailable, giữ nhãn, mô tả, base', async () => {
    const env = await setup({ roles: [SEC] });
    const box = await openRole('Reviewer bảo mật (security-reviewer)');
    expect((await roleRow('Reviewer bảo mật (security-reviewer)')).previousElementSibling).toBe(await roleRow('Reviewer (review)'));
    expect(within(box).getByText('Chuỗi riêng')).toBeTruthy();
    expect(within(box).getByText('Soát secret')).toBeTruthy();
    expect(within(box).getByText(/Dùng trong 2 workflow/)).toBeTruthy();
    await env.user.selectOptions(within(box).getByRole('combobox', { name: 'Khi model lỗi lúc chạy (không dùng được / hết hạn mức)' }), 'next');
    await waitFor(() => expect(env.calls('role.save')).toEqual([{ ...SEC, onUnavailable: 'next' }]));
    await env.user.click(within(await openRole('Reviewer bảo mật (security-reviewer)')).getByRole('button', { name: 'Dùng chuỗi của vai trò gốc' }));
    await waitFor(() => expect(env.settings.current().agents.customRoles).toEqual([{ id: SEC.id, base: 'reviewer', label: SEC.label, description: 'Soát secret', onUnavailable: 'next' }]));
    expect(within(await openRole('Reviewer bảo mật (security-reviewer)')).getByText('Theo vai trò gốc')).toBeTruthy();
    // Vai trò gốc không đổi: không lần lưu nào đổi base, và lệnh của vai trò gốc không bị gọi.
    expect(env.calls('role.save').every((c) => (c as RoleDefinition).base === 'reviewer')).toBe(true);
    expect(env.calls('settings.update')).toEqual([]);
  });

  it('F12 R6c: xoá vai trò đang được workflow dùng → cảnh báo kèm danh sách workflow; huỷ thì không xoá, đồng ý thì `role.remove`', async () => {
    const env = await setup({ roles: [SEC, { id: 'tester', base: 'implementer', label: 'Tester' }] });
    const box = await openRole('Reviewer bảo mật (security-reviewer)');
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
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Sửa Reviewer bảo mật (security-reviewer)' })).toBeNull());
    expect(env.calls('role.remove')).toEqual([{ id: 'security-reviewer' }]);

    // Vai trò không workflow nào dùng: không đọc workflow, câu "không workflow nào".
    const reads = env.calls('workflow.get').length;
    await env.user.click(within(await openRole('Tester (tester)')).getByRole('button', { name: 'Xoá vai trò' }));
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

describe('Nhãn VI / JA của vai trò tuỳ chỉnh (T-12-35, Q7 của plan F12)', () => {
  it('Owner 24/12: chỉ cần một ô; ô trống bỏ hẳn khoá; nhãn chuỗi cũ vào ô VI; lỗi engine theo khoá `label` / `label.vi` / `label.ja`', () => {
    expect(toLabel({ labelVi: ' Kiểm thử ', labelJa: '' })).toEqual({ vi: 'Kiểm thử' });
    expect(toLabel({ labelVi: '  ', labelJa: 'テスター' })).toEqual({ ja: 'テスター' });
    expect(toLabel({ labelVi: 'A', labelJa: 'B' })).toEqual({ vi: 'A', ja: 'B' });
    expect(labelValid({ labelVi: ' ', labelJa: '  ' })).toBe(false);
    expect(labelValid({ labelVi: '', labelJa: 'B' })).toBe(true);
    expect(labelFieldsOf('Tester')).toEqual({ labelVi: 'Tester', labelJa: '' });
    expect(labelFieldsOf({ ja: 'テスター' })).toEqual({ labelVi: '', labelJa: 'テスター' });
    expect(labelFieldsOf(null)).toEqual({ labelVi: '', labelJa: '' });
    expect(labelErrors(apiError('invalid_input', 'x', { fieldErrors: { 'label.vi': 'too_big', label: 'invalid_union', id: 'x' } }))).toEqual({ vi: 'too_big', all: 'invalid_union' });
    expect(labelErrors(null)).toEqual({});
  });

  it('Thêm vai trò: chỉ JA → `{ja}`; cả hai → `{vi, ja}`; cả hai trống (kể cả chỉ có dấu cách) → không tạo được', async () => {
    const env = await setup();
    let dlg = await openAdd(env.user);
    const create = () => within(dlg).getByRole<HTMLButtonElement>('button', { name: 'Tạo vai trò' });
    await env.user.type(within(dlg).getByLabelText('Id'), 'tester');
    expect(create().disabled).toBe(true);
    await env.user.type(within(dlg).getByLabelText('Nhãn (VI)'), '   ');
    expect(create().disabled).toBe(true);
    await env.user.clear(within(dlg).getByLabelText('Nhãn (VI)'));
    await env.user.type(within(dlg).getByLabelText('Nhãn (JA)'), 'テスター');
    expect(create().disabled).toBe(false);
    await env.user.click(create());
    await waitFor(() => expect(env.calls('role.save')).toEqual([{ id: 'tester', base: 'implementer', label: { ja: 'テスター' } }]));
    // Giao diện VI, nhãn chỉ có JA → hiện nhãn JA.
    expect(await openRole('テスター (tester)')).toBeTruthy();

    dlg = await openAdd(env.user);
    await env.user.type(within(dlg).getByLabelText('Id'), 'qa');
    await env.user.type(within(dlg).getByLabelText('Nhãn (VI)'), 'Kiểm thử');
    await env.user.type(within(dlg).getByLabelText('Nhãn (JA)'), '品質');
    await env.user.click(create());
    await waitFor(() => expect(env.settings.current().agents.customRoles?.[1]).toEqual({ id: 'qa', base: 'implementer', label: { vi: 'Kiểm thử', ja: '品質' } }));
    expect(await openRole('Kiểm thử (qa)')).toBeTruthy();
  });

  it('Sửa nhãn vai trò có nhãn chuỗi cũ: chuỗi vào ô VI, ô JA trống; lưu `{vi, ja}` giữ phần khác; cả hai trống → không lưu; lỗi engine hiện đúng ô', async () => {
    const env = await setup({ roles: [SEC] });
    const box = await openRole('Reviewer bảo mật (security-reviewer)');
    await env.user.click(within(box).getByRole('button', { name: 'Sửa nhãn' }));
    const dlg = await screen.findByRole('dialog', { name: 'Sửa nhãn vai trò Reviewer bảo mật' });
    const vi = within(dlg).getByLabelText<HTMLInputElement>('Nhãn (VI)');
    const ja = within(dlg).getByLabelText<HTMLInputElement>('Nhãn (JA)');
    const saveBtn = within(dlg).getByRole<HTMLButtonElement>('button', { name: 'Lưu' });
    expect([vi.value, ja.value]).toEqual(['Reviewer bảo mật', '']);
    await env.user.clear(vi);
    expect(saveBtn.disabled).toBe(true);
    await env.user.type(vi, 'Soát bảo mật');
    await env.user.type(ja, 'セキュリティ');
    // Engine từ chối ô JA → lỗi ở ô JA, hộp giữ nội dung.
    env.engine.handle('role.save', () => {
      throw new ApiFailure(apiError('invalid_input', 'nhãn', { fieldErrors: { 'label.ja': 'too_big' } }));
    });
    await env.user.click(saveBtn);
    expect((await within(dlg).findByRole('alert')).textContent).toMatch(/mã invalid_input/);
    expect(ja.getAttribute('aria-invalid')).toBe('true');
    expect(vi.getAttribute('aria-invalid')).toBe('false');
    expect(document.getElementById(ja.getAttribute('aria-describedby')?.split(' ')[0] ?? '')?.textContent).toMatch(/Nhãn không hợp lệ \(mã too_big\)/);
    expect(ja.value).toBe('セキュリティ');
    env.engine.handle('role.save', (def: ApiParsedInput<'role.save'>) => def);
    await env.user.click(saveBtn);
    await waitFor(() => expect(env.calls('role.save').at(-1)).toEqual({ ...SEC, label: { vi: 'Soát bảo mật', ja: 'セキュリティ' } }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('hiện nhãn theo ngôn ngữ giao diện (JA → ô JA, thiếu thì VI; nhãn chuỗi cũ giữ nguyên)', async () => {
    await setup({ lng: 'ja', roles: [{ id: 'tester', base: 'implementer', label: { vi: 'Kiểm thử', ja: 'テスター' } }, { id: 'qa', base: 'implementer', label: { vi: 'Chất lượng' } }, { id: 'old', base: 'implementer', label: 'Cũ' }] });
    expect(await openRole('テスター (tester)')).toBeTruthy();
    expect(await openRole('Chất lượng (qa)')).toBeTruthy();
    expect(await openRole('Cũ (old)')).toBeTruthy();
    expect(within(await openRole('テスター (tester)')).getByRole('button', { name: 'ラベルを編集' })).toBeTruthy();
  });
});
