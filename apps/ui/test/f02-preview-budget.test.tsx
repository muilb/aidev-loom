// @vitest-environment jsdom
// T-02-10 (phần 2): ô budget trong Xem trước của hộp thoại Session mới (F02 R6b): token, phút, mặc định theo workflow,
// lỗi tại trường khi vượt trần + nút Bắt đầu vô hiệu, gửi `budget` trong `session.create`.
import type { ApiError, SessionDetail, WorkflowPreview } from '@aidev/contracts';
import { APP_BUDGET_CAP, DEFAULT_CHAT_BUDGET } from '@aidev/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { checkBudget } from '../src/dialogs/new-session/budget.ts';
import { FAKE_CHAT_WORKFLOW, FAKE_FIX_TICKET_WORKFLOW, createFakeNewSession, type FakeNewSessionOptions } from '../src/dialogs/new-session/fake.ts';
import { NewSessionDialog } from '../src/dialogs/new-session/index.ts';
import { EngineProvider } from '../src/engine/EngineProvider.tsx';
import { createQueryClient } from '../src/engine/query-client.ts';
import { createI18n } from '../src/i18n/i18n.ts';
import { createFakeProjects } from '../src/screens/projects/fake.ts';
import { createFakeSettings } from '../src/screens/settings/fake.ts';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

async function open(workflowId: string, opts: FakeNewSessionOptions = {}, lng: 'vi' | 'ja' = 'vi', openPreview = true) {
  const settings = createFakeSettings();
  const ns = createFakeNewSession({ workflows: [FAKE_CHAT_WORKFLOW, FAKE_FIX_TICKET_WORKFLOW], ...opts });
  const engine = createFakeEngine({ handlers: { ...settings.handlers, ...createFakeProjects().handlers, ...ns.handlers } });
  const onCreated = vi.fn<(s: SessionDetail) => void>();
  render(
    <EngineProvider transport={engine}>
      <QueryClientProvider client={createQueryClient()}>
        <I18nextProvider i18n={createI18n(lng)}>
          <NewSessionDialog open onOpenChange={() => {}} projectId={null} workflowId={workflowId} onCreated={onCreated} />
        </I18nextProvider>
      </QueryClientProvider>
    </EngineProvider>,
  );
  const user = userEvent.setup();
  if (openPreview) await user.click(await screen.findByText(lng === 'vi' ? 'Xem trước' : 'プレビュー'));
  const tokens = await screen.findByRole('textbox', { name: lng === 'vi' ? 'Token' : 'トークン' });
  return { engine, user, tokens, onCreated, creates: () => engine.calls.filter((c) => c.name === 'session.create') };
}

const start = () => screen.getByRole('button', { name: /Bắt đầu/ });
const minutes = () => screen.getByRole('textbox', { name: 'Phút' });

async function typeRequest(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByRole('textbox', { name: /Yêu cầu/ }), 'Giải thích module auth');
}

