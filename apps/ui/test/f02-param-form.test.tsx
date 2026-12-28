// @vitest-environment jsdom
// T-02-08: form tham số của hộp thoại Session mới (F02 R4, R9) trên engine giả có workflow test `fix-ticket`.
import type { ParamDecl, SessionDetail, WorkflowSummary } from '@aidev/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { FAKE_CHAT_WORKFLOW, FAKE_FIX_TICKET_WORKFLOW, createFakeNewSession } from '../src/dialogs/new-session/fake.ts';
import { NewSessionDialog } from '../src/dialogs/new-session/index.ts';
import { visibleParamErrors } from '../src/dialogs/new-session/NewSessionDialog.tsx';
import { currentParams, initialParams, paramErrorKey } from '../src/dialogs/new-session/params.tsx';
import { EngineProvider } from '../src/engine/EngineProvider.tsx';
import { createQueryClient } from '../src/engine/query-client.ts';
import { createI18n } from '../src/i18n/i18n.ts';
import { createFakeProjects } from '../src/screens/projects/fake.ts';
import { createFakeSettings } from '../src/screens/settings/fake.ts';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

/** Workflow có `help`, enum không mặc định và list có mặc định (ngoài `fix-ticket`). */
const TRIAGE: WorkflowSummary = {
  ...FAKE_FIX_TICKET_WORKFLOW,
  id: 'triage',
  title: 'Phân loại lỗi',
  input: { request: 'none' },
  params: {
    area: { type: 'enum', values: ['ui', 'engine'], required: true, label: 'Khu vực', help: 'Nơi lỗi xuất hiện' },
    tags: { type: 'list', default: ['bug'] },
    urgent: { type: 'boolean' },
  },
};

async function openWith(workflowId: string, lng: 'vi' | 'ja' = 'vi') {
  const settings = createFakeSettings();
  const ns = createFakeNewSession({ workflows: [FAKE_CHAT_WORKFLOW, FAKE_FIX_TICKET_WORKFLOW, TRIAGE] });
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
  await screen.findByRole('group', { name: lng === 'vi' ? 'Tham số' : 'パラメーター' });
  return { engine, onCreated, user: userEvent.setup(), creates: () => engine.calls.filter((c) => c.name === 'session.create') };
}

const start = () => screen.getByRole('button', { name: /Bắt đầu/ });

