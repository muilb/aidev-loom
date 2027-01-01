// @vitest-environment jsdom
// T-02-09: base, cảnh báo, ràng buộc nhóm trong Xem trước và lý do chặn nút Bắt đầu (F02 R5, R6, R7) trên engine giả.
import { ApiFailure, SESSION_BUDGET_HARD_CAP, apiError, type ApiError, type Project, type ProjectHealth } from '@aidev/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { FAKE_CHAT_WORKFLOW, FAKE_FIX_TICKET_WORKFLOW, FAKE_IMPLEMENT_WORKFLOW, createFakeNewSession, fakeBase, type FakeNewSessionOptions } from '../src/dialogs/new-session/fake.ts';
import { NewSessionDialog } from '../src/dialogs/new-session/index.ts';
import { blockReason, type BlockInput } from '../src/dialogs/new-session/model.ts';
import { EngineProvider } from '../src/engine/EngineProvider.tsx';
import { createQueryClient } from '../src/engine/query-client.ts';
import { createI18n } from '../src/i18n/i18n.ts';
import { createFakeProjectConfig, type FakeConfigSeed } from '../src/screens/projects/fake-config.ts';
import { FAKE_PROJECT_IDS, createFakeProjects, defaultFakeProjects, fakeProject } from '../src/screens/projects/fake.ts';
import { createFakeAgents } from '../src/screens/settings/fake-agents.ts';
import { createFakeSettings } from '../src/screens/settings/fake.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

const HEALTH: ProjectHealth = { trustRequired: false, requiresUpdate: false, fetchStale: false, identityMissing: false, teamConfigDiffers: false };
const WEB = FAKE_PROJECT_IDS.webShop;

interface Opts extends FakeNewSessionOptions {
  project?: Partial<Project>;
  projectId?: string | null;
  config?: FakeConfigSeed;
  workflowId?: string;
  createError?: ApiError;
}

async function open(opts: Opts = {}) {
  const items = defaultFakeProjects().map((p) => (p.id === WEB ? fakeProject({ ...p, ...opts.project }) : p));
  const projects = createFakeProjects(items);
  const ns = createFakeNewSession({ workflows: [FAKE_CHAT_WORKFLOW, FAKE_IMPLEMENT_WORKFLOW], ...opts });
  const handlers = { ...createFakeSettings().handlers, ...projects.handlers, ...createFakeProjectConfig(opts.config).handlers, ...ns.handlers };
  if (opts.createError) {
    const err = opts.createError;
    handlers['session.create'] = () => {
      throw new ApiFailure(err);
    };
  }
  const engine = createFakeEngine({ handlers });
  const onCreated = vi.fn();
  const onOpenTrust = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <EngineProvider transport={engine}>
      <QueryClientProvider client={createQueryClient()}>
        <I18nextProvider i18n={createI18n('vi')}>
          <NewSessionDialog open onOpenChange={onOpenChange} projectId={opts.projectId === undefined ? WEB : opts.projectId} workflowId={opts.workflowId ?? 'implement'} request="Thêm validate email" onCreated={onCreated} onOpenTrust={onOpenTrust} />
        </I18nextProvider>
      </QueryClientProvider>
    </EngineProvider>,
  );
  const user = userEvent.setup();
  await screen.findByRole('textbox', { name: 'Token' });
  const calls = (name: string) => engine.calls.filter((c) => c.name === name).map((c) => c.input as Record<string, unknown>);
  return { engine, user, projects, items, calls, onOpenTrust, onOpenChange };
}

const start = () => screen.getByRole('button', { name: /Bắt đầu/ });
const enabled = () => waitFor(() => expect(start().getAttribute('aria-disabled')).toBe('false'));
const disabled = () => expect(start().getAttribute('aria-disabled')).toBe('true');
const baseBox = () => within(screen.getByRole('group', { name: 'Base' }));

