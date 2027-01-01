// Mọi chỗ main ghi câu lỗi vào log đều qua bộ lọc che khoá: nơi gọi lọc trước, `createLog` ghi nguyên văn.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { pingEngine } from '../src/main/engine-ping.ts';
import { createLifecycle, type LifecycleDeps } from '../src/main/lifecycle.ts';
import { errorText } from '../src/main/log.ts';

// Khoá giả dựng lúc chạy để secret-scan không báo nhầm.
const KEY = `ghp_${'a1B2'.repeat(9)}`;
const leak = () => Promise.reject(new Error(`gọi với ${KEY} thì hỏng`));
const MASKED = 'gọi với [REDACTED] thì hỏng';
const MAIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'main');

function lifecycle(o: Partial<LifecycleDeps>) {
  const log = vi.fn();
  const deps: LifecycleDeps = {
    closeAction: async () => 'quit', activeSessions: async () => [], pause: async () => undefined, showWaiting: async () => 'closed', confirmQuit: async () => 'cancel',
    drafts: () => 0, confirmDiscard: async () => true, hideToTray: () => {}, quit: () => {}, log, ...o,
  };
  return { log, lc: createLifecycle(deps) };
}

describe('INV-12: log của main', () => {
  it('errorText: lấy câu lỗi, che khoá; giá trị ném ra không phải Error cũng che', () => {
    expect([errorText(new Error(`x ${KEY}`)), errorText(`y ${KEY}`)]).toEqual(['x [REDACTED]', 'y [REDACTED]']);
  });

  it('engine:error lúc kiểm engine; engine tốt thì ghi engine:pong', async () => {
    const log = vi.fn();
    await pingEngine({ ready: leak(), call: vi.fn() }, log);
    await pingEngine({ ready: Promise.resolve(), call: vi.fn(leak) }, log);
    expect(log.mock.calls).toEqual([['engine:error', { message: MASKED }], ['engine:error', { message: MASKED }]]);
    log.mockClear();
    await pingEngine({ ready: Promise.resolve(), call: vi.fn(async () => ({}) as never) }, log);
    expect(log.mock.calls).toEqual([['engine:pong', { ms: expect.any(Number) }]]);
  });

  it('lifecycle:error lúc đóng cửa sổ và lúc tạm dừng session', async () => {
    const closing = lifecycle({ closeAction: async () => 'tray', hideToTray: () => { throw new Error(`gọi với ${KEY} thì hỏng`); } });
    closing.lc.onSlots([{ type: 'slots', running: 1, queued: 0, maxParallel: 4, providers: [] }]);
    closing.lc.onMainWindowClose();
    await vi.waitFor(() => expect(closing.log).toHaveBeenCalledWith('lifecycle:error', { message: MASKED }));

    const pausing = lifecycle({ confirmQuit: async () => 'pause_then_quit', activeSessions: async () => [{ id: 'A', title: 'A', state: 'running' }], pause: leak });
    pausing.lc.onSlots([{ type: 'slots', running: 1, queued: 0, maxParallel: 4, providers: [] }]);
    await pausing.lc.requestQuit();
    expect(pausing.log).toHaveBeenCalledWith('lifecycle:error', { what: 'pause', message: MASKED });
  });

  it('không file nào trong main tự lấy câu lỗi để ghi: trường `message` của log chỉ là `errorText`, `redactSecrets` hoặc tên lỗi', () => {
    const files = fs.readdirSync(MAIN).filter((f) => f.endsWith('.ts'));
    const calls = files.flatMap((f) => [...fs.readFileSync(path.join(MAIN, f), 'utf8').matchAll(/\blog\(\s*'[^']+',\s*\{[^\n]*?\bmessage: ([^\n]*)/g)].map((m) => `${f}: ${m[1]}`));
    expect(calls.length).toBeGreaterThanOrEqual(10);
    expect(calls.filter((c) => !/: (?:errorText\(|redactSecrets\(|err instanceof Error \? err\.name :)/.test(c))).toEqual([]);
  });
});
