// @vitest-environment jsdom
// Hộp thoại "Chạy tiếp…" (T-03-15): F03 R1, AC-03-05 (UI), 02 §2.5. Engine giả; phía engine ở T-06-13.
import { ApiFailure, apiError, settingsView, type ApiInput, type SessionDetail, type StepView } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { installDomStubs } from '../../../../test/shell/helpers.tsx';
import { createDevEngine, createFakeEngine } from '../../../dev/fake-engine.ts';
import type { Language } from '../../../i18n/i18n.ts';
import { fakeSettings } from '../fake/engine.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeImplementSteps, fakeStep, registerFakeSteps } from '../fake/steps.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { resumeTargets } from './resume-model.ts';
import { SessionHeader } from './SessionHeader.tsx';
import { useSessionDetail } from './useSessionDetail.ts';

beforeAll(() => {
  installDomStubs();
  installFakeLayout();
});
afterEach(cleanup);

function Connected({ id, steps }: { id: string; steps?: StepView[] }) {
  const q = useSessionDetail(id);
  return q.data ? <SessionHeader session={q.data} {...(steps ? { steps } : {})} /> : null;
}

const FAILED: Partial<SessionDetail> = {
  state: 'failed', stateReason: 'step_failed', resumable: true, currentStepId: 'test', endedAt: Date.now(),
  budget: { tokens: 300_000, turns: 40, minutes: null },
};

function setup(patch: Partial<SessionDetail> = {}, o: { lng?: Language; steps?: StepView[]; resume?: (i: ApiInput<'session.resume'>) => never } = {}) {
  const engine = createFakeEngine();
  let current = fakeSession({ ...FAILED, ...patch });
  const settings = fakeSettings();
  settings.budget.session = { tokens: 1_000_000, turns: 100, minutes: 120 };
  engine.handle('settings.get', () => settingsView(settings));
  engine.handle('session.get', () => current);
  registerFakeSteps(engine, new Map([[current.id, o.steps ?? fakeImplementSteps()]]));
  engine.handle('session.resume', (input) => {
    if (o.resume) o.resume(input);
    current = { ...current, state: 'queued', stateReason: null, resumable: false, endedAt: null, updatedAt: current.updatedAt + 1 };
    return { session: current };
  });
  renderWithEngine(<Connected id={current.id} {...(o.steps ? { steps: o.steps } : {})} />, { engine, ...(o.lng ? { lng: o.lng } : {}) });
  return { engine, sent: () => engine.calls.filter((c) => c.name === 'session.resume').map((c) => c.input) };
}

async function openDialog() {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Chạy tiếp…' }));
  const dialog = await screen.findByRole('dialog', { name: 'Chạy tiếp session' });
  await within(dialog).findByRole('radio', { name: /test/ });
  return { user, dialog };
}