describe('File cấu hình đuôi .yml ở hộp Session mới (T-05-67)', () => {
  it('AC-12-54: báo đủ mọi file `.yml` không có hiệu lực, vẫn tạo được session', async () => {
    const names = ['checks.yml', 'guards.yml', 'policy.yml', 'project.yml', 'roles.yml', 'checks.yaml'];
    const env = await open({ config: { files: names.map((n) => ({ path: `.aidev/${n}`, uncommitted: false })) } });
    const found = () => screen.getAllByRole('note').map((n) => n.textContent ?? '').filter((x) => x.includes('không có hiệu lực vì app chỉ đọc'));
    await waitFor(() => expect(found()).toHaveLength(5));
    expect(found().map((x) => x.split(' ')[0])).toEqual(['.aidev/project.yml', '.aidev/checks.yml', '.aidev/guards.yml', '.aidev/policy.yml', '.aidev/roles.yml']);
    expect(found()[1]).toContain('xoá .aidev/checks.yml');
    await enabled();
    await env.user.click(start());
    await waitFor(() => expect(env.calls('session.create')).toHaveLength(1));
  });

  it('không có file `.yml` → không báo', async () => {
    const env = await open({ config: { files: [{ path: '.aidev/guards.yaml', uncommitted: false }] } });
    await waitFor(() => expect(env.calls('project.config')).toHaveLength(1));
    await enabled();
    expect(screen.queryByText(/app chỉ đọc/)).toBeNull();
  });
});

