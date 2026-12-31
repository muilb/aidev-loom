// @vitest-environment jsdom
// T-10-59: "Bắt đầu từ" một PR đang mở ở hộp Session mới (F02 R7b, F10 R17–R20) trên engine giả.
import { ApiFailure, apiError, prSourceText, type ApiError, type PrSource, type WorkflowSummary } from '@aidev/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeEngine, type FakeHandlers } from '../src/dev/fake-engine.ts';
import { FAKE_CHAT_WORKFLOW, FAKE_IMPLEMENT_WORKFLOW, createFakeNewSession, type FakeNewSessionOptions } from '../src/dialogs/new-session/fake.ts';
import { prCreateError } from '../src/dialogs/new-session/from-pr/error.ts';
import { FAKE_PR_REPO, FAKE_REVIEW_PR_WORKFLOW, fakeOpenPr, fakePrSource, type FakePrs } from '../src/dialogs/new-session/from-pr/fake.ts';
import { chooseGroup, isChosen, pickPrWorkflow, prGroups, prUrlOf } from '../src/dialogs/new-session/from-pr/model.ts';
import { usePreview } from '../src/dialogs/new-session/hooks.ts';
import { NewSessionDialog, rerunOptions, type NewSessionDialogProps } from '../src/dialogs/new-session/index.ts';
import { EngineProvider } from '../src/engine/EngineProvider.tsx';
import { createQueryClient } from '../src/engine/query-client.ts';
import { createI18n } from '../src/i18n/i18n.ts';
import { FAKE_PROJECT_IDS, createFakeProjects, defaultFakeProjects } from '../src/screens/projects/fake.ts';
import { createFakeAgents } from '../src/screens/settings/fake-agents.ts';
import { createFakeSettings } from '../src/screens/settings/fake.ts';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

const LINT: WorkflowSummary = { ...FAKE_REVIEW_PR_WORKFLOW, id: 'xem-va-lint', title: 'Xem và lint', source: 'project', fromPr: { block: null, checks: true } };

async function open({ createError, dialog, holdPr, ...opts }: FakeNewSessionOptions & { createError?: ApiError; dialog?: Partial<NewSessionDialogProps>; holdPr?: Promise<void> } = {}) {
  const ns = createFakeNewSession({ workflows: [FAKE_CHAT_WORKFLOW, FAKE_IMPLEMENT_WORKFLOW, FAKE_REVIEW_PR_WORKFLOW, LINT], ...opts });
  const handlers = { ...createFakeSettings().handlers, ...createFakeAgents().handlers, ...createFakeProjects(defaultFakeProjects()).handlers, ...ns.handlers };
  let fail = createError;
  const create = handlers['session.create'];
  handlers['session.create'] = (input) => {
    const err = fail;
    fail = undefined;
    if (err) throw new ApiFailure(err);
    return create(input);
  };
  const readPr = handlers['pr.source'];
  // `holdPr`: PR #11 về muộn.
  const late: FakeHandlers = holdPr ? { 'pr.source': async (input) => (input.prUrl.endsWith('/11') && (await holdPr), readPr(input)) } : {};
  const engine = createFakeEngine({ handlers: { ...handlers, ...late } });
  render(
    <EngineProvider transport={engine}>
      <QueryClientProvider client={createQueryClient()}>
        <I18nextProvider i18n={createI18n('vi')}>
          <NewSessionDialog open onOpenChange={() => undefined} projectId={FAKE_PROJECT_IDS.webShop} workflowId="implement" {...dialog} />
        </I18nextProvider>
      </QueryClientProvider>
    </EngineProvider>,
  );
  await screen.findByRole('textbox', { name: 'Token' });
  const calls = (name: string) => engine.calls.filter((c) => c.name === name).map((c) => c.input as Record<string, unknown>);
  return { user: userEvent.setup(), calls };
}