describe('Chạy tiếp… (F03 R1, T-03-15)', () => {
  it.each<[Language, string, string, string, string]>([
    ['vi', 'Chạy tiếp…', 'Chi tiết', 'chưa chấm được', 'trượt'],
    ['ja', '続きから実行…', '詳細', '判定できず', '失敗'],
  ])('AC-07-31 (%s): bước review hỏng mà không có kết quả → hộp chạy tiếp và chi tiết ghi "chưa chấm được", bước trượt thật giữ nguyên chữ', async (lng, resume, details, noResult, failed) => {
    const steps = [fakeStep('test', { run: 1, state: 'failed' }), fakeStep('soat', { run: 2, uses: 'review', state: 'failed', cutOff: 'timeout' })];
    setup({ currentStepId: 'soat' }, { lng, steps });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: details }));
    const row = async (id: string) => (await screen.findByText((_, el) => el?.tagName === 'LI' && el.textContent?.startsWith(id) === true)).textContent;
    expect(await row('soat')).toContain(noResult);
    expect(await row('test')).toContain(failed);
    await user.click(screen.getByRole('button', { name: resume }));
    const at = async (id: RegExp) => (await within(await screen.findByRole('dialog')).findByRole('radio', { name: id })).closest('label')?.textContent;
    expect(await at(/soat/)).toContain(noResult);
    expect(await at(/test/)).toContain(failed);
  });

  it('AC-03-05 (UI): chỉ chọn được bước đang dở hoặc bước đứng trước; chọn code + ghi chú → session.resume, đóng hộp, header theo queued', async () => {
    const { sent } = setup();
    const { user, dialog } = await openDialog();
    const radios = within(dialog).getAllByRole<HTMLInputElement>('radio');
    expect(radios.map((r) => r.value)).toEqual(['plan', 'code', 'test']);
    expect(radios.find((r) => r.checked)?.value).toBe('test');
    expect(within(dialog).getByRole('radio', { name: /test.*bước đang dở/ })).toBeTruthy();
    await user.click(within(dialog).getByRole('radio', { name: /code/ }));
    await user.type(within(dialog).getByLabelText('Ghi chú'), 'Giữ API cũ');
    await user.click(within(dialog).getByRole('button', { name: 'Chạy tiếp' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent()).toEqual([{ sessionId: fakeSession().id, fromStepId: 'code', note: 'Giữ API cũ' }]);
    expect(await screen.findByRole('button', { name: 'Huỷ' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Chạy tiếp…' })).toBeNull();
  });

  it('02 §2.5: không đổi gì → chỉ gửi sessionId (bước đang dở, không ghi chú, không budget); ghi chú chỉ khoảng trắng không gửi', async () => {
    const { sent } = setup();
    const { user, dialog } = await openDialog();
    await user.type(within(dialog).getByLabelText('Ghi chú'), '   ');
    await user.click(within(dialog).getByRole('button', { name: 'Chạy tiếp' }));
    await waitFor(() => expect(sent()).toEqual([{ sessionId: fakeSession().id }]));
  });

  it('F02 R6b, 02 §14.2: budget chỉ tăng, ≤ trần đang đặt; phút không giới hạn thì khoá; chỉ gửi trường đã tăng', async () => {
    const { sent } = setup();
    const { user, dialog } = await openDialog();
    const tokens = within(dialog).getByLabelText<HTMLInputElement>('Token tối đa');
    const submit = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Chạy tiếp' });
    expect(within(dialog).getByLabelText<HTMLInputElement>('Số phút tối đa').disabled).toBe(true);
    expect(dialog.textContent).toContain('Không giới hạn, không đổi được ở đây.');
    await user.clear(tokens);
    await user.type(tokens, '200000');
    expect(tokens.getAttribute('aria-invalid')).toBe('true');
    expect(dialog.textContent).toContain('Chỉ được tăng (hiện tại 300.000).');
    expect(submit.disabled).toBe(true);
    await user.clear(tokens);
    await user.type(tokens, '1000001');
    expect(dialog.textContent).toContain('Vượt trần 1.000.000.');
    expect(submit.disabled).toBe(true);
    await user.clear(tokens);
    await user.type(tokens, 'abc');
    expect(dialog.textContent).toContain('Nhập số nguyên dương.');
    await user.clear(tokens);
    await user.type(tokens, '1000000');
    expect(tokens.getAttribute('aria-invalid')).toBe('false');
    await user.click(submit);
    await waitFor(() => expect(sent()).toEqual([{ sessionId: fakeSession().id, budget: { tokens: 1_000_000 } }]));
  });

  it('02 §14.2: phút có giới hạn → tăng được tới trần, gửi cùng số lượt', async () => {
    const { sent } = setup({ budget: { tokens: 300_000, turns: 40, minutes: 60 } });
    const { user, dialog } = await openDialog();
    for (const [label, v] of [['Số phút tối đa', '120'], ['Số lượt tối đa', '41']] as const) {
      const el = within(dialog).getByLabelText<HTMLInputElement>(label);
      await user.clear(el);
      await user.type(el, v);
    }
    await user.click(within(dialog).getByRole('button', { name: 'Chạy tiếp' }));
    await waitFor(() => expect(sent()).toEqual([{ sessionId: fakeSession().id, budget: { turns: 41, minutes: 120 } }]));
  });

  it('02 §2.5: conflict head_moved → nói rõ lý do, gợi ý chạy lại từ đầu bằng session mới (hộp Session mới điền sẵn, không tự tạo)', async () => {
    const engine = createDevEngine();
    const s = fakeSession({ ...FAILED, request: 'Sửa lỗi giỏ hàng' });
    engine.handle('session.get', () => s);
    registerFakeSteps(engine, new Map([[s.id, fakeImplementSteps()]]));
    engine.handle('session.resume', () => {
      throw new ApiFailure(apiError('conflict', 'HEAD lệch', { reason: 'head_moved' }));
    });
    renderWithEngine(<Connected id={s.id} />, { engine });
    const { user, dialog } = await openDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Chạy tiếp' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain('Worktree đã có commit khác với commit cuối engine ghi nhận');
    await user.click(within(alert).getByRole('button', { name: 'Chạy lại từ đầu (session mới)' }));
    const created = await screen.findByRole('dialog');
    expect(await within(created).findByDisplayValue('Sửa lỗi giỏ hàng')).toBeTruthy();
    // Hộp Chạy tiếp phải đóng hẳn, không chỉ bị ẩn sau hộp Session mới (`hidden: true` tìm cả phần tử aria-hidden).
    expect(screen.queryByRole('dialog', { name: 'Chạy tiếp session', hidden: true })).toBeNull();
    expect(engine.calls.map((c) => c.name)).not.toContain('session.create');
  });

  it('lỗi khác: budget vượt trần ở engine (trần vừa hạ) hiện ở đúng ô; lỗi chung hiện mã, không gợi ý session mới, bấm lại được', async () => {
    let n = 0;
    setup({}, {
      resume: () => {
        n += 1;
        throw new ApiFailure(n === 1
          ? apiError('validation_failed', 'budget', { fieldErrors: { 'budget.tokens': 'over_cap' } })
          : apiError('conflict', 'state', { reason: 'state' }));
      },
    });
    const { user, dialog } = await openDialog();
    const tokens = within(dialog).getByLabelText('Token tối đa');
    await user.clear(tokens);
    await user.type(tokens, '900000');
    await user.click(within(dialog).getByRole('button', { name: 'Chạy tiếp' }));
    await waitFor(() => expect(tokens.getAttribute('aria-invalid')).toBe('true'));
    expect(within(dialog).getByRole('alert').textContent).toContain('Không chạy tiếp được (validation_failed).');
    await user.click(within(dialog).getByRole('button', { name: 'Chạy tiếp' }));
    await waitFor(() => expect(within(dialog).getByRole('alert').textContent).toContain('(conflict)'));
    expect(within(dialog).queryByRole('button', { name: 'Chạy lại từ đầu (session mới)' })).toBeNull();
  });

  it('F03 R1: chỉ session failed resumable có nút; Không chạy tiếp đóng hộp, không gửi lệnh', async () => {
    const { sent } = setup();
    const { user, dialog } = await openDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Không chạy tiếp' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent()).toEqual([]);
    cleanup();
    setup({ resumable: false });
    expect(await screen.findByRole('button', { name: 'Chạy lại' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Chạy tiếp…' })).toBeNull();
  });

  it('i18n JA: nút, tiêu đề, ô budget', async () => {
    setup({}, { lng: 'ja' });
    await act(async () => {
      await userEvent.setup().click(await screen.findByRole('button', { name: '続きから実行…' }));
    });
    const dialog = await screen.findByRole('dialog', { name: 'セッションを続きから実行' });
    expect(await within(dialog).findByRole('radio', { name: /code/ })).toBeTruthy();
    expect(within(dialog).getByLabelText('最大トークン')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: '続きから実行' })).toBeTruthy();
  });
});

describe('resumeTargets (02 §2.5)', () => {
  const steps = [fakeStep('a'), fakeStep('b'), fakeStep('c')];
  it('bước đang dở vắng → bước đầu; không có trong snapshot → chỉ bước đầu; có → từ đầu tới nó', () => {
    expect(resumeTargets(steps, null)).toEqual({ steps: [steps[0]], current: 'a' });
    expect(resumeTargets(steps, 'zz')).toEqual({ steps: [steps[0]], current: 'a' });
    expect(resumeTargets(steps, 'b')).toEqual({ steps: steps.slice(0, 2), current: 'b' });
    expect(resumeTargets([], null)).toEqual({ steps: [], current: null });
  });
});
