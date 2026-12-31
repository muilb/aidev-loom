// @vitest-environment jsdom
// T-05-13: màn tin cậy workflow của project (F12 R2d, INV-21, INV-10; F05 AC-05-17, AC-05-20; plan F05 §11.4 S3, §11.9): các bước,
// profile, toàn văn prompt và file lệnh, commit, tác giả, lưu ý `pr_without_approval`; ký tự ẩn / đảo chiều hiện thành `⟨U+XXXX⟩`;
// Tin cậy gửi đúng `configSha` và mã nội dung đang hiện; bản đổi trong lúc xem → phải đọc lại.
import { ApiFailure, apiError, workflowTrustFiles, type WorkflowSummary, type WorkflowTrustInfo } from '@aidev/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { FAKE_CHAT_WORKFLOW } from '../src/dialogs/new-session/fake.ts';
import { EngineProvider } from '../src/engine/EngineProvider.tsx';
import { createQueryClient } from '../src/engine/query-client.ts';
import { createI18n } from '../src/i18n/i18n.ts';
import { HiddenText } from '../src/components/HiddenText.tsx';
import { WorkflowTrustPanel, type WorkflowTrustTarget } from '../src/screens/workflows/trust/WorkflowTrustPanel.tsx';
import { TRUST_SHA, handleWorkflowTrust, ownTrustInfo, trustInfo } from './workflow-trust-fixture.ts';

afterEach(cleanup);

const PROJECT = '01JF0000000000000000000001';
const TARGET: WorkflowTrustTarget = { projectId: PROJECT, id: 'review-x' };

/** Danh mục không kèm project: chỉ built-in; mặc định không bản nào trùng `review-x`. */
type BuiltIns = () => { items: WorkflowSummary[] };
const SAME_ID: BuiltIns = () => ({ items: [FAKE_CHAT_WORKFLOW, { ...FAKE_CHAT_WORKFLOW, id: 'review-x', title: 'Review gốc' }] });

function setup(info: WorkflowTrustInfo = trustInfo(), target: WorkflowTrustTarget = TARGET, lang: 'vi' | 'ja' = 'vi', builtIns: BuiltIns = () => ({ items: [FAKE_CHAT_WORKFLOW] })) {
  const engine = createFakeEngine();
  engine.handle('workflow.list', builtIns);
  const state = { info };
  handleWorkflowTrust(engine, state);
  const onDone = vi.fn();
  const onBack = vi.fn();
  const client = createQueryClient();
  render(
    <EngineProvider transport={engine}>
      <QueryClientProvider client={client}>
        <I18nextProvider i18n={createI18n(lang)}>
          <WorkflowTrustPanel target={target} onDone={onDone} onBack={onBack} />
        </I18nextProvider>
      </QueryClientProvider>
    </EngineProvider>,
  );
  const calls = (name: string) => engine.calls.filter((c) => c.name === name).map((c) => c.input);
  return { user: userEvent.setup(), engine, state, onDone, onBack, calls, client };
}

const trustButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Tin cậy workflow này' });
const readBox = () => screen.getByRole<HTMLInputElement>('checkbox', { name: /Tôi đã đọc hết/ });
const marks = (root: HTMLElement) => [...root.querySelectorAll('.sh-hidden')].map((m) => [m.textContent, m.getAttribute('data-kind')]);

