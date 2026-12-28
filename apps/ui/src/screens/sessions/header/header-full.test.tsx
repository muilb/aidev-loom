// @vitest-environment jsdom
// Header đầy đủ (T-03-13): F03 R1, R1d, R11. Phần có từ Phase 1 ở header.test.tsx.
import { ApiFailure, apiError, type SessionDetail } from '@aidev/contracts';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { installDomStubs } from '../../../../test/shell/helpers.tsx';
import { App } from '../../../app/App.tsx';
import { createDevEngine, createFakeEngine } from '../../../dev/fake-engine.ts';
import { createQueryClient } from '../../../engine/query-client.ts';
import { createI18n, type Language } from '../../../i18n/i18n.ts';
import { FAKE_PROJECT_IDS, fakeProject } from '../../projects/fake.ts';
import { fakeGit } from '../fake/diff.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeImplementSteps } from '../fake/steps.ts';
import { registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { SessionHeader } from './SessionHeader.tsx';
import { useSessionDetail } from './useSessionDetail.ts';

beforeAll(() => {
  installDomStubs();
  installFakeLayout();
});
afterEach(cleanup);

function Connected({ id, onOpen }: { id: string; onOpen?: (id: string) => void }) {
  const q = useSessionDetail(id);
  return q.data ? <SessionHeader session={q.data} onOpenInNewWindow={onOpen} /> : null;
}

function setup(initial: SessionDetail, opts: { lng?: Language; onOpen?: (id: string) => void } = {}) {
  const engine = createFakeEngine();
  let current = initial;
  engine.handle('session.get', () => current);
  const push = (patch: Partial<SessionDetail>) => {
    current = { ...current, ...patch, updatedAt: current.updatedAt + 1 };
    act(() => engine.emit(`session:${initial.id}`, [{ type: 'session', session: current }]));
  };
  const r = renderWithEngine(<Connected id={initial.id} {...(opts.onOpen ? { onOpen: opts.onOpen } : {})} />, { engine, ...(opts.lng ? { lng: opts.lng } : {}) });
  return { ...r, push, sent: (name: string) => engine.calls.filter((c) => c.name === name).map((c) => c.input) };
}

/** Chờ mọi lời gọi engine giả đang dở (microtask) và lần vẽ sau đó. */
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 20)));
const btn = (name: string) => screen.queryByRole('button', { name });