describe('budget trong Xem trước (F02 R6b, T-02-10)', () => {
  it('AC-02-14 (UI): trần 2M, đặt 1M → session.create gửi budget 1M, snapshot session có budget 1M', async () => {
    const env = await open('chat');
    expect(env.tokens).toHaveProperty('value', String(DEFAULT_CHAT_BUDGET.tokens));
    await env.user.clear(env.tokens);
    await env.user.type(env.tokens, '1000000');
    await typeRequest(env.user);
    await waitFor(() => expect(start().getAttribute('aria-disabled')).toBe('false'));
    await env.user.click(start());
    await waitFor(() => expect(env.creates()).toHaveLength(1));
    expect(env.creates()[0]?.input).toMatchObject({ workflowId: 'chat', budget: { tokens: 1_000_000 } });
    expect(env.onCreated.mock.calls[0]?.[0].budget.tokens).toBe(1_000_000);
  });

  it('AC-02-14 (UI): đặt 3M → lỗi tại trường budget, nút Bắt đầu vô hiệu, không tạo session', async () => {
    const env = await open('chat');
    await typeRequest(env.user);
    await env.user.clear(env.tokens);
    await env.user.type(env.tokens, '3000000');
    expect(env.tokens.getAttribute('aria-invalid')).toBe('true');
    const err = document.getElementById(env.tokens.getAttribute('aria-describedby')?.split(' ')[0] ?? '');
    expect(err?.textContent).toMatch(/^Vượt trần 2.000.000\.$/);
    expect(start().getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText('Budget vượt trần hoặc không hợp lệ (xem phần Xem trước).')).toBeTruthy();
    await env.user.click(start());
    await env.user.keyboard('{Control>}{Enter}{/Control}');
    expect(env.creates()).toHaveLength(0);
    // Sửa về đúng trần → hết lỗi, bắt đầu được.
    await env.user.clear(env.tokens);
    await env.user.type(env.tokens, String(APP_BUDGET_CAP.tokens));
    expect(env.tokens.getAttribute('aria-invalid')).toBe('false');
    await waitFor(() => expect(start().getAttribute('aria-disabled')).toBe('false'));
  });

  it('giữ mặc định → không gửi `budget`; snapshot lấy budget của workflow', async () => {
    const env = await open('chat');
    await typeRequest(env.user);
    await waitFor(() => expect(start().getAttribute('aria-disabled')).toBe('false'));
    await env.user.click(start());
    await waitFor(() => expect(env.creates()).toHaveLength(1));
    expect(env.creates()[0]?.input).not.toHaveProperty('budget');
    expect(env.onCreated.mock.calls[0]?.[0].budget).toEqual({ ...DEFAULT_CHAT_BUDGET });
  });

  it('phút: workflow không giới hạn → ô trống; 300 > trần 240 → lỗi; số không nguyên → lỗi; 90 → gửi minutes 90', async () => {
    const env = await open('chat');
    expect(minutes()).toHaveProperty('value', '');
    expect(minutes().getAttribute('placeholder')).toBe('không giới hạn');
    expect(screen.getByText('Trần: 240')).toBeTruthy();
    await env.user.type(minutes(), '300');
    expect(screen.getByText('Vượt trần 240.')).toBeTruthy();
    await env.user.clear(minutes());
    await env.user.type(minutes(), '1.5');
    expect(screen.getByText('Nhập số nguyên dương.')).toBeTruthy();
    await env.user.clear(minutes());
    await env.user.type(minutes(), '90');
    await typeRequest(env.user);
    await waitFor(() => expect(start().getAttribute('aria-disabled')).toBe('false'));
    await env.user.click(start());
    await waitFor(() => expect(env.creates()).toHaveLength(1));
    expect(env.creates()[0]?.input).toMatchObject({ budget: { minutes: 90 } });
  });

  it('trần thấp hơn của workflow / project (budgetCap 500k) → 600k báo vượt trần 500.000', async () => {
    const env = await open('chat', { budgetCap: { tokens: 500_000, turns: 200, minutes: 240 } });
    await env.user.clear(env.tokens);
    await env.user.type(env.tokens, '600000');
    expect(screen.getByText('Vượt trần 500.000.')).toBeTruthy();
  });

  it('checkBudget: xoá trống ô có mặc định → invalid; bằng mặc định → không gửi; trần null → không giới hạn', () => {
    const preview: Pick<WorkflowPreview, 'budget' | 'budgetCap'> = { budget: { tokens: 300_000, turns: 40, minutes: 60 }, budgetCap: { tokens: 2_000_000, turns: 200, minutes: null } };
    expect(checkBudget({ tokens: '' }, preview).errors).toEqual({ tokens: 'invalid' });
    expect(checkBudget({ tokens: '0' }, preview).errors).toEqual({ tokens: 'invalid' });
    expect(checkBudget({ tokens: '300000', minutes: '60' }, preview)).toEqual({ value: undefined, errors: {} });
    expect(checkBudget({ minutes: '10000' }, preview)).toEqual({ value: { minutes: 10_000 }, errors: {} });
    expect(checkBudget({ tokens: ' 2000000 ' }, preview)).toEqual({ value: { tokens: 2_000_000 }, errors: {} });
  });
});

