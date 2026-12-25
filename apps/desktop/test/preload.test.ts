// T-16-35: preload báo main ở MỌI lượt nghe (main phát lại trạng thái mới nhất của topic trạng thái), chỉ huỷ khi lượt cuối bỏ.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { IPC } from '../src/shared/ipc.ts';

const el = vi.hoisted(() => ({
  sent: [] as unknown[][],
  on: new Map<string, (...args: unknown[]) => void>(),
  api: null as {
    subscribe(topic: string, cb: (events: unknown[]) => void): () => void;
    window: { openProject(id: unknown): void; onNavigate(cb: (t: unknown) => void): () => void; onChanged(cb: (k: unknown) => void): () => void };
  } | null,
}));
vi.mock('electron', () => ({
  ipcRenderer: { on: (ch: string, l: () => void) => void el.on.set(ch, l), send: (...a: unknown[]) => void el.sent.push(a), invoke: vi.fn() },
  contextBridge: { exposeInMainWorld: (_name: string, api: never) => void (el.api = api) },
}));

beforeAll(() => import('../src/preload/index.ts'));
beforeEach(() => void (el.sent.length = 0));

describe('T-16-35 — preload subscribe', () => {
  it('component gắn sau cũng báo main; push tới mọi lượt nghe; huỷ một lần ở lượt cuối', () => {
    const got: string[] = [];
    const offA = el.api?.subscribe('approvals', () => got.push('a'));
    const offB = el.api?.subscribe('approvals', () => got.push('b'));
    expect(el.sent).toEqual([[IPC.subscribe, 'approvals'], [IPC.subscribe, 'approvals']]);
    el.on.get(IPC.push)?.({}, 'approvals', [{ pending: 1 }]);
    expect(got).toEqual(['a', 'b']);
    offA?.();
    offA?.();
    expect(el.sent).toHaveLength(2);
    offB?.();
    expect(el.sent.at(-1)).toEqual([IPC.unsubscribe, 'approvals']);
    expect(el.sent).toHaveLength(3);
  });
});

describe('T-16-40 — cửa sổ project qua preload (F16 R23, R25)', () => {
  it('openProject gửi id; onChanged và onNavigate là hai kênh riêng, lỗi của một listener không chặn listener khác, huỷ được', () => {
    const w = el.api?.window;
    w?.openProject('p1');
    w?.openProject(42);
    expect(el.sent).toEqual([[IPC.openProject, 'p1']]);
    const got: unknown[] = [];
    w?.onChanged(() => {
      throw new Error('hỏng');
    });
    const off = w?.onChanged((k) => got.push(k));
    w?.onNavigate((t) => got.push(t));
    el.on.get(IPC.changed)?.({}, 'settings');
    el.on.get(IPC.navigate)?.({}, { screen: 'audit' });
    off?.();
    el.on.get(IPC.changed)?.({}, 'projects');
    expect(got).toEqual(['settings', { screen: 'audit' }]);
  });
});