describe('Màn tin cậy workflow hiện đúng thứ sẽ chạy (F12 R2d, plan F05 §11.4 S3)', () => {
  it('AC-05-17, AC-05-20: các bước + profile + prompt viết trong bước, toàn văn prompt_file và file lệnh, commit, tác giả, pr_without_approval', async () => {
    const env = setup();
    await screen.findByText('Review X');
    expect(env.calls('workflow.trustInfo')).toEqual([{ projectId: PROJECT, id: 'review-x' }]);
    expect(screen.getByText(TRUST_SHA.slice(0, 12)).getAttribute('title')).toBe(TRUST_SHA);
    const steps = screen.getByRole('region', { name: 'Các bước' });
    expect(within(steps).getByText('Vai trò planner, profile read-only')).toBeTruthy();
    expect(within(steps).getByText('Vai trò coder, profile workspace-write')).toBeTruthy();
    expect(within(steps).getByText('/lint-all kiểm tra trước')).toBeTruthy();
    expect(within(steps).getByText('params.go')).toBeTruthy();
    expect(within(steps).getByText(/trượt thì quay lại plan/)).toBeTruthy();
    // Cấu hình khác của bước (skills, with của git.pr) cũng hiện, không chỉ prompt.
    expect(steps.textContent).toContain('"skills": "all"');
    expect(steps.textContent).toContain('"draft": true');
    const prompts = screen.getByRole('region', { name: 'File prompt' });
    expect(within(prompts).getByText('.aidev/workflows/prompts/code.md')).toBeTruthy();
    expect(within(prompts).getByText('Khác bản đã tin cậy')).toBeTruthy();
    // Engine không đọc được tác giả → nói rõ, không hiện commit cấu hình như commit đã đổi file.
    expect(within(prompts).getByText(/Không đọc được commit và tác giả/)).toBeTruthy();
    const commands = screen.getByRole('region', { name: 'File lệnh mà prompt gọi' });
    expect(within(commands).getByText('/lint-all')).toBeTruthy();
    expect(within(commands).getByText(/bản đã làm sạch/)).toBeTruthy();
    expect(within(commands).getByText('Trần Lan')).toBeTruthy();
    expect(screen.getByText('Bước pr mở PR, nhưng có thể không có bước duyệt (approval) nào chạy trước nó.')).toBeTruthy();
  });

  it('INV-21 (review #520): `\\r` đơn và U+202E trong thân file lệnh, ký tự không độ rộng / đảo chiều trong prompt hiện thành ⟨U+XXXX⟩ có màu; CRLF và tab giữ nguyên', async () => {
    setup();
    const commands = await screen.findByRole('region', { name: 'File lệnh mà prompt gọi' });
    const body = commands.querySelector('pre') as HTMLElement;
    expect(marks(body)).toEqual([['⟨U+000D⟩', 'cr'], ['⟨U+202E⟩', 'bidi']]);
    expect(body.textContent).not.toMatch(/[\r\u202e]/);
    expect(within(commands).getByText('Có 2 ký tự ẩn hoặc ký tự đảo chiều, hiện thành ⟨U+…⟩ có màu.')).toBeTruthy();
    const prompt = screen.getByRole('region', { name: 'File prompt' }).querySelector('pre') as HTMLElement;
    expect(marks(prompt)).toEqual([['⟨U+200B⟩', 'zeroWidth'], ['⟨U+2066⟩', 'bidi']]);
    expect(prompt.textContent).toContain('plan\r\n\tbước 2');
    expect(screen.getAllByTitle('Ký tự đổi hướng chữ')).toHaveLength(2);
  });

  it('chữ của repo là dữ liệu, không phải markup: thẻ HTML trong prompt hiện nguyên văn', async () => {
    const info = trustInfo({ workflow: { ...trustInfo().workflow, title: '<img src=x onerror=alert(1)>' } });
    setup(info);
    expect(await screen.findByText('<img src=x onerror=alert(1)>')).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
  });

  it('tiếng Nhật: chuỗi của màn có đủ (JA)', async () => {
    setup(trustInfo(), TARGET, 'ja');
    expect(await screen.findByRole('region', { name: 'プロンプトが呼び出すコマンドファイル' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'このワークフローを信頼する' })).toBeTruthy();
  });
});

describe('Workflow của người dùng (F05 R2b, T-05-25)', () => {
  it('không có commit nào để hiện; trùng id với bản có sẵn thì nói rõ bản của bạn sẽ chạy thay', async () => {
    const env = setup(ownTrustInfo(), { source: 'user', id: 'review-x' }, 'vi', SAME_ID);
    expect(await screen.findByText(/Session mới sẽ chạy bản của bạn thay cho bản built-in/)).toBeTruthy();
    expect(screen.queryByText('Commit đã đọc:', { exact: false })).toBeNull();
    expect(screen.queryByText(/Không đọc được commit và tác giả/)).toBeNull();
    expect(env.calls('workflow.list')).toEqual([{ includeShadowed: true }]);
  });

  it('tiếng Nhật: chuỗi của màn có đủ (JA)', async () => {
    setup(ownTrustInfo(), { source: 'user', id: 'review-x' }, 'ja');
    expect(await screen.findByText(/このマイワークフローは/)).toBeTruthy();
  });
});

