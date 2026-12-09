import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { mainLogFile, resolveHome } from '../src/main/home.ts';
import { createLog } from '../src/main/log.ts';
import { findMainLog, parseLogEvents, readLogEvents, verdict } from '../scripts/smoke-log.ts';
import type { LogEvent } from '../scripts/smoke-log.ts';

describe('01 §5.1 — AIDEV_HOME', () => {
  it('mặc định là userData của Electron, không đổi userData', () => {
    expect(resolveHome({}, 'C:\\Users\\a\\AppData\\Roaming\\aidev')).toEqual({
      aidevHome: 'C:\\Users\\a\\AppData\\Roaming\\aidev',
      userDataOverride: null,
    });
    expect(resolveHome({ AIDEV_HOME: '  ' }, 'U').userDataOverride).toBeNull();
  });

  it('có AIDEV_HOME (khoảng trắng, tương đối) → resolve tuyệt đối, userData = <AIDEV_HOME>/electron', () => {
    const r = resolveHome({ AIDEV_HOME: 'dữ liệu aidev' }, 'U');
    expect(r.aidevHome).toBe(path.resolve('dữ liệu aidev'));
    expect(r.userDataOverride).toBe(path.join(path.resolve('dữ liệu aidev'), 'electron'));
  });

  it('log main: <AIDEV_HOME>/logs/main-YYYYMMDD.log', () => {
    expect(mainLogFile('D:\\h', new Date(2026, 0, 5))).toBe(path.join('D:\\h', 'logs', 'main-20260105.log'));
  });
});

describe('ADR-008 — log JSON + smoke bản phát hành', () => {
  it('createLog ghi mỗi dòng một JSON, smoke đọc lại được', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev log '));
    const file = mainLogFile(home);
    let now = 100;
    const log = createLog(file, 100, () => now);
    log('app:ready', { isPackaged: true, e2e: false });
    now = 150;
    log('engine:pong', { ms: 3 });
    expect(findMainLog(home)).toBe(file);
    expect(readLogEvents(file)).toEqual([
      { t: 0, event: 'app:ready', data: { isPackaged: true, e2e: false } },
      { t: 50, event: 'engine:pong', data: { ms: 3 } },
    ]);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('bỏ qua dòng ghi dở; chưa có thư mục log → null', () => {
    expect(parseLogEvents('{"t":1,"event":"a","data":{}}\n{"t":2,"ev')).toHaveLength(1);
    expect(findMainLog(path.join(os.tmpdir(), 'khong-co-aidev-home'))).toBeNull();
  });

  const ev = (event: string, data: Record<string, unknown> = {}): LogEvent => ({ t: 0, event, data });
  const OK = [
    ev('app:ready', { isPackaged: true, e2e: false }),
    ev('engine:ready', { startupMs: 200 }),
    ev('engine:pong', { ms: 5 }),
    ev('window:ready-to-show'),
  ];

  it('pass khi bản phát hành có engine ready + pong + cửa sổ hiện', () => {
    expect(verdict(OK).status).toBe('pass');
    expect(verdict(OK.slice(0, 3)).status).toBe('pending');
    expect(verdict([]).status).toBe('pending');
  });

  it('fail khi chạy nhầm bản E2E, chưa đóng gói, engine lỗi / thoát, hoặc trang không nạp được', () => {
    expect(verdict([ev('app:ready', { isPackaged: true, e2e: true })]).status).toBe('fail');
    expect(verdict([ev('app:ready', { isPackaged: false, e2e: false })]).status).toBe('fail');
    expect(verdict([...OK, ev('engine:exit', { code: 1 })]).status).toBe('fail');
    expect(verdict([ev('engine:error', { message: 'x' })]).status).toBe('fail');
    expect(verdict([ev('engine:fatal', { code: 'store_schema_too_new', message: 'x' })]).status).toBe('fail');
    expect(verdict([ev('window:did-fail-load', { code: -6 })]).status).toBe('fail');
  });
});
