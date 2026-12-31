// T-12-72, T-12-76: lỗi lúc vẽ của renderer vào log của main; nút "Tải lại cửa sổ" nhờ main tải lại.
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installRenderErrors, MAX_RENDER_ERRORS, RELOAD_AGAIN_MS } from '../src/main/render-errors.ts';
import { IPC } from '../src/shared/ipc.ts';

function setup() {
  const ipc = new EventEmitter();
  const log = vi.fn();
  const askReload = vi.fn(() => Promise.resolve(false));
  const quitting = vi.fn(() => false);
  const errors = installRenderErrors({ ipcMain: ipc as never, log, askReload, quitting });
  const page = (id: number) => ({ id, reload: vi.fn() });
  const send = (channel: string, sender: object, report?: unknown, url = 'aidev://app/index.html') => ipc.emit(channel, { sender, senderFrame: { url } }, report);
  return { askReload, errors, log, page, quitting, send };
}

const report = { area: 'main', name: 'TypeError', message: 'hỏng', stack: 'at Row', componentStack: 'at Row\nat Table' };

describe('T-12-72 — lỗi lúc vẽ vào log của main', () => {
  it('ghi vùng, câu lỗi và vị trí; bỏ trường lạ', () => {
    const { log, page, send } = setup();
    send(IPC.renderError, page(3), { ...report, extra: 'x' });
    expect(log.mock.calls).toEqual([['ui:render-error', { window: 3, ...report }]]);
  });

  it('INV-08: khoá trong mọi trường bị che, kể cả khoá nằm vắt qua chỗ cắt', () => {
    const { log, page, send } = setup();
    const key = `ghp_${'a1B2'.repeat(9)}`;
    const pad = 'x '.repeat(490);
    send(IPC.renderError, page(1), { ...report, message: `${pad}${key}`, stack: key, componentStack: key });
    const line = JSON.stringify(log.mock.calls);
    expect(line).not.toContain('ghp_');
    expect(line).toContain('ui:render-error');
  });

  it('trường quá dài bị cắt', () => {
    const { log, page, send } = setup();
    send(IPC.renderError, page(1), { ...report, message: 'lỗi '.repeat(9000) });
    expect((log.mock.calls[0]?.[1] as { message: string }).message).toHaveLength(1000);
  });

  it('một cửa sổ báo quá nhiều thì thôi ghi; cửa sổ khác vẫn ghi', () => {
    const { log, page, send } = setup();
    const a = page(1);
    for (let i = 0; i < MAX_RENDER_ERRORS + 5; i += 1) send(IPC.renderError, a, report);
    expect(log).toHaveBeenCalledTimes(MAX_RENDER_ERRORS);
    send(IPC.renderError, page(2), report);
    expect(log).toHaveBeenCalledTimes(MAX_RENDER_ERRORS + 1);
  });

  it('sender lạ hoặc sai dạng: không ghi nội dung, không tải lại', () => {
    const { log, page, send } = setup();
    const w = page(1);
    send(IPC.renderError, w, report, 'https://evil.example/');
    for (const bad of [null, 'x', {}, { ...report, stack: 1 }]) send(IPC.renderError, w, bad);
    send(IPC.reload, w, undefined, 'https://evil.example/');
    expect(new Set(log.mock.calls.map(([event]) => event as string))).toEqual(new Set(['bridge:untrusted-sender', 'ui:render-error-invalid']));
    expect(w.reload).not.toHaveBeenCalled();
  });

  it('tải lại đúng cửa sổ đã gửi', () => {
    const { page, send } = setup();
    const [a, b] = [page(1), page(2)];
    send(IPC.reload, a);
    expect([a.reload.mock.calls.length, b.reload.mock.calls.length]).toEqual([1, 0]);
  });
});

/** Một cửa sổ được theo dõi, kèm cửa sổ giả của Electron. */
function watched() {
  const base = setup();
  const { errors } = base;
  const page = Object.assign(new EventEmitter(), { id: 1, reload: vi.fn(), isDestroyed: () => false });
  const win = Object.assign(new EventEmitter(), { webContents: page });
  errors.watch(win as never);
  const settle = () => vi.advanceTimersByTimeAsync(1);
  const loaded = () => page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  const crash = async () => (page.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 }), settle());
  return { ...base, crash, loaded, page, settle, win };
}