describe('Trùng id với bản built-in (F05 R1, Owner chốt 2026-12-24)', () => {
  const VI = '⚠ Workflow này trùng id với bản built-in “Review gốc” (review-x). Session mới của project này sẽ chạy bản của project thay cho bản built-in.';

  it('trùng → cảnh báo ngay trước ô "đã đọc" và nút Tin cậy; vẫn tin cậy được', async () => {
    const env = setup(trustInfo(), TARGET, 'vi', SAME_ID);
    const note = await screen.findByText(VI);
    expect(note.getAttribute('role')).toBe('note');
    // Đứng sau nội dung workflow, liền trước ô "đã đọc".
    expect(note.nextElementSibling?.contains(readBox())).toBe(true);
    await env.user.click(readBox());
    await env.user.click(trustButton());
    await waitFor(() => expect(env.onDone).toHaveBeenCalledOnce());
    expect(env.calls('workflow.list')).toEqual([{}]);
  });

  it('không trùng → không cảnh báo; dòng nguồn project cùng id trong danh sách không tính là bản bị thay', async () => {
    const own = (): ReturnType<BuiltIns> => ({ items: [FAKE_CHAT_WORKFLOW, { ...FAKE_CHAT_WORKFLOW, id: 'review-x', source: 'project' }] });
    const env = setup(trustInfo(), TARGET, 'vi', own);
    await screen.findByText('Review X');
    await env.user.click(readBox());
    await waitFor(() => expect(trustButton().disabled).toBe(false));
    expect(screen.queryByText(/trùng id/)).toBeNull();
  });

  it('không đọc được danh mục built-in → nói rõ và chưa cho tin cậy, vì chưa biết có thay bản nào không', async () => {
    const env = setup(trustInfo(), TARGET, 'vi', () => {
      throw new ApiFailure(apiError('internal', 'fake'));
    });
    expect(await screen.findByText('Không đọc được danh sách workflow (internal).')).toBeTruthy();
    await screen.findByText('Review X');
    await env.user.click(readBox());
    expect(trustButton().disabled).toBe(true);
  });

  it('tiếng Nhật', async () => {
    setup(trustInfo(), TARGET, 'ja', SAME_ID);
    expect(await screen.findByText('⚠ このワークフローは組み込み版の「Review gốc」（review-x）と ID が同じです。このプロジェクトの新しいセッションでは、組み込み版の代わりにプロジェクト版が実行されます。')).toBeTruthy();
  });
});

describe('Bấm Tin cậy gửi đúng mã nội dung (F12 R2d, INV-10)', () => {
  it('nút tắt tới khi đánh dấu đã đọc; gửi configSha + đủ file (workflow, prompt, lệnh) + base đang chọn', async () => {
    const base = { kind: 'local' as const, branch: 'feature/x' };
    const env = setup(trustInfo(), { ...TARGET, base });
    await screen.findByText('Review X');
    expect(trustButton().disabled).toBe(true);
    await env.user.click(readBox());
    expect(trustButton().disabled).toBe(false);
    await env.user.click(trustButton());
    await waitFor(() => expect(env.onDone).toHaveBeenCalledOnce());
    expect(env.calls('workflow.trustInfo')[0]).toEqual({ projectId: PROJECT, id: 'review-x', base });
    expect(env.calls('workflow.trust')).toEqual([{ projectId: PROJECT, id: 'review-x', base, configSha: TRUST_SHA, files: workflowTrustFiles(trustInfo()) }]);
    expect((env.calls('workflow.trust')[0] as { files: unknown[] }).files).toEqual([
      { kind: 'workflow', path: '.aidev/workflows/review-x.yaml', sha256: '1'.repeat(64) },
      { kind: 'prompt', path: '.aidev/workflows/prompts/code.md', sha256: '2'.repeat(64) },
      { kind: 'command', path: '.claude/commands/lint-all.md', sha256: '3'.repeat(64) },
    ]);
  });

  it('AC-05-18 (S3): workflow đổi trong lúc xem → engine trả workflow_changed → tải lại, báo, bỏ dấu đã đọc; lần sau gửi mã mới', async () => {
    const env = setup();
    await screen.findByText('Review X');
    await env.user.click(readBox());
    const next = trustInfo({ configSha: 'f'.repeat(40), file: { ...trustInfo().file, sha256: '9'.repeat(64) } });
    env.state.info = next;
    await env.user.click(trustButton());
    expect(await screen.findByText('Workflow vừa đổi, đã tải lại bản mới. Xem lại rồi bấm Tin cậy.')).toBeTruthy();
    await waitFor(() => expect(readBox().checked).toBe(false));
    expect(trustButton().disabled).toBe(true);
    expect(env.onDone).not.toHaveBeenCalled();
    await env.user.click(readBox());
    await env.user.click(trustButton());
    await waitFor(() => expect(env.onDone).toHaveBeenCalledOnce());
    expect(env.calls('workflow.trust').at(-1)).toMatchObject({ configSha: 'f'.repeat(40), files: workflowTrustFiles(next) });
  });

  it('bản đọc lại (không qua lỗi) khác bản đang hiện → báo, bỏ dấu đã đọc, chưa gửi gì', async () => {
    const env = setup();
    await screen.findByText('Review X');
    await env.user.click(readBox());
    env.state.info = trustInfo({ prompts: [{ ...trustInfo().prompts[0], text: 'khac', bytes: 4, sha256: '8'.repeat(64) } as WorkflowTrustInfo['prompts'][number]] });
    await env.client.invalidateQueries({ queryKey: ['workflow.trustInfo'] });
    expect(await screen.findByText('Workflow vừa đổi, đã tải lại bản mới. Xem lại rồi bấm Tin cậy.')).toBeTruthy();
    expect(readBox().checked).toBe(false);
    expect(trustButton().disabled).toBe(true);
    expect(env.calls('workflow.trust')).toEqual([]);
  });

  it('F12 R2d: prompt quá lớn hoặc file lệnh không đọc được → nêu lý do, không có ô đã đọc, nút Tin cậy tắt', async () => {
    const info = trustInfo({
      prompts: [{ promptFile: 'prompts/code.md', status: 'truncated', text: 'phần đầu', bytes: 70_000 }],
      commands: [{ command: 'lint-all', status: 'unreadable', problem: 'ambiguous' }],
    });
    setup(info);
    expect(await screen.findByText(/File quá lớn nên chỉ hiện phần đầu/)).toBeTruthy();
    expect(screen.getByText('Tên lệnh ra nhiều file, hoặc trùng tên một skill.')).toBeTruthy();
    expect(screen.getByText('Có prompt, file lệnh hoặc file hướng dẫn không hiện đủ nên chưa tin cậy được workflow này.')).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(trustButton().disabled).toBe(true);
  });

  it('workflow đã tin cậy đúng nội dung → nói rõ, không cần bấm lại; Quay lại gọi onBack', async () => {
    const env = setup(trustInfo({ state: 'trusted', file: { ...trustInfo().file, trust: 'trusted' }, prompts: trustInfo().prompts.map((p) => ({ ...p, trust: 'trusted' as const })), commands: trustInfo().commands?.map((c) => ({ ...c, trust: 'trusted' as const })) }));
    expect(await screen.findByText('Workflow này đã được tin cậy đúng nội dung đang hiện.')).toBeTruthy();
    expect(trustButton().disabled).toBe(true);
    await env.user.click(screen.getByRole('button', { name: 'Quay lại' }));
    expect(env.onBack).toHaveBeenCalledOnce();
    expect(env.calls('workflow.trust')).toEqual([]);
  });
});