describe('Base trong Xem trước (F02 R6, R7)', () => {
  it('AC-02-12 (UI): mặc định hiện `origin/main @ <sha>` + tuổi lần fetch, không gửi `base`', async () => {
    const env = await open();
    expect(baseBox().getByText('origin/main @ 3f2a1c9')).toBeTruthy();
    expect(baseBox().getByText('(fetch 2 phút trước)')).toBeTruthy();
    expect(screen.queryByText('cấu hình khác bản nhóm')).toBeNull();
    await enabled();
    await env.user.click(start());
    await waitFor(() => expect(env.calls('session.create')).toHaveLength(1));
    expect(env.calls('session.create')[0]).not.toHaveProperty('base');
    expect(env.calls('workflow.preview').every((i) => !('base' in i))).toBe(true);
  });

  it('AC-02-12 (UI): chọn base local → `main @ <sha cũ>` + nhãn "cấu hình khác bản nhóm"; session.create gửi base local', async () => {
    const env = await open();
    await env.user.click(screen.getByRole('radio', { name: 'Branch local' }));
    expect(screen.getByRole('textbox', { name: 'Tên branch local' })).toHaveProperty('value', 'main');
    disabled(); // Xem trước còn của origin/main → chưa cho bắt đầu.
    expect(await baseBox().findByText('main @ b7e4d02')).toBeTruthy();
    expect(baseBox().getByText('cấu hình khác bản nhóm')).toBeTruthy();
    expect(baseBox().queryByText(/fetch/)).toBeNull();
    await enabled();
    await env.user.click(start());
    await waitFor(() => expect(env.calls('session.create')).toHaveLength(1));
    expect(env.calls('session.create')[0]).toMatchObject({ projectId: WEB, base: { kind: 'local', branch: 'main' } });
  });

  it('F02 R7: branch local không có / để trống → lỗi tại ô, khoá Bắt đầu, vẫn sửa được; về mặc định → hết lỗi', async () => {
    const env = await open();
    await env.user.click(screen.getByRole('radio', { name: 'Branch local' }));
    const box = screen.getByRole('textbox', { name: 'Tên branch local' });
    await env.user.type(box, 'x');
    const err = await screen.findByText('Không có branch local mainx.');
    expect(box.getAttribute('aria-describedby')).toBe(err.id);
    disabled();
    expect(screen.getByText('Base chưa hợp lệ (xem mục Base).')).toBeTruthy();
    await env.user.clear(box);
    expect(screen.getByText('Nhập tên branch local.')).toBeTruthy();
    // Dữ liệu còn giữ là của base trước → không hiện budget và các bước như thể của base này.
    expect(screen.queryByRole('group', { name: 'Budget' })).toBeNull();
    expect(screen.queryByText('Các bước')).toBeNull();
    disabled();
    await env.user.click(screen.getByRole('radio', { name: 'Mặc định (origin/main)' }));
    expect(await baseBox().findByText('origin/main @ 3f2a1c9')).toBeTruthy();
    await enabled();
    expect(env.calls('session.create')).toHaveLength(0);
  });

  it('F02 §5 (T-02-15): cột trái là phần nhập, cột phải là base, budget, Xem trước đã mở sẵn; hàng nút ở ngoài vùng cuộn', async () => {
    const env = await open({ workflows: [FAKE_CHAT_WORKFLOW, { ...FAKE_FIX_TICKET_WORKFLOW, workspace: 'worktree' }], workflowId: 'fix-ticket' });
    const [left, right, ...rest] = [...document.querySelectorAll<HTMLElement>('.ns-body > *')];
    expect(rest).toEqual([]);
    const controls = [...(left as HTMLElement).querySelectorAll('select, textarea, legend, input[maxlength="200"]')].map((e) => e.closest('fieldset')?.querySelector('legend')?.textContent ?? document.querySelector(`label[for="${e.id}"]`)?.textContent);
    expect([...new Set(controls)]).toEqual(['Project', expect.stringMatching(/^Yêu cầu/), 'Workflow', 'Tham số', 'Tiêu đề']);
    expect([...(right as HTMLElement).querySelectorAll('legend, h3')].map((e) => e.textContent)).toEqual(['Base', 'Budget', 'Xem trước']);
    expect(within(screen.getByRole('region', { name: 'Xem trước' })).getByText('Các bước')).toBeTruthy();
    expect(document.querySelector('.ns-dialog details')).toBeNull();
    for (const name of ['Huỷ', /Bắt đầu/]) expect(screen.getByRole('button', { name }).closest('.ns-body')).toBeNull();
    expect(env.calls('session.create')).toHaveLength(0);
  });

  it('F02 R7: base cũ và `.aidev/` chưa commit → cảnh báo, vẫn bắt đầu được', async () => {
    await open({ base: (b) => ({ ...fakeBase(b), stale: true, fetchedAt: null }), warnings: ['aidev_uncommitted'] });
    expect(screen.getByText(/^Base có thể cũ/)).toBeTruthy();
    expect(screen.getByText(/^\.aidev\/ có thay đổi chưa commit/)).toBeTruthy();
    expect(baseBox().queryByText(/\(fetch/)).toBeNull();
    await enabled();
  });

  it('T-06-33, AC-06-54: lưu ý kèm chi tiết của engine (max_turns, file bị làm sạch, nhãn decide) hiện từng dòng, vẫn bắt đầu được', async () => {
    const files = Array.from({ length: 20 }, (_, i) => (i === 0 ? '.claude/commands/a\u202e.md' : `.claude/skills/s${i}/SKILL.md`));
    await open({
      warnings: ['aidev_uncommitted'],
      notices: [
        { code: 'max_turns_unsupported', stepId: 'code', provider: 'codex' },
        { code: 'plugin_files_sanitized', files, total: 23 },
        { code: 'unknown_decide_label', stepId: 'go', decideStepId: 'triage', label: 'dosc' },
        { code: 'pr_without_approval', stepId: 'pr' },
        { code: 'changes_not_committed', stepId: 'soat', after: 'code' },
      ],
    });
    const notes = screen.getAllByRole('note').map((n) => n.textContent);
    expect(notes).toEqual([
      expect.stringMatching(/^\.aidev\/ có thay đổi chưa commit/),
      'Bước code: codex không áp được giới hạn số lượt (max_turns). Bước vẫn chạy, nhưng không bị giới hạn số lượt.',
      expect.stringMatching(/^23 file trong \.claude\/ sẽ bị làm sạch hoặc bỏ khi chép cho session:\.claude\/commands\/a⟨U\+202E⟩\.md\.claude\/skills\/s1\/SKILL\.md.*và 3 file khác$/),
      'Bước go: điều kiện when so với nhãn "dosc", nhưng bước decide triage không có nhãn này. Kiểm tra lại tên nhãn.',
      'Bước pr mở PR, nhưng có thể không có bước duyệt (approval) nào chạy trước nó.',
      'Bước soat: changes chỉ gồm phần đã commit, nhưng sau bước code chưa có git.commit nên phần vừa sửa có thể không nằm trong prompt.',
    ]);
    await enabled();
  });

  it('T-06-33: engine cũ không có notices / notices rỗng → không thêm dòng nào', async () => {
    await open({ notices: [] });
    expect(screen.queryAllByRole('note')).toEqual([]);
    expect(screen.queryByText(/cảnh báo/)).toBeNull();
  });

  it('F02 R7: origin/main chưa có ở máy → báo sẽ fetch khi tạo; workflow không worktree → không có phần base', async () => {
    const env = await open({ base: () => null });
    expect(baseBox().getByText('origin/main chưa có ở máy; app sẽ fetch khi tạo session.')).toBeTruthy();
    await enabled();
    await env.user.click(screen.getByRole('radio', { name: /Hỏi đáp về code/ }));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Base' })).toBeNull());
  });

  it('F02 R6: ràng buộc nhóm đang áp hiện từng mục; project không có ràng buộc → "không có"', async () => {
    await open({ teamRestrictions: { decisions: 'deny', providers: ['claude'], minReadScope: 'worktree', allowUnscopedProviders: false, memoryProposals: 'deny' } });
    const dd = screen.getByText('Ràng buộc nhóm').nextElementSibling as HTMLElement;
    expect(within(dd).getAllByRole('listitem').map((l) => l.textContent)).toEqual([
      'Jev bị tắt', 'Chỉ dùng provider: claude', 'Agent chỉ đọc trong worktree', 'Không dùng provider không giới hạn được phạm vi đọc', 'Không tạo đề xuất memory',
    ]);
    cleanup();
    await open();
    expect(screen.getByText('Ràng buộc nhóm').nextElementSibling?.textContent).toBe('không có');
  });
});

describe('Lý do chặn nút Bắt đầu (F02 R5, R7)', () => {
  it('AC-02-05 (UI): workflow worktree không có project → nút vô hiệu, có lý do; chọn project → bắt đầu được', async () => {
    const env = await open({ projectId: null });
    expect(screen.getByText('Workflow này cần một project.')).toBeTruthy();
    disabled();
    await env.user.click(start());
    expect(env.calls('session.create')).toHaveLength(0);
    await env.user.selectOptions(screen.getByRole('combobox', { name: 'Project' }), 'web-shop');
    await enabled();
  });

  it('AC-02-13 (UI): project cần tin cậy lại → nút vô hiệu, link đóng hộp thoại và mở màn tin cậy của project', async () => {
    const env = await open({ project: { trust: { state: 'needs_retrust' }, health: { ...HEALTH, trustRequired: true } } });
    expect(screen.getByText('Project cần tin cậy lại trước khi chạy.')).toBeTruthy();
    disabled();
    await env.user.click(screen.getByRole('button', { name: 'Mở màn tin cậy' }));
    expect(env.onOpenTrust).toHaveBeenCalledWith(WEB);
    expect(env.onOpenChange).toHaveBeenCalledWith(false);
    expect(env.calls('session.create')).toHaveLength(0);
  });

  it('AC-02-13 (UI): trong khung, link mở Projects › Tổng quan của đúng project', async () => {
    const settings = seededSettings({ lastScreen: 'sessions', selectedProjectId: WEB, projects: { projectId: FAKE_PROJECT_IDS.api, tab: 'agent' } });
    const items = defaultFakeProjects().map((p) => (p.id === WEB ? fakeProject({ ...p, trust: { state: 'needs_retrust' }, health: { ...HEALTH, trustRequired: true } }) : p));
    await renderInShell({ ...settings.handlers, ...createFakeProjects(items).handlers, ...createFakeAgents().handlers, ...createFakeNewSession().handlers });
    const user = userEvent.setup();
    await user.keyboard('{Control>}n{/Control}');
    await user.click(await screen.findByRole('button', { name: 'Mở màn tin cậy' }));
    expect(await screen.findByRole('heading', { name: 'web-shop' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Tổng quan', selected: true })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('F02 R7: `requires` không thoả → nút vô hiệu, có lý do, không có link tin cậy', async () => {
    await open({ project: { health: { ...HEALTH, requiresUpdate: true } } });
    expect(screen.getByText('Project cần bản aidev mới hơn. Hãy cập nhật aidev.')).toBeTruthy();
    disabled();
    expect(screen.queryByRole('button', { name: 'Mở màn tin cậy' })).toBeNull();
  });

  it('F02 R7: thiếu danh tính git → chặn workflow có bước ghi file; sửa git config rồi quay lại cửa sổ → hết chặn', async () => {
    const env = await open({ project: { identity: null, health: { ...HEALTH, identityMissing: true } } });
    expect(screen.getByText(/^Thiếu danh tính git/)).toBeTruthy();
    disabled();
    const row = env.items.find((p) => p.id === WEB) as Project;
    row.health = { ...HEALTH };
    act(() => void window.dispatchEvent(new Event('focus')));
    await enabled();
    expect(screen.queryByText(/^Thiếu danh tính git/)).toBeNull();
  });

  it('F02 R7: chat (không ghi file, không check) không bị chặn vì thiếu danh tính hay chưa tin cậy', async () => {
    await open({ workflowId: 'chat', project: { trust: { state: 'untrusted' }, health: { ...HEALTH, identityMissing: true } } });
    await enabled();
  });

  it('AC-12-02 (UI): project chưa tin cậy + workflow có bước check → chặn, có link mở màn tin cậy', async () => {
    await open({ project: { trust: { state: 'untrusted' } } });
    expect(screen.getByText(/^Project chưa được tin cậy/)).toBeTruthy();
    disabled();
    expect(screen.getByRole('button', { name: 'Mở màn tin cậy' })).toBeTruthy();
  });

  it('blockReason: nhiều lý do cùng lúc → theo thứ tự của session.create', () => {
    const all: BlockInput = {
      loading: false, workflow: FAKE_IMPLEMENT_WORKFLOW, project: { health: { ...HEALTH, trustRequired: true, requiresUpdate: true, identityMissing: true }, trust: { state: 'needs_retrust' } },
      projectId: WEB, uses: ['git.commit'], baseOk: false, valid: false, budgetOk: false, attachments: null, previewPending: false, unresolved: [], creating: false,
    };
    const order = [blockReason(all)];
    const p = structuredClone(all.project) as NonNullable<BlockInput['project']>;
    order.push(blockReason({ ...all, baseOk: true }));
    p.health.trustRequired = false;
    p.trust.state = 'trusted';
    order.push(blockReason({ ...all, baseOk: true, project: p }));
    p.health.requiresUpdate = false;
    order.push(blockReason({ ...all, baseOk: true, project: p }));
    order.push(blockReason({ ...all, baseOk: true, project: { ...p, health: HEALTH } }));
    expect(order).toEqual(['base', 'trustRequired', 'requiresUnmet', 'identityMissing', 'invalid']);
  });
});

describe('Lỗi session.create ở cổng tạo session (F02 R7)', () => {
  const trust = { projectId: WEB, trustedHash: null, currentHash: 'c'.repeat(64), added: [], changed: [], removed: [] } as unknown as NonNullable<ApiError['trust']>;

  it.each([
    ['requires_unmet', 'Project cần bản aidev mới hơn. Hãy cập nhật aidev.'],
    ['identity_missing', 'Thiếu danh tính git cho workflow có bước ghi file. Đặt bằng git config user.name / user.email.'],
    ['project_required', 'Workflow này cần một project.'],
    ['base_unavailable', 'Không xác định được commit base. Kiểm tra branch base của project, kết nối tới remote, hoặc chọn branch local.'],
    ['lfs_missing', 'Repo dùng Git LFS nhưng máy chưa cài git lfs.'],
    ['namespace_taken', 'Repo có sẵn branch tên “aidev/mui” nên git không tạo được branch cho session. Đổi tên branch đó rồi thử lại.', { branch: 'aidev/mui', remote: false }],
    ['namespace_taken', 'Remote có sẵn branch tên “aidev/mui” nên không đẩy được branch của session. Nhờ người quản lý repo đổi tên branch đó rồi thử lại.', { branch: 'aidev/mui', remote: true }],
  ])('%s → câu giải thích thay cho mã lỗi, đọc lại sức khoẻ project', async (reason, text, details: Record<string, string | boolean> = {}) => {
    const env = await open({ createError: apiError('validation_failed', 'fake', { reason, details }) });
    await enabled();
    const before = env.calls('projects.health').length;
    await env.user.click(start());
    expect((await screen.findByRole('alert')).textContent).toBe(text);
    await waitFor(() => expect(env.calls('projects.health').length).toBeGreaterThan(before));
  });

  it.each([
    ['cũ → nêu thư mục cần xoá, ký tự ẩn hiện ra', { brokenRecent: false }, 'thư mục “D:/web/.git/worktrees/x⟨U+202E⟩” do một lần tạo worktree bị ngắt để lại'],
    ['vừa ghi → chờ rồi thử lại', { brokenRecent: true }, 'ở thư mục “D:/web/.git/worktrees/x⟨U+202E⟩”. Chờ một phút rồi thử lại.'],
  ])('T-10-49: bản ghi worktree ghi dở, %s', async (_name, more, text) => {
    const env = await open({ createError: apiError('validation_failed', 'fake', { reason: 'base_unavailable', details: { brokenWorktree: 'D:/web/.git/worktrees/x\u202e', ...more } }) });
    await enabled();
    await env.user.click(start());
    expect((await screen.findByRole('alert')).textContent).toContain(text);
  });

  it('AC-02-13 (UI): engine báo trust_required (lệnh đổi ở commit vừa fetch) → câu cần tin cậy lại + link', async () => {
    const env = await open({ createError: { code: 'trust_required', message: 'fake', trust } });
    await enabled();
    await env.user.click(start());
    expect((await screen.findByRole('alert')).textContent).toBe('Project cần tin cậy lại trước khi chạy.');
    await env.user.click(screen.getByRole('button', { name: 'Mở màn tin cậy' }));
    expect(env.onOpenTrust).toHaveBeenCalledWith(WEB);
  });

  it('engine chặn đúng lý do nút Bắt đầu vừa nêu → chỉ nói một lần', async () => {
    const env = await open({ createError: { code: 'trust_required', message: 'fake', trust } });
    await enabled();
    const row = env.items.find((p) => p.id === WEB) as Project;
    row.trust = { state: 'needs_retrust' };
    await env.user.click(start());
    await waitFor(() => expect(screen.getAllByText('Project cần tin cậy lại trước khi chạy.')).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.getAllByRole('button', { name: 'Mở màn tin cậy' })).toHaveLength(1);
  });
});

describe('Số lượt của workflow vượt trần (F02 R6b; Owner chốt 2026-12-21)', () => {
  const max = SESSION_BUDGET_HARD_CAP.turns;
  const withCap = (turns: number): Opts => ({ workflowId: 'chat', projectId: null, budget: { tokens: 1000, turns: max + 1, minutes: null }, budgetCap: { tokens: 2_000_000, turns, minutes: 240 } });

  it('trần lượt đã ở mức tối đa → chỉ bảo giảm số lượt trong workflow, không gợi ý nâng trần', async () => {
    await open(withCap(max));
    expect(screen.getByText(`Vượt trần ${max} lượt, mức tối đa của app. Hạ số lượt trong workflow.`)).toBeTruthy();
    expect(screen.queryByText(/nâng trần/)).toBeNull();
    disabled();
  });

  it('trần lượt đang đặt thấp hơn mức tối đa → vẫn gợi ý nâng trần ở Settings › Giới hạn', async () => {
    await open(withCap(max - 1));
    expect(screen.getByText(`Vượt trần ${max - 1} lượt. Hạ số lượt trong workflow hoặc nâng trần ở Settings › Giới hạn.`)).toBeTruthy();
    disabled();
  });
});
