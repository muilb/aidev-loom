// T-16-71: các mốc lúc mở app trong log của main, và bảng đọc nhanh.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { launchesIn, newestLog, startupTable } from '../scripts/startup-times.ts';
import { markGpu, markWindow } from '../src/main/startup-marks.ts';
import { IPC } from '../src/shared/ipc.ts';

describe('mốc trong log', () => {
  it('cửa sổ chính: mỗi mốc ghi một lần, chỉ có tên; tải lại trang, cửa sổ khác và trang lạ không ghi', () => {
    const [page, ipc, log] = [new EventEmitter(), new EventEmitter(), vi.fn()];
    markWindow({ webContents: page } as never, ipc as never, log);
    const rendered = (sender: object, url = 'aidev://app/index.html') => ipc.emit(IPC.rendered, { sender, senderFrame: { url } });
    rendered({});
    rendered(page, 'https://evil.example/');
    expect(log).not.toHaveBeenCalled();
    for (let i = 0; i < 2; i += 1) {
      for (const e of ['did-navigate', 'dom-ready', 'did-finish-load']) page.emit(e);
      rendered(page);
    }
    expect(log.mock.calls).toEqual([['window:navigate'], ['window:dom-ready'], ['window:loaded'], ['ui:rendered']]);
  });

  it('tiến trình đồ hoạ: lên thì ghi một lần, chết thì ghi mỗi lần; tiến trình khác chết không ghi', () => {
    const [app, log] = [new EventEmitter(), vi.fn()];
    markGpu(app as never, log);
    app.emit('child-process-gone', {}, { type: 'Utility' });
    app.emit('child-process-gone', {}, { type: 'GPU' });
    app.emit('gpu-info-update');
    app.emit('gpu-info-update');
    app.emit('child-process-gone', {}, { type: 'GPU' });
    expect(log.mock.calls).toEqual([['gpu:gone'], ['gpu:ready'], ['gpu:gone']]);
  });
});

describe('scripts/startup-times.ts', () => {
  const ev = (t: number, event: string) => ({ t, event, data: {} });

  it('hai thư mục dữ liệu đều có log → lấy file vừa ghi; không có thì trả null', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev moc '));
    const [a, b] = [path.join(root, 'a'), path.join(root, 'b')];
    expect(newestLog([a, b])).toBeNull();
    for (const [home, day, at] of [[a, '20261231', 1000], [b, '20261230', 2000]] as const) {
      fs.mkdirSync(path.join(home, 'logs'), { recursive: true });
      fs.writeFileSync(path.join(home, 'logs', `main-${day}.log`), '');
      fs.utimesSync(path.join(home, 'logs', `main-${day}.log`), at, at);
    }
    expect(newestLog([a, b])).toBe(path.join(b, 'logs', 'main-20261230.log'));
    fs.rmSync(root, { recursive: true });
  });

  it('mỗi lần mở một cột, lấy lần ghi đầu của từng mốc; bấm mở thêm lúc app đang chạy không thành lần mở mới', () => {
    const launches = launchesIn([
      ev(30, 'app:ready'), ev(60, 'window:create'), ev(31_000, 'window:navigate'), ev(5, 'app:already-running'), ev(31_200, 'window:ready-to-show'), ev(90_000, 'gpu:gone'), ev(95_000, 'gpu:gone'),
      ev(20, 'app:os-key'), ev(25, 'app:ready'), ev(1700, 'ui:rendered'),
    ]);
    expect(launches.map((l) => Object.fromEntries(l))).toEqual([
      { 'app:ready': 30, 'window:create': 60, 'window:navigate': 31_000, 'window:ready-to-show': 31_200, 'gpu:gone': 90_000 }, { 'app:ready': 25, 'ui:rendered': 1700 },
    ]);
    const rows = startupTable(launches).split('\n').map((r) => r.trim().split(/\s{2,}/));
    expect(rows[0]?.slice(1)).toEqual(['lần 1', 'lần 2']);
    expect(rows.find((r) => r[0] === 'window:navigate')).toEqual(['window:navigate', '31000', '-']);
    expect(rows.find((r) => r[0] === 'ui:rendered')).toEqual(['ui:rendered', '-', '1700']);
  });
});