describe('HiddenText (INV-21): từng nhóm ký tự hiện thành dạng thấy được', () => {
  it.each([
    ['đổi hướng U+202A–U+202E', '\u202a\u202b\u202c\u202d\u202e', 'bidi'],
    ['isolate U+2066–U+2069', '\u2066\u2067\u2068\u2069', 'bidi'],
    ['dấu LRM / RLM U+200E, U+200F', '\u200e\u200f', 'bidi'],
    ['không độ rộng U+200B–U+200D, U+FEFF', '\u200b\u200c\u200d\ufeff', 'zeroWidth'],
    ['CR đơn', 'a\rb', 'cr'],
    ['C0 (NUL, ESC, DEL)', '\u0000\u001b\u007f', 'control'],
    ['C1 (NEL, CSI)', '\u0085\u009b', 'control'],
    ['ngắt dòng / đoạn U+2028, U+2029', '\u2028\u2029', 'other'],
    ['ký tự tag, variation selector', '\u{e0041}\u{e0100}', 'other'],
  ])('%s', (_name, text, kind) => {
    const { container } = render(
      <I18nextProvider i18n={createI18n('vi')}>
        <HiddenText text={text} block />
      </I18nextProvider>,
    );
    const found = [...container.querySelectorAll('.sh-hidden')];
    expect(found.length).toBe([...text.replace(/[ab]/g, '')].length);
    expect(found.every((m) => m.getAttribute('data-kind') === kind && /^⟨U\+[0-9A-F]{4,5}⟩$/.test(m.textContent ?? ''))).toBe(true);
    expect(container.textContent).not.toMatch(/[\p{Cc}\p{Cf}\u{e0100}]/u);
  });

  it('giữ tab, xuống dòng, CRLF; chữ thường không bị đổi', () => {
    const { container } = render(
      <I18nextProvider i18n={createI18n('vi')}>
        <HiddenText text={'a\tb\nc\r\nđ 日本'} block />
      </I18nextProvider>,
    );
    expect(container.querySelectorAll('.sh-hidden')).toHaveLength(0);
    expect(container.textContent).toBe('a\tb\nc\r\nđ 日本');
  });
});