describe('Nút theo trạng thái (F03 R1)', () => {
  it('AC-03-06: Tạm dừng → "Đang tạm dừng…" khi session còn running, tới ranh giới bước thì thành Tiếp tục', async () => {
    const s = fakeSession({ state: 'running' });
    const { engine, push, sent } = setup(s);
    engine.handle('session.pause', () => ({ session: s }));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Tạm dừng' }));
    const busy = await screen.findByRole('button', { name: 'Đang tạm dừng…' });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    expect(sent('session.pause')).toEqual([{ sessionId: s.id }]);
    // Event khác trong lúc chờ (usage đổi) không trả nút về "Tạm dừng".
    push({ usage: { ...s.usage, tokens: 10 } });
    expect(btn('Đang tạm dừng…')).not.toBeNull();
    push({ state: 'paused', pauseReason: 'user' });
    expect(await screen.findByRole('button', { name: 'Tiếp tục' })).toBeTruthy();
    expect(btn('Đang tạm dừng…')).toBeNull();
    expect(btn('Huỷ')).not.toBeNull();
  });

  it('F03 R1: mở lại màn khi engine báo pausePending → nút "Đang tạm dừng…" khoá, chip ghi "Tạm dừng sau bước này"', async () => {
    const s = fakeSession({ state: 'running', pausePending: true });
    const { push } = setup(s);
    const busy = await screen.findByRole('button', { name: 'Đang tạm dừng…' });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    expect(btn('Tạm dừng')).toBeNull();
    expect(screen.getByText(/Tạm dừng sau bước này/)).toBeTruthy();
    // Engine không còn chờ (vd. huỷ lệnh ở nơi khác) → nút bấm lại được, chip bỏ dòng chờ.
    push({ pausePending: false });
    await screen.findByRole('button', { name: 'Tạm dừng' });
    expect(screen.queryByText(/Tạm dừng sau bước này/)).toBeNull();
  });

  it('F03 R1: pausePending vắng / false → như cũ; chỉ hiện khi running', async () => {
    for (const s of [fakeSession({ state: 'running' }), fakeSession({ state: 'running', pausePending: false }), fakeSession({ state: 'paused', pausePending: true })]) {
      setup(s);
      await screen.findByRole('button', { name: s.state === 'paused' ? 'Tiếp tục' : 'Tạm dừng' });
      expect(screen.queryByText(/Tạm dừng sau bước này/)).toBeNull();
      cleanup();
    }
  });

  it('JA: 一時停止待ち', async () => {
    setup(fakeSession({ state: 'running', pausePending: true }), { lng: 'ja' });
    expect(await screen.findByRole('button', { name: '一時停止を待っています…' })).toBeTruthy();
    expect(screen.getByText(/このステップの後で一時停止/)).toBeTruthy();
  });

  it('AC-03-06: event paused tới trước khi session.pause trả về → không lùi về running', async () => {
    const s = fakeSession({ state: 'running' });
    const { engine, push } = setup(s);
    let answer = () => {};
    engine.handle('session.pause', () => new Promise((r) => (answer = () => r({ session: s }))));
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Tạm dừng' }));
    push({ state: 'paused' });
    await screen.findByRole('button', { name: 'Tiếp tục' });
    answer();
    await settle();
    expect(btn('Tiếp tục')).not.toBeNull();
    expect(btn('Tạm dừng')).toBeNull();
  });

  it('AC-03-06: command không hợp lệ (conflict) → hiện mã lỗi, nút bấm lại được', async () => {
    const { engine } = setup(fakeSession({ state: 'running' }));
    engine.handle('session.pause', () => {
      throw new ApiFailure(apiError('conflict', 'x'));
    });
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Tạm dừng' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Không thực hiện được (conflict).');
    expect((btn('Tạm dừng') as HTMLButtonElement).disabled).toBe(false);
  });

  it('F03 R1: Tiếp tục gửi session.resume không kèm bước / budget, header theo state trả về', async () => {
    const s = fakeSession({ state: 'paused' });
    const { engine, sent } = setup(s);
    engine.handle('session.resume', () => ({ session: { ...s, state: 'queued' as const } }));
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Tiếp tục' }));
    await waitFor(() => expect(btn('Tiếp tục')).toBeNull());
    expect(sent('session.resume')).toEqual([{ sessionId: s.id }]);
  });
});