const radio = (name: RegExp | string) => screen.getByRole<HTMLInputElement>('radio', { name });
const box = (name: RegExp | string) => screen.getByRole<HTMLInputElement>('checkbox', { name });
const request = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: /^Yêu cầu/ });
const start = () => screen.getByRole('button', { name: /Bắt đầu/ });
const enabled = () => waitFor(() => expect(start().getAttribute('aria-disabled')).toBe('false'));
const blockedBy = (text: string | RegExp) => waitFor(() => (expect(start().getAttribute('aria-disabled')).toBe('true'), expect(document.getElementById(start().getAttribute('aria-describedby') ?? '')?.textContent).toMatch(text)));
const sent = () => within(screen.getByRole('region', { name: 'Nội dung từ PR' })).getByRole('group', { name: 'Agent sẽ nhận' }).textContent ?? '';

async function choose(opts: Parameters<typeof open>[0] = {}, name = /#12/) {
  const env = await open(opts);
  await env.user.click(radio('Một PR đang mở'));
  await env.user.click(await screen.findByRole('button', { name }));
  await screen.findByRole('region', { name: 'Nội dung từ PR' });
  return env;
}
const only = (patch: Partial<PrSource>): FakePrs => ({ source: (i) => fakePrSource(i, patch) });

describe('Bắt đầu từ một PR (T-10-59)', () => {
  it('AC-02-15, AC-10-49 (UI): chỉ bằng bàn phím: chọn PR, xem đúng chữ sẽ gửi, bắt đầu; lệnh không mang chữ nào của PR', async () => {
    const { user, calls } = await open();
    expect(calls('pr.open')).toHaveLength(0);
    radio('Branch base').focus();
    await user.keyboard('{ArrowDown}');
    await screen.findByRole('list', { name: 'Các PR đang mở' });
    await blockedBy('Chưa chọn PR.');
    expect(screen.queryByRole('group', { name: 'Base' })).toBeNull();
    expect(screen.getByText(/hiện chỉ dùng Claude\. Codex tạm chưa dùng được/)).toBeTruthy();
    await user.tab();
    await user.keyboard('email{Enter}');
    await screen.findByRole('region', { name: 'Nội dung từ PR' });
    expect(request().value).toBe('Review PR #12');
    expect(radio(/Review PR/).checked).toBe(true);
    expect(screen.getByText('ccccccc')).toBeTruthy();
    expect(screen.getByText(/2 commit · 3 file/)).toBeTruthy();
    expect(sent()).toBe(prSourceText(fakePrSource(fakeOpenPr(12, { title: 'Kiểm email trước khi gửi' }))).text);
    await enabled();
    await user.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() => expect(calls('session.create')).toHaveLength(1));
    const [input] = calls('session.create');
    expect(input).toMatchObject({ workflowId: 'review-pr', request: 'Review PR #12', fromPr: { prUrl: `${FAKE_PR_REPO}/12`, headSha: 'c'.repeat(40), excluded: [] } });
    expect(input).not.toHaveProperty('base');
    expect(JSON.stringify(input)).not.toContain('Nhớ thêm test');
    expect(calls('workflow.preview').at(-1)).toMatchObject({ id: 'review-pr', fromPr: true });
  });

  it('AC-02-15: đổi về branch base → yêu cầu đã gõ và workflow cũ còn nguyên, không còn chữ nào của PR; chữ app điền sẵn thì bỏ', async () => {
    const { user, calls } = await choose();
    await user.click(radio('Branch base'));
    expect(request().value).toBe('');
    await user.type(request(), 'Thêm validate email');
    await user.click(radio('Một PR đang mở'));
    await screen.findByRole('region', { name: 'Nội dung từ PR' });
    expect(request().value).toBe('Thêm validate email');
    await user.click(radio('Branch base'));
    expect(request().value).toBe('Thêm validate email');
    expect(radio(/Thực hiện một thay đổi/).checked).toBe(true);
    expect(screen.queryByText(/Nhớ thêm test|Kiểm email trước khi gửi/)).toBeNull();
    expect(screen.getByRole('group', { name: 'Base' })).toBeTruthy();
    await enabled();
    await user.click(start());
    await waitFor(() => expect(calls('session.create')).toHaveLength(1));
    expect(calls('session.create')[0]).not.toHaveProperty('fromPr');
  });

  it('đổi sang PR khác: trong lúc đọc không còn chữ nào của PR trước và chưa bắt đầu được', async () => {
    let arrive = (): void => {};
    const { user, calls } = await choose({ holdPr: new Promise((ok) => (arrive = ok)) });
    await enabled();
    await user.click(screen.getByRole('button', { name: 'Chọn PR khác' }));
    await user.click(await screen.findByRole('button', { name: /#11/ }));
    await waitFor(() => expect(calls('pr.source')).toHaveLength(2));
    await waitFor(() => expect(start().getAttribute('aria-disabled')).toBe('true'));
    expect(screen.queryByText(/Nhớ thêm test|Kiểm email trước khi gửi|ccccccc/)).toBeNull();
    expect(request().value).toBe('Review PR #11');
    arrive();
    await screen.findByRole('region', { name: 'Nội dung từ PR' });
    await enabled();
  });

  it('cùng workflow, đổi giữa branch base và PR → không giữ Xem trước của lựa chọn kia trong lúc đọc; đổi tham số thì vẫn giữ', async () => {
    const ns = createFakeNewSession({ workflows: [LINT] });
    const wait = new Promise<never>(() => {});
    const engine = createFakeEngine({ handlers: { ...ns.handlers, 'workflow.preview': (input) => (input.fromPr || input.params?.['x'] ? wait : ns.handlers['workflow.preview'](input)) } });
    const client = createQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => <EngineProvider transport={engine}><QueryClientProvider client={client}>{children}</QueryClientProvider></EngineProvider>;
    const { result, rerender } = renderHook(({ x, pr }: { x?: string; pr: boolean }) => usePreview(LINT, null, x === undefined ? {} : { x }, undefined, pr), { wrapper, initialProps: { pr: false } as { x?: string; pr: boolean } });
    await waitFor(() => expect(result.current.data).toBeDefined());
    rerender({ x: '1', pr: false });
    expect(result.current).toMatchObject({ isPlaceholderData: true, data: { agents: expect.anything() } });
    rerender({ pr: true });
    expect(result.current.data).toBeUndefined();
    const asked = engine.calls.filter((c) => c.name === 'workflow.preview').at(-1)?.input;
    expect(asked).toMatchObject({ fromPr: true });
  });

  it('đổi project → về branch base, bỏ yêu cầu app đã điền; yêu cầu người dùng gõ thì giữ', async () => {
    const { user } = await choose();
    const project = screen.getByRole('combobox', { name: 'Project' });
    await user.selectOptions(project, 'api');
    await waitFor(() => expect(request().value).toBe(''));
    expect(radio('Branch base').checked).toBe(true);
    await user.click(radio('Một PR đang mở'));
    await user.click(await screen.findByRole('button', { name: /#12/ }));
    await user.type(request(), ' phần email');
    await user.selectOptions(project, 'web-shop');
    await waitFor(() => expect(radio('Branch base').checked).toBe(true));
    expect(request().value).toBe('Review PR #12 phần email');
  });

  it('đổi project khi yêu cầu do người dùng tự gõ trước lúc chọn PR → về branch base, giữ nguyên chữ', async () => {
    const { user } = await open();
    await user.type(request(), 'Xem kỹ phần email');
    await user.click(radio('Một PR đang mở'));
    await user.click(await screen.findByRole('button', { name: /#12/ }));
    await screen.findByRole('region', { name: 'Nội dung từ PR' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Project' }), 'api');
    await waitFor(() => expect(radio('Branch base').checked).toBe(true));
    expect(request().value).toBe('Xem kỹ phần email');
    expect(screen.queryByRole('region', { name: 'Nội dung từ PR' })).toBeNull();
  });

  it('AC-10-52 (UI): đã đồng ý cho một workflow có check, đổi sang workflow có check khác → phải đồng ý lại', async () => {
    const other: WorkflowSummary = { ...LINT, id: 'xem-va-test', title: 'Xem và test' };
    const { user } = await choose({ workflows: [FAKE_IMPLEMENT_WORKFLOW, FAKE_REVIEW_PR_WORKFLOW, LINT, other] });
    await user.click(radio(/Xem và lint/));
    await user.click(box(/Tôi đồng ý/));
    await enabled();
    await user.click(radio(/Xem và test/));
    await blockedBy(/Cần đồng ý/);
    expect(box(/Tôi đồng ý/).checked).toBe(false);
  });

  it('AC-10-49 (UI): bỏ chọn một mục, một nhóm → không còn trong chữ sẽ gửi, mã mục đi theo lệnh', async () => {
    const { user, calls } = await choose();
    await user.click(box(/Nhớ thêm test/));
    expect(sent()).not.toContain('Nhớ thêm test');
    expect(sent()).toContain('Tên hàm chưa rõ.');
    await user.click(box(/^Mô tả PR/));
    expect(sent()).not.toContain('Báo lỗi ngay');
    await enabled();
    await user.click(start());
    await waitFor(() => expect(calls('session.create')[0]?.['fromPr']).toMatchObject({ excluded: ['description', 'pr:C_1'] }));
  });

  it('R19: mục có ký tự ẩn hiện thành dấu có mã, mặc định không chọn, bật cả nhóm cũng không kéo theo', async () => {
    const source = fakePrSource(fakeOpenPr(12));
    const [first, second] = source.feedback as [PrSource['feedback'][number], PrSource['feedback'][number]];
    const hidden = { ...first, body: 'Đọc\u202Ekỹ' };
    const { user } = await choose({ prs: only({ feedback: [hidden, second] }) });
    expect(box(/Đọc⟨U\+202E⟩kỹ/).checked).toBe(false);
    expect(sent()).not.toContain('kỹ');
    const group = box(/^Góp ý trên PR/);
    await user.click(group);
    await user.click(group);
    expect([box(/Đọc⟨U\+202E⟩kỹ/).checked, box(/Tên hàm chưa rõ/).checked]).toEqual([false, true]);
    await user.click(box(/Đọc⟨U\+202E⟩kỹ/));
    expect(sent()).toContain('Đọc⟨U+202E⟩kỹ');
  });

  it('AC-10-52 (UI): workflow không hợp khoá kèm lý do; workflow có check phải đồng ý, đọc lại ra bản khác thì đồng ý lại; PR từ fork thì khoá', async () => {
    let description = 'Bản một';
    const { user, calls } = await choose({ prs: { source: (i) => fakePrSource(i, { description }) } });
    expect(radio(/Thực hiện một thay đổi.*có bước sửa file/).disabled).toBe(true);
    expect(radio(/Chat.*không chạy trong thư mục riêng/).disabled).toBe(true);
    await user.click(radio(/Xem và lint/));
    await blockedBy(/Cần đồng ý cho chạy code của PR/);
    const consent = within(screen.getByRole('region', { name: /sẽ chạy code của PR này trên máy này/ }));
    expect(consent.getByText('src/form.ts')).toBeTruthy();
    await user.click(box(/Tôi đồng ý/));
    await enabled();
    description = 'Bản hai';
    await user.click(screen.getByRole('button', { name: 'Đọc lại' }));
    await waitFor(() => expect(sent()).toContain('Bản hai'));
    await blockedBy(/Cần đồng ý/);
    await user.click(box(/Tôi đồng ý/));
    await enabled();
    await user.click(start());
    await waitFor(() => expect(calls('session.create')[0]?.['fromPr']).toMatchObject({ allowChecks: true }));
  });

  it('R20 (T-10-69, T-10-70): đánh dấu file cần xem kỹ, xếp trước; danh sách chưa đủ thì khoá ô đồng ý, workflow không chạy code vẫn dùng được', async () => {
    const { user } = await choose({ prs: only({ files: [{ path: 'src/a.ts', flagged: false }, { path: 'package.json', flagged: true }, { path: 'tools/chay.sh', flagged: true }], changedFiles: 1200 }) });
    await user.click(radio(/Xem và lint/));
    const consent = within(screen.getByRole('region', { name: /sẽ chạy code của PR này trên máy này/ }));
    expect(consent.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['package.json Cần xem kỹ', 'tools/chay.sh Cần xem kỹ', 'src/a.ts']);
    expect(consent.getByText(/App chỉ đọc được 3 trên 1200 file PR đổi/)).toBeTruthy();
    expect(consent.getByRole<HTMLInputElement>('checkbox').disabled).toBe(true);
    await blockedBy(/PR đổi quá nhiều file/);
    await user.click(radio(/Review PR/));
    await enabled();
  });

  it('AC-10-52 (UI, T-10-72): workflow có loại bước chưa hỗ trợ PR bị khoá, nêu tên và loại của bước đó', async () => {
    const workflow: WorkflowSummary = { ...LINT, id: 'phat-hanh', title: 'Phát hành', fromPr: { block: 'step_type', step: { id: 'len-ban', uses: 'cua.toi' }, checks: false } };
    await choose({ workflows: [FAKE_IMPLEMENT_WORKFLOW, FAKE_REVIEW_PR_WORKFLOW, workflow] });
    expect(radio(/Phát hành.*có loại bước chưa hỗ trợ PR\. Bước: len-ban \(cua\.toi\)\./).disabled).toBe(true);
  });

  it('AC-10-52 (UI): PR từ bản fork → workflow có check bị khoá', async () => {
    await choose({}, /#7/);
    expect(radio(/Xem và lint.*bản fork/).disabled).toBe(true);
  });

  it('AC-10-52 (UI): PR nhắm vào branch khác branch base của project → workflow có check bị khoá, nói rõ cách khác; workflow chỉ đọc dùng được', async () => {
    await choose({ prs: only({ targetBranch: 'release/1' }) });
    expect(radio(/Xem và lint.*branch khác branch base của project.*Hãy chọn workflow chỉ đọc/).disabled).toBe(true);
    expect(radio(/Review PR/).checked).toBe(true);
    await enabled();
  });

  it('AC-10-48 (UI): PR có commit mới giữa lúc xem và lúc bấm → báo, hiện bản mới; bắt đầu lại được', async () => {
    let headSha = 'c'.repeat(40);
    const { user, calls } = await choose({ prs: { source: (i) => fakePrSource(i, { headSha }) }, createError: apiError('conflict', 'x', { reason: 'pr_head_moved' }) });
    await enabled();
    headSha = 'd'.repeat(40);
    await user.click(start());
    expect(await screen.findByText(/PR vừa có commit mới nên chưa tạo session/)).toBeTruthy();
    await screen.findByText('ddddddd');
    await enabled();
    await user.click(start());
    await waitFor(() => expect(calls('session.create')[1]?.['fromPr']).toMatchObject({ headSha }));
  });

  it('không đọc được danh sách → vẫn dán link được; PR đọc lỗi → nêu lý do, chưa bắt đầu được', async () => {
    const { user } = await open({ prs: { openError: 'not_logged_in', source: () => 'pr_not_open' } });
    await user.click(radio('Một PR đang mở'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/gh chưa đăng nhập.*dán link PR/);
    await user.type(screen.getByRole('searchbox', { name: /dán link PR/ }), `${FAKE_PR_REPO}/12{Enter}`);
    expect(await screen.findByText('PR không còn mở.')).toBeTruthy();
    await blockedBy(/Chưa đọc được PR/);
    await user.click(screen.getByRole('button', { name: 'Chọn PR khác' }));
    expect(await screen.findByRole('searchbox', { name: /dán link PR/ })).toBeTruthy();
  });

  it('R18: PR có submodule, file LFS → báo ở phần PR', async () => {
    await choose({ prs: only({ submodules: true, lfs: true }) });
    expect(screen.getByText(/PR này có submodule/)).toBeTruthy();
    expect(screen.getByText(/PR này có file Git LFS/)).toBeTruthy();
  });

  it('R20: "Chạy lại" mở lại màn chọn với PR đó và đọc lại; giữ yêu cầu, workflow, file của người dùng; không chép file chữ cũ của PR', async () => {
    const file = (n: number, name: string) => ({ id: `01JS000000000000000000000${n}`, kind: 'text' as const, name, bytes: 9, state: 'cleaned' as const });
    const options = rerunOptions({
      projectId: FAKE_PROJECT_IDS.webShop, workflow: { id: LINT.id, title: LINT.title, source: 'project', hash: 'a'.repeat(64) }, request: 'Xem kỹ phần email', params: {},
      attachments: [file(1, 'ghi-chu.txt'), file(2, 'pull-request-12.txt')], fromPr: { prUrl: `${FAKE_PR_REPO}/12`, number: 12, headSha: 'c'.repeat(40) },
    });
    expect(options.attachments?.map((a) => a.name)).toEqual(['ghi-chu.txt']);
    const { calls } = await open({ dialog: { ...options, attachments: [] } });
    await screen.findByRole('region', { name: 'Nội dung từ PR' });
    expect(calls('pr.source')).toHaveLength(1);
    expect(request().value).toBe('Xem kỹ phần email');
    expect(radio(/Xem và lint/).checked).toBe(true);
    await blockedBy(/Cần đồng ý/);
  });

  it('AC-17-62: "Chạy lại" session mở từ thẻ → đọc lại PR kèm thẻ; thẻ không còn "Chờ review" với PR này thì báo về thẻ, không bắt đầu được', async () => {
    const cardId = '01J0000000000000000000000C';
    const options = rerunOptions({
      projectId: FAKE_PROJECT_IDS.webShop, workflow: { id: 'review-pr', title: 'Review PR', source: 'built-in', hash: 'a'.repeat(64) }, request: 'Review PR #12', params: {},
      fromPr: { prUrl: `${FAKE_PR_REPO}/12`, number: 12, headSha: 'c'.repeat(40), cardId },
    });
    const { calls } = await open({ dialog: options });
    expect((await screen.findByRole('alert')).textContent).toContain('Thẻ không còn "Chờ review"');
    expect(calls('pr.source')).toEqual([{ projectId: FAKE_PROJECT_IDS.webShop, prUrl: `${FAKE_PR_REPO}/12`, cardId }]);
    expect(start().getAttribute('aria-disabled')).toBe('true');
  });

  it.each([
    ['chọn PR khác', async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(screen.getByRole('button', { name: 'Chọn PR khác' }));
      await user.click(await screen.findByRole('button', { name: /#11/ }));
    }, 'Review PR #11'],
    ['về branch base', (user: ReturnType<typeof userEvent.setup>) => user.click(radio('Branch base')), ''],
    ['đổi project', (user: ReturnType<typeof userEvent.setup>) => user.selectOptions(screen.getByRole('combobox', { name: 'Project' }), 'api'), ''],
  ])('"Chạy lại" với câu app tự điền, rồi %s → yêu cầu không còn ghi PR cũ', async (_, change, left) => {
    const { user } = await open({ dialog: { prUrl: `${FAKE_PR_REPO}/12`, workflowId: 'review-pr', request: 'Review PR #12' } });
    await screen.findByRole('region', { name: 'Nội dung từ PR' });
    await change(user);
    await waitFor(() => expect(request().value).toBe(left));
  });

  it('"Chạy lại" session tạo lúc app tiếng Nhật, app đang tiếng Việt, rồi chọn PR khác → yêu cầu theo PR mới', async () => {
    const ja = createI18n('ja').t('f10:start.request', { number: 12 });
    const { user } = await open({ dialog: { prUrl: `${FAKE_PR_REPO}/12`, workflowId: 'review-pr', request: ja } });
    await screen.findByRole('region', { name: 'Nội dung từ PR' });
    await user.click(screen.getByRole('button', { name: 'Chọn PR khác' }));
    await user.click(await screen.findByRole('button', { name: /#11/ }));
    await waitFor(() => expect(request().value).toBe('Review PR #11'));
  });

  it('câu yêu cầu của ngôn ngữ kia trùng với chính ngôn ngữ đó', () => {
    const [vi, ja] = [createI18n('vi'), createI18n('ja')];
    expect([vi.t('f10:start.requestOther', { number: 1 }), ja.t('f10:start.requestOther', { number: 1 })]).toEqual([ja.t('f10:start.request', { number: 1 }), vi.t('f10:start.request', { number: 1 })]);
  });

  it('"Chạy lại" với chữ người dùng đã sửa, rồi chọn PR khác → giữ chữ đó', async () => {
    const { user } = await open({ dialog: { prUrl: `${FAKE_PR_REPO}/12`, workflowId: 'review-pr', request: 'Review PR #12, xem kỹ phần email' } });
    await screen.findByRole('region', { name: 'Nội dung từ PR' });
    await user.click(screen.getByRole('button', { name: 'Chọn PR khác' }));
    await user.click(await screen.findByRole('button', { name: /#11/ }));
    await screen.findByRole('region', { name: 'Nội dung từ PR' });
    expect(request().value).toBe('Review PR #12, xem kỹ phần email');
  });

  it('workflow dùng cho PR được nhớ riêng, không đổi workflow mặc định của session thường', async () => {
    const { user, calls } = await choose();
    await enabled();
    await user.click(start());
    await waitFor(() => expect(localStorage.getItem('aidev.newSession.prWorkflow')).toBe('review-pr'));
    expect(calls('settings.update')).toHaveLength(0);
  });
});

describe('from-pr/model', () => {
  it('ô tìm nhận link, số, `#số`; chữ khác thì không', () => {
    const items = [fakeOpenPr(12)];
    expect(['34', ' #34 ', `${FAKE_PR_REPO}/34`, 'email', 'http://github.com/a/b/pull/1', ''].map((q) => prUrlOf(q, items))).toEqual([...Array(3).fill(`${FAKE_PR_REPO}/34`), undefined, undefined, undefined]);
    expect(prUrlOf('34', [])).toBeUndefined();
  });

  it('chọn sẵn: người dùng → lần gần nhất → review-pr → workflow đầu tiên dùng được', () => {
    const all = [FAKE_IMPLEMENT_WORKFLOW, LINT, FAKE_REVIEW_PR_WORKFLOW];
    const pick = (list: WorkflowSummary[], wanted: (string | undefined)[], checks: 'fork_checks' | null = null) => pickPrWorkflow(list, wanted, checks)?.id;
    expect([pick(all, []), pick(all, [undefined, LINT.id]), pick(all, ['implement', LINT.id]), pick(all, [LINT.id], 'fork_checks'), pick([LINT], []), pick([LINT], [], 'fork_checks')]).toEqual(['review-pr', LINT.id, LINT.id, 'review-pr', LINT.id, undefined]);
  });

  it('nhóm có thẻ đứng đầu, nhóm trống thì bỏ; tắt cả nhóm gồm cả mục đã chọn riêng', () => {
    const id = '01JS0000000000000000000001';
    const card = { title: 'Thẻ', request: 'Yêu cầu', criteria: [], rework: [], comments: [{ id, author: 'an', at: 1, text: 'ẩn\u200B' }] };
    const groups = prGroups(fakePrSource(fakeOpenPr(1), { card, description: ' ', feedback: [] }));
    expect(groups.map((g) => [g.id, g.items.map((i) => i.id)])).toEqual([['card', ['card']], ['cardComments', [`card:${id}`]]]);
    const [, comments] = groups as [unknown, (typeof groups)[number]];
    expect([chooseGroup(comments, true), chooseGroup(comments, false)]).toEqual([{}, { [`card:${id}`]: false }]);
    expect(isChosen({ id: 'x', hidden: true }, { x: true })).toBe(true);
  });

  it('mọi lý do từ chối vì PR đều có câu ở cả hai ngôn ngữ', () => {
    const reasons = ['pr_head_moved', 'pr_content_changed', 'pr_fork_checks', 'pr_other_base_checks', 'pr_checks_not_allowed', 'pr_files_incomplete', 'pr_source_too_long', 'pr_source_not_stable', 'pr_pr_not_open', 'pr_other_repo', 'pr_offline', 'pr_workflow_writes_files', 'pr_workflow_no_worktree'];
    for (const lang of ['vi', 'ja'] as const) {
      const i18n = createI18n(lang);
      expect(reasons.filter((r) => !i18n.exists(prCreateError(r) ?? ''))).toEqual([]);
    }
    expect(prCreateError('base_unavailable')).toBeUndefined();
  });
});