describe('workflow khai budget cao hơn trần đang đặt (F02 R6b, T-12-36)', () => {
  const cap = { tokens: 1_000_000, turns: 50, minutes: 60 };

  it('AC-12-07 (UI): token / phút của workflow vượt trần → mở hộp thoại là thấy lỗi ở ô, chưa sửa gì đã khoá Bắt đầu; hạ xuống trần → gửi giá trị đã hạ', async () => {
    const env = await open('chat', { budget: { tokens: 2_000_000, turns: 50, minutes: 240 }, budgetCap: cap }, 'vi', false);
    const details = env.tokens.closest('details');
    await waitFor(() => expect(details?.open).toBe(true));
    expect(env.tokens).toHaveProperty('value', '2000000');
    expect(env.tokens.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Vượt trần 1.000.000.')).toBeTruthy();
    expect(screen.getByText('Vượt trần 60.')).toBeTruthy();
    await typeRequest(env.user);
    expect(screen.getByText('Budget vượt trần hoặc không hợp lệ (xem phần Xem trước).')).toBeTruthy();
    await env.user.click(start());
    expect(env.creates()).toHaveLength(0);
    await env.user.clear(env.tokens);
    await env.user.type(env.tokens, '1000000');
    await env.user.clear(minutes());
    await env.user.type(minutes(), '60');
    await waitFor(() => expect(start().getAttribute('aria-disabled')).toBe('false'));
    expect(details?.open).toBe(true);
    await env.user.click(start());
    await waitFor(() => expect(env.creates()[0]?.input).toMatchObject({ budget: { tokens: 1_000_000, minutes: 60 } }));
  });

  it('AC-12-07 (UI): số lượt của workflow vượt trần (không có ô nhập) → hiện lỗi và khoá Bắt đầu', async () => {
    const env = await open('chat', { budget: { tokens: 1_000_000, turns: 51, minutes: 60 }, budgetCap: cap }, 'vi', false);
    expect(await screen.findByText('Vượt trần 50 lượt. Hạ số lượt trong workflow hoặc nâng trần ở Settings › Giới hạn.')).toBeTruthy();
    await waitFor(() => expect(env.tokens.closest('details')?.open).toBe(true));
    await typeRequest(env.user);
    expect(start().getAttribute('aria-disabled')).toBe('true');
    await env.user.click(start());
    expect(env.creates()).toHaveLength(0);
  });

  it('checkBudget: mặc định đúng bằng trần, phút không giới hạn → hợp lệ', () => {
    expect(checkBudget({}, { budget: { ...cap }, budgetCap: cap }).errors).toEqual({});
    expect(checkBudget({}, { budget: { ...cap, minutes: null }, budgetCap: cap }).errors).toEqual({});
    expect(checkBudget({}, { budget: { tokens: 1_000_001, turns: 51, minutes: 61 }, budgetCap: cap }).errors).toEqual({ tokens: 'over', turns: 'over', minutes: 'over' });
  });
});

describe('session.create bị từ chối (T-12-25, T-12-36)', () => {
  const reject = (error: Partial<ApiError>) => () => {
    throw { error: { code: 'validation_failed', message: 'x', ...error } };
  };

  it('AC-12-07 (UI): fieldErrors budget.* over_cap → nêu từng trường và trần, đọc lại Xem trước', async () => {
    const env = await open('chat', { budgetCap: { tokens: 500_000, turns: 200, minutes: 60 } });
    env.engine.handle('session.create', reject({ reason: 'budget_over_cap', fieldErrors: { 'budget.tokens': 'over_cap', 'budget.turns': 'over_cap', 'budget.minutes': 'over_cap' } }));
    await typeRequest(env.user);
    await waitFor(() => expect(start().getAttribute('aria-disabled')).toBe('false'));
    const previews = () => env.engine.calls.filter((c) => c.name === 'workflow.preview').length;
    const before = previews();
    await env.user.click(start());
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Token vượt trần 500.000 đang đặt trong Settings › Giới hạn. Số lượt vượt trần 200 đang đặt trong Settings › Giới hạn. Phút vượt trần 60 đang đặt trong Settings › Giới hạn.',
    );
    expect(env.onCreated).not.toHaveBeenCalled();
    await waitFor(() => expect(previews()).toBeGreaterThan(before));
  });

  it('lỗi ở trường hộp thoại không có → vẫn hiện mã lỗi, không im lặng', async () => {
    const env = await open('chat');
    env.engine.handle('session.create', reject({ fieldErrors: { 'steps.0.prompt_file': 'not_found' } }));
    await typeRequest(env.user);
    await waitFor(() => expect(start().getAttribute('aria-disabled')).toBe('false'));
    await env.user.click(start());
    expect((await screen.findByRole('alert')).textContent).toBe('Không tạo được session (mã validation_failed).');
  });
});

describe('budget tiếng Nhật', () => {
  it('workflow vượt trần lượt', async () => {
    await open('chat', { budget: { tokens: 1, turns: 51, minutes: 60 }, budgetCap: { tokens: 1, turns: 50, minutes: 60 } }, 'ja', false);
    expect(await screen.findByText('上限 50 ターンを超えています。ワークフローのターン数を減らすか、設定 › 制限で上限を引き上げてください。')).toBeTruthy();
  });

  it('nhãn ô phút và lỗi vượt trần', async () => {
    const env = await open('chat', {}, 'ja');
    expect(screen.getByRole('textbox', { name: '分' })).toBeTruthy();
    await env.user.clear(env.tokens);
    await env.user.type(env.tokens, '3000000');
    expect(screen.getByText('上限 2,000,000 を超えています。')).toBeTruthy();
  });
});
