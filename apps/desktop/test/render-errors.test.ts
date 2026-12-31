// T-12-72: lỗi lúc vẽ của renderer vào log của main; nút "Tải lại cửa sổ" nhờ main tải lại.
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { installRenderErrors, MAX_RENDER_ERRORS } from '../src/main/render-errors.ts';
import { IPC } from '../src/shared/ipc.ts';

function setup() {
  const ipc = new EventEmitter();
  const log = vi.fn();
  const errors = installRenderErrors(ipc as never, log);
  const page = (id: number) => ({ id, reload: vi.fn() });
  const send = (channel: string, sender: object, report?: unknown, url = 'aidev://app/index.html') => ipc.emit(channel, { sender, senderFrame: { url } }, report);
  return { errors, log, page, send };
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

describe('T-12-72 — trang trắng, đóng xuống khay rồi mở lại', () => {
  function tray() {
    const { errors, log, send } = setup();
    const page = Object.assign(new EventEmitter(), { id: 1, reload: vi.fn(), isDestroyed: () => false });
    const win = Object.assign(new EventEmitter(), { webContents: page });
    errors.watch(win as never);
    const reopen = () => (win.emit('hide'), win.emit('show'), page.reload.mock.calls.length);
    return { log, page, reopen, send, win };
  }

  it('trang trắng hẳn: mở lại thì tải lại đúng một lần; trang mới không bị tải lại nữa', () => {
    const { page, reopen, send, win } = tray();
    expect(reopen()).toBe(0);
    send(IPC.renderError, page, { ...report, area: 'blank' });
    // Chỉ đưa lên trước, chưa từng ẩn: không tự tải lại.
    win.emit('show');
    expect(page.reload).not.toHaveBeenCalled();
    expect(reopen()).toBe(1);
    page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    expect(reopen()).toBe(1);
  });

  it.each(['main', 'window'])('còn khung báo lỗi (%s): mở lại không tải lại, bản nháp trong trang còn nguyên', (area) => {
    const { page, reopen, send } = tray();
    send(IPC.renderError, page, { ...report, area });
    expect(reopen()).toBe(0);
  });

  it('tiến trình giao diện chết: ghi lý do vào log, mở lại thì tải lại', () => {
    const { log, page, reopen } = tray();
    page.emit('render-process-gone', {}, { reason: 'oom', exitCode: -5 });
    expect(log.mock.calls).toEqual([['ui:process-gone', { window: 1, reason: 'oom', exitCode: -5 }]]);
    expect(reopen()).toBe(1);
  });

  it('cửa sổ sống lâu: nạp lại trang thì được ghi lỗi tiếp', () => {
    const { log, page, send } = tray();
    for (let i = 0; i < MAX_RENDER_ERRORS + 5; i += 1) send(IPC.renderError, page, report);
    page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    send(IPC.renderError, page, report);
    expect(log).toHaveBeenCalledTimes(MAX_RENDER_ERRORS + 1);
  });
});