describe('form tham số (F02 R4, T-02-08)', () => {
  it('AC-02-02 (UI): `fix-ticket` nhập `abc` → lỗi ở trường ticket, nút Bắt đầu vô hiệu, không tạo session', async () => {
    const env = await openWith('fix-ticket');
    const ticket = screen.getByRole('textbox', { name: /Mã ticket/ });
    expect(screen.getByText('Mẫu: ^[A-Z]+-[0-9]+$')).toBeTruthy();
    await env.user.type(ticket, 'abc');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Giá trị không đúng mẫu.');
    expect(ticket.getAttribute('aria-invalid')).toBe('true');
    expect(ticket.getAttribute('aria-describedby')).toContain(alert.id);
    expect(start().getAttribute('aria-disabled')).toBe('true');
    await env.user.click(start());
    await env.user.keyboard('{Control>}{Enter}{/Control}');
    expect(env.creates()).toHaveLength(0);
  });

  it('AC-02-02 (UI): ticket đúng mẫu → tạo session với tham số đã đổi kiểu, tiêu đề theo tham số chính (R9)', async () => {
    const env = await openWith('fix-ticket');
    await env.user.type(screen.getByRole('textbox', { name: /Mã ticket/ }), 'ABC-123');
    const title = screen.getByRole('textbox', { name: 'Tiêu đề' });
    await waitFor(() => expect(title.getAttribute('placeholder')).toBe('Sửa lỗi theo ticket — ABC-123'));
    await env.user.clear(screen.getByRole('textbox', { name: 'maxFiles' }));
    await env.user.type(screen.getByRole('textbox', { name: 'maxFiles' }), '25');
    await env.user.type(screen.getByRole('textbox', { name: 'items' }), 'auth, billing{Enter}report');
    await env.user.click(screen.getByRole('switch', { name: 'approvePlan' }));
    await env.user.selectOptions(screen.getByRole('combobox', { name: 'level' }), 'high');
    await waitFor(() => expect(start().getAttribute('aria-disabled')).toBe('false'));
    await env.user.click(start());
    await waitFor(() => expect(env.onCreated).toHaveBeenCalledOnce());
    expect(env.creates()[0]?.input).toMatchObject({ workflowId: 'fix-ticket', params: { ticket: 'ABC-123', maxFiles: 25, approvePlan: true, level: 'high', items: ['auth', 'billing', 'report'] } });
    expect(env.onCreated.mock.calls[0]?.[0].title).toBe('Sửa lỗi theo ticket — ABC-123');
  });

  it('hiện default, label, help; "bắt buộc" chỉ báo sau khi bấm Bắt đầu; số nguyên sai kiểu có câu riêng', async () => {
    const env = await openWith('fix-ticket');
    expect((screen.getByRole('textbox', { name: 'maxFiles' }) as HTMLInputElement).value).toBe('10');
    expect((screen.getByRole('combobox', { name: 'level' }) as HTMLSelectElement).value).toBe('low');
    expect(screen.getByRole('switch', { name: 'approvePlan' })).toHaveProperty('checked', false);
    expect(screen.queryByRole('alert')).toBeNull();
    await env.user.click(start());
    expect((await screen.findByRole('alert')).textContent).toBe('Cần nhập giá trị.');
    await env.user.type(screen.getByRole('textbox', { name: /Mã ticket/ }), 'ABC-1');
    await env.user.clear(screen.getByRole('textbox', { name: 'maxFiles' }));
    await env.user.type(screen.getByRole('textbox', { name: 'maxFiles' }), '1.5');
    expect((await screen.findByRole('alert')).textContent).toBe('Cần một số nguyên.');
    expect(env.creates()).toHaveLength(0);
  });

  it('enum không mặc định có ô "Chọn", list hiện mặc định nối ", ", help đọc được; đổi workflow rồi quay lại giữ giá trị', async () => {
    const env = await openWith('triage');
    const group = screen.getByRole('group', { name: 'Tham số' });
    const area = within(group).getByRole('combobox', { name: /Khu vực/ });
    expect((area as HTMLSelectElement).value).toBe('');
    expect(within(area).getByRole('option', { name: '— Chọn —' })).toBeTruthy();
    expect(screen.getByText('Nơi lỗi xuất hiện').id).toBe(area.getAttribute('aria-describedby'));
    expect((within(group).getByRole('textbox', { name: 'tags' }) as HTMLTextAreaElement).value).toBe('bug');
    await env.user.selectOptions(area, 'engine');
    await env.user.click(screen.getByRole('radio', { name: /Sửa lỗi theo ticket/ }));
    await screen.findByRole('textbox', { name: /Mã ticket/ });
    await env.user.click(screen.getByRole('radio', { name: /Phân loại lỗi/ }));
    expect((await screen.findByRole('combobox', { name: /Khu vực/ }) as HTMLSelectElement).value).toBe('engine');
    await waitFor(() => expect(start().getAttribute('aria-disabled')).toBe('false'));
    await env.user.click(start());
    await waitFor(() => expect(env.onCreated).toHaveBeenCalledOnce());
    expect(env.creates()[0]?.input).toMatchObject({ workflowId: 'triage', params: { area: 'engine', tags: ['bug'], urgent: false } });
  });

  it('đổi project, cùng id workflow nhưng khai báo khác → bỏ giá trị của tham số không còn khai báo, vẫn bắt đầu được', async () => {
    const env = await openWith('fix-ticket');
    // Ở project web-shop, `fix-ticket` (ghi đè) không có `ticket` và `items`.
    const { ticket: _t, items: _i, ...rest } = FAKE_FIX_TICKET_WORKFLOW.params;
    const shop: WorkflowSummary = { ...FAKE_FIX_TICKET_WORKFLOW, params: rest };
    env.engine.handle('workflow.list', (input) => ({ items: input.projectId === undefined ? [FAKE_CHAT_WORKFLOW, FAKE_FIX_TICKET_WORKFLOW] : [FAKE_CHAT_WORKFLOW, shop] }));
    await env.user.type(screen.getByRole('textbox', { name: /Mã ticket/ }), 'ABC-123');
    await env.user.selectOptions(screen.getByRole('combobox', { name: 'Project' }), 'web-shop');
    await waitFor(() => expect(screen.queryByRole('textbox', { name: /Mã ticket/ })).toBeNull());
    await waitFor(() => expect(start().getAttribute('aria-disabled')).toBe('false'));
    await env.user.click(start());
    await waitFor(() => expect(env.creates()).toHaveLength(1));
    expect((env.creates()[0]?.input as { params?: unknown }).params).toEqual({ maxFiles: 10, approvePlan: false, level: 'low' });
  });

  it('workflow không có tham số → không có nhóm Tham số', async () => {
    const env = await openWith('fix-ticket');
    await env.user.click(screen.getByRole('radio', { name: /Chat/ }));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Tham số' })).toBeNull());
  });

  it('tiếng Nhật: nhãn nhóm và lỗi theo bảng thuật ngữ', async () => {
    const env = await openWith('fix-ticket', 'ja');
    await env.user.type(screen.getByRole('textbox', { name: /Mã ticket/ }), 'abc');
    expect((await screen.findByRole('alert')).textContent).toBe('値の形式が正しくありません。');
    expect(screen.getByText('形式：^[A-Z]+-[0-9]+$')).toBeTruthy();
  });
});

describe('logic form tham số', () => {
  it('giá trị ban đầu theo default, list nối ", ", boolean không mặc định = false', () => {
    expect(initialParams(FAKE_FIX_TICKET_WORKFLOW.params)).toEqual({ ticket: '', items: '', maxFiles: '10', approvePlan: false, level: 'low' });
    expect(initialParams(TRIAGE.params)).toEqual({ area: '', tags: 'bug', urgent: false });
  });

  it('currentParams: chỉ giữ tham số đang khai báo; tham số mới lấy giá trị ban đầu', () => {
    expect(currentParams(TRIAGE.params, { area: 'ui', ticket: 'ABC-1' })).toEqual({ area: 'ui', tags: 'bug', urgent: false });
    expect(currentParams(TRIAGE.params, undefined)).toEqual(initialParams(TRIAGE.params));
  });

  it('khoá lỗi: required / số nguyên có câu riêng, còn lại dùng câu chung', () => {
    const int: ParamDecl = { type: 'integer' };
    expect(paramErrorKey(int, 'required')).toBe('param.required');
    expect(paramErrorKey(int, 'type')).toBe('param.integer');
    expect(paramErrorKey({ type: 'string' }, 'pattern')).toBe('field.pattern');
  });

  it('lỗi bắt buộc ẩn tới khi đã sửa / bấm Bắt đầu; lỗi engine đè lỗi tại chỗ; bỏ lỗi `request`', () => {
    const local = { request: 'required', 'params.ticket': 'required', 'params.maxFiles': 'type' } as const;
    expect(visibleParamErrors(local, {}, () => false)).toEqual({ maxFiles: 'type' });
    expect(visibleParamErrors(local, { 'params.level': 'enum' }, (n) => n === 'ticket')).toEqual({ ticket: 'required', maxFiles: 'type', level: 'enum' });
  });
});