describe('Thông tin (F03 R1, R1d, R11)', () => {
  it('F03 R1: workflow + nguồn, project, mức cô lập; chat không có phần này (F04 §5)', async () => {
    const project = fakeProject({ id: FAKE_PROJECT_IDS.webShop, name: 'web-shop', path: 'D:\\repos\\web shop' });
    const s = fakeSession({ projectId: project.id, workflow: { ...fakeSession().workflow, title: 'Sửa lỗi theo ticket', source: 'project' } });
    const { engine } = setup(s);
    engine.handle('projects.list', () => ({ items: [{ project, running: 0, waiting: 0 }] }));
    const header = await screen.findByRole('banner');
    expect(header.textContent).toContain('Sửa lỗi theo ticket (project)');
    expect(await within(header).findByText('web-shop')).toBeTruthy();
    expect(within(header).getByText('Mức A').getAttribute('title')).toContain('quyền như tài khoản');
    cleanup();
    setup(fakeSession({ chat: true, request: 'tin đầu' }), { onOpen: () => {} });
    const chat = await screen.findByRole('banner');
    expect(chat.textContent).not.toMatch(/Mức A|Yêu cầu|Token|built-in/);
    expect(btn('Mở trong cửa sổ mới')).toBeNull();
  });

  it('F03 R1a: yêu cầu đầy đủ nằm trong "Chi tiết"; ký tự vô hình hiện thành mã; không có yêu cầu → không có mục', async () => {
    setup(fakeSession({ request: 'Dòng 1\nDòng 2\u202e' }));
    const toggle = await screen.findByRole('button', { name: 'Chi tiết' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByRole('banner').textContent).not.toContain('Dòng 1');
    await userEvent.setup().click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(toggle.getAttribute('aria-controls') ?? '')?.querySelector('.sh-request-full')?.textContent).toBe('Dòng 1\nDòng 2⟨U+202E⟩');
    cleanup();
    setup(fakeSession({ request: null }));
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Chi tiết' }));
    expect(screen.queryByText('Yêu cầu')).toBeNull();
  });

  it('AC-03-28: không có cảnh báo git → đúng hai dòng; base đã tiến → có dòng thứ ba', async () => {
    const lines = () => screen.getByRole('banner').querySelectorAll(':scope > *').length;
    setup(fakeSession({ git: fakeGit({ stale: true }) }));
    await screen.findByRole('banner');
    expect(lines()).toBe(2);
    cleanup();
    setup(fakeSession({ git: fakeGit({ baseStatus: { aheadBy: 2, conflicts: ['a.ts'], moreConflicts: 0 } }) }));
    await screen.findByText(/Base đã tiến 2 commit/);
    expect(lines()).toBe(3);
  });

  it('AC-03-28: chỉ dùng bàn phím mở "Chi tiết" → branch, tiêu đề đầy đủ và step type của từng bước', async () => {
    const s = fakeSession({ title: 'Tiêu đề rất dài', git: fakeGit({ branch: 'aidev/mui/12-ten-rat-dai' }) });
    renderWithEngine(<SessionHeader session={s} steps={fakeImplementSteps()} />, { engine: createFakeEngine() });
    const user = userEvent.setup();
    const toggle = screen.getByRole('button', { name: 'Chi tiết' });
    for (let n = 0; n < 20 && document.activeElement !== toggle; n++) await user.tab();
    await user.keyboard('{Enter}');
    const box = screen.getByRole('region', { name: 'Chi tiết' });
    await user.tab();
    expect(document.activeElement).toBe(box);
    expect(box.textContent).toContain('Tiêu đề rất dài');
    expect(within(box).getByText('aidev/mui/12-ten-rat-dai')).toBeTruthy();
    const steps = within(box).getAllByRole('listitem').map((li) => li.textContent);
    expect(steps).toHaveLength(7);
    expect(steps).toContain('test check · trượt');
    expect(steps).toContain('policy policy · tự động · chưa chạy');
  });

  it('F03 R1, R11: thanh token / phút so với trần, Jev n/max; cập nhật theo event', async () => {
    const base = fakeSession();
    const s = fakeSession({
      budget: { tokens: 2_000_000, turns: 40, minutes: 60, decisions: { calls: 50, memoryCalls: 10 } },
      usage: { ...base.usage, tokens: 820_000, minutes: 59.9, decision: { calls: 3, inputTokens: 0, outputTokens: 0 } },
    });
    const { push } = setup(s);
    const token = await screen.findByRole('progressbar', { name: 'Token' });
    expect(token.getAttribute('aria-valuetext')).toBe('820.000 / 2.000.000');
    expect((token.firstElementChild as HTMLElement).style.width).toBe('41%');
    // Chưa chạm trần phút thì không hiện như đã chạm.
    expect(screen.getByRole('progressbar', { name: 'Phút' }).getAttribute('aria-valuetext')).toBe('59 / 60');
    expect(screen.queryByText('Jev 3/50')).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Chi tiết' }));
    expect(screen.getByText('Jev 3/50')).toBeTruthy();
    push({ usage: { ...s.usage, tokens: 2_500_000, decision: { calls: 4, inputTokens: 0, outputTokens: 0 } } });
    await screen.findByText('Jev 4/50');
    // Vượt trần: thanh đầy, số vẫn là số thật.
    expect((token.firstElementChild as HTMLElement).style.width).toBe('100%');
    expect(token.getAttribute('aria-valuetext')).toBe('2.500.000 / 2.000.000');
  });

  it('F03 R1, R11: không có trần phút → không vẽ thanh; engine chưa trả số Jev → không hiện Jev', async () => {
    setup(fakeSession());
    expect(await screen.findByText('0 (không có trần)')).toBeTruthy();
    expect(screen.queryByRole('progressbar', { name: 'Phút' })).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Chi tiết' }));
    expect(screen.queryByText(/Jev/)).toBeNull();
  });

  it('F03 R1d: "Mở trong cửa sổ mới" nằm trong menu "⋯", gọi khung với đúng session; khung không hỗ trợ thì không có mục', async () => {
    const opened: string[] = [];
    const s = fakeSession();
    setup(s, { onOpen: (id) => opened.push(id) });
    const user = userEvent.setup();
    const more = await screen.findByRole('button', { name: 'Thao tác khác' });
    expect(btn('Mở trong cửa sổ mới')).toBeNull();
    await user.click(more);
    await user.click(await screen.findByRole('menuitem', { name: 'Mở trong cửa sổ mới' }));
    await waitFor(() => expect(document.activeElement).toBe(more));
    expect(opened).toEqual([s.id]);
    cleanup();
    setup(s);
    await user.click(await screen.findByRole('button', { name: 'Thao tác khác' }));
    expect(await screen.findByRole('menuitem', { name: 'Đổi tên' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Mở trong cửa sổ mới' })).toBeNull();
  });
});

describe('Chạy lại (F03 R1, F02 T-02-11)', () => {
  const DONE = fakeSession({ state: 'cancelled', request: 'Sửa lỗi giỏ hàng', workflow: { ...fakeSession().workflow, id: 'implement' }, endedAt: Date.now() });

  it('F03 R1: mở hộp thoại Session mới điền sẵn workflow + yêu cầu, không gửi command', async () => {
    const engine = createDevEngine();
    engine.handle('session.get', () => DONE);
    renderWithEngine(<Connected id={DONE.id} />, { engine });
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Chạy lại' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByDisplayValue('Sửa lỗi giỏ hàng')).toBeTruthy();
    expect(engine.calls.map((c) => c.name)).not.toContain('session.create');
  });

  it('F03 R1: session không có project → hộp thoại không tự lấy project đang chọn', async () => {
    const engine = createDevEngine();
    engine.handle('session.get', () => DONE);
    const project = (await engine.call('projects.list', {})).items[0]?.project;
    if (!project) throw new Error('dev engine không có project');
    await engine.call('settings.update', { ui: { selectedProjectId: project.id } });
    renderWithEngine(<Connected id={DONE.id} />, { engine });
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Chạy lại' }));
    await screen.findByRole('dialog');
    await waitFor(() => expect(engine.calls.some((c) => c.name === 'workflow.preview')).toBe(true));
    await settle();
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Project' }).value).toBe('');
    expect(engine.calls.filter((c) => c.name === 'workflow.list').map((c) => c.input)).toEqual([{}]);
  });

  it.each([
    ['workflow: Chạy lại', DONE, 'Chạy lại'],
    ['chat: Chạy workflow…', fakeSession({ chat: true, state: 'waiting', waitingFor: 'input' }), 'Chạy workflow…'],
  ])('F03 R1, F16 R12: cửa sổ phụ — %s mở được hộp thoại', async (_n, s, name) => {
    const engine = createDevEngine();
    engine.handle('session.get', () => s);
    registerFakeTranscript(engine, new Map([[s.id, []]]));
    render(<App engine={engine} i18n={createI18n('vi')} queryClient={createQueryClient()} windowMode={{ kind: 'session', sessionId: s.id }} />);
    await userEvent.setup().click(await screen.findByRole('button', { name }, { timeout: 5000 }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(btn('Mở trong cửa sổ mới')).toBeNull();
  });

  it('F16 R12: cửa sổ phụ — session tạo từ Chạy lại mở ở cửa sổ chính, cửa sổ này giữ session của nó', async () => {
    const focused: unknown[] = [];
    const g = globalThis as { aidev?: unknown };
    g.aidev = { window: { focusMain: (x: unknown) => void focused.push(x), onNavigate: () => () => {}, openSession: () => {} } };
    try {
      const engine = createDevEngine();
      const mine = { ...DONE, projectId: FAKE_PROJECT_IDS.webShop };
      engine.handle('session.get', () => mine);
      const created = fakeSession({ n: 9 });
      engine.handle('session.create', () => ({ session: created }));
      registerFakeTranscript(engine, new Map([[DONE.id, []]]));
      render(<App engine={engine} i18n={createI18n('vi')} queryClient={createQueryClient()} windowMode={{ kind: 'session', sessionId: DONE.id }} />);
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'Chạy lại' }, { timeout: 5000 }));
      // Có bridge mà vẫn là cửa sổ phụ: không có nút mở cửa sổ mới.
      expect(btn('Mở trong cửa sổ mới')).toBeNull();
      const start = within(await screen.findByRole('dialog')).getByRole('button', { name: /Bắt đầu/ });
      await waitFor(() => expect(start.getAttribute('aria-disabled')).not.toBe('true'));
      await user.click(start);
      await waitFor(() => expect(focused).toEqual([{ screen: 'sessions', location: created.id }]));
      expect(screen.getByRole('heading', { name: DONE.title })).toBeTruthy();
    } finally {
      delete g.aidev;
    }
  });
});