describe('T-12-72 — trang trắng khi cửa sổ đang ẩn ở khay', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('trang trắng lúc đang ẩn: chờ tới lúc mở lại mới tải lại, đúng một lần', async () => {
    const { loaded, page, send, settle, win } = watched();
    win.emit('hide');
    send(IPC.renderError, page, { ...report, area: 'blank' });
    await settle();
    expect(page.reload).not.toHaveBeenCalled();
    win.emit('show');
    expect(page.reload).toHaveBeenCalledTimes(1);
    loaded();
    win.emit('hide');
    win.emit('show');
    expect(page.reload).toHaveBeenCalledTimes(1);
  });

  it.each(['main', 'window'])('còn khung báo lỗi (%s): không tự tải lại, kể cả khi mở lại; bản nháp trong trang còn nguyên', async (area) => {
    const { page, send, settle, win } = watched();
    send(IPC.renderError, page, { ...report, area });
    await settle();
    win.emit('hide');
    win.emit('show');
    expect(page.reload).not.toHaveBeenCalled();
  });

  it('cửa sổ sống lâu: nạp lại trang thì được ghi lỗi tiếp', () => {
    const { loaded, log, page, send } = watched();
    for (let i = 0; i < MAX_RENDER_ERRORS + 5; i += 1) send(IPC.renderError, page, report);
    loaded();
    send(IPC.renderError, page, report);
    expect(log).toHaveBeenCalledTimes(MAX_RENDER_ERRORS + 1);
  });
});

describe('T-12-76 — trang trắng khi cửa sổ đang mở', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('tiến trình giao diện chết: ghi lý do rồi tự tải lại, không hỏi', async () => {
    const { askReload, crash, log, page } = watched();
    await crash();
    expect(page.reload).toHaveBeenCalledTimes(1);
    expect(askReload).not.toHaveBeenCalled();
    expect(log.mock.calls).toEqual([['ui:process-gone', { window: 1, reason: 'crashed', exitCode: 1 }], ['ui:reload', { window: 1, why: 'blank' }]]);
  });

  it('lỗi ở lớp ngoài cùng, báo nhiều lần: tải lại đúng một lần', async () => {
    const { page, send, settle } = watched();
    for (let i = 0; i < 3; i += 1) send(IPC.renderError, page, { ...report, area: 'blank' });
    await settle();
    expect(page.reload).toHaveBeenCalledTimes(1);
  });

  it('tải lại xong lại trắng ngay: hỏi, không tự lặp; chọn tải lại thì tải, để sau thì thôi', async () => {
    const { askReload, crash, loaded, page, win } = watched();
    await crash();
    loaded();
    await crash();
    expect([page.reload.mock.calls.length, askReload.mock.calls]).toEqual([1, [[win]]]);
    askReload.mockResolvedValueOnce(true);
    loaded();
    await crash();
    expect([page.reload.mock.calls.length, askReload.mock.calls.length]).toEqual([2, 2]);
  });

  it('người dùng để hộp hỏi mở lâu rồi mới chọn tải lại, trang lại trắng ngay: hỏi nữa, không tự lặp', async () => {
    const { askReload, crash, loaded, page, settle } = watched();
    await crash();
    loaded();
    let answer: (yes: boolean) => void = () => undefined;
    askReload.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    await crash();
    await vi.advanceTimersByTimeAsync(2 * RELOAD_AGAIN_MS);
    answer(true);
    await settle();
    expect(page.reload).toHaveBeenCalledTimes(2);
    loaded();
    await crash();
    expect([page.reload.mock.calls.length, askReload.mock.calls.length]).toEqual([2, 2]);
  });

  it('người dùng bấm "Tải lại cửa sổ" ở khung báo lỗi mà trang trắng ngay: app tự cứu một lần, trắng nữa thì hỏi', async () => {
    const { askReload, crash, loaded, page, send } = watched();
    send(IPC.reload, page);
    loaded();
    await crash();
    expect([page.reload.mock.calls.length, askReload.mock.calls.length]).toEqual([2, 0]);
    loaded();
    await crash();
    expect([page.reload.mock.calls.length, askReload.mock.calls.length]).toEqual([2, 1]);
  });

  it('chạy yên đủ lâu rồi mới trắng: tự tải lại như lần đầu', async () => {
    const { askReload, crash, loaded, page } = watched();
    await crash();
    loaded();
    await vi.advanceTimersByTimeAsync(RELOAD_AGAIN_MS);
    await crash();
    expect([page.reload.mock.calls.length, askReload.mock.calls.length]).toEqual([2, 0]);
  });

  it('đang hỏi mà trang đã được nạp lại bằng cách khác: không tải lại nữa', async () => {
    const { askReload, crash, loaded, page } = watched();
    let answer: (yes: boolean) => void = () => undefined;
    askReload.mockImplementation(() => new Promise((r) => (answer = r)));
    await crash();
    loaded();
    await crash();
    loaded();
    answer(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(page.reload).toHaveBeenCalledTimes(1);
  });

  it('app đang thoát: không tải lại, không hỏi', async () => {
    const { askReload, crash, page, quitting } = watched();
    quitting.mockReturnValue(true);
    await crash();
    expect([page.reload.mock.calls.length, askReload.mock.calls.length]).toEqual([0, 0]);
  });
});
