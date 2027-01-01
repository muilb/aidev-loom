// T-16-35: preload báo main ở MỌI lượt nghe (main phát lại trạng thái mới nhất của topic trạng thái), chỉ huỷ khi lượt cuối bỏ.
import { ipcRenderer } from 'electron';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { IPC } from '../src/shared/ipc.ts';

const el = vi.hoisted(() => ({
  sent: [] as unknown[][],
  on: new Map<string, (...args: unknown[]) => void>(),
  api: null as {
    subscribe(topic: string, cb: (events: unknown[]) => void): () => void;
    window: { openProject(id: unknown): void; reportDrafts(n: unknown, by?: unknown): void; projectDrafts(id: string): Promise<unknown>; reportRendered(): void; reportRenderError(r: unknown): void; reload(): void; onNavigate(cb: (t: unknown) => void): () => void; onChanged(cb: (k: unknown) => void): () => void };
    engine: { state(): Promise<unknown>; onState(cb: (c: unknown) => void): () => void; restart(): Promise<unknown> };
  } | null,
}));
vi.mock('electron', () => ({
  ipcRenderer: {
    on: (ch: string, l: () => void) => void el.on.set(ch, l),
    send: (...a: unknown[]) => void el.sent.push(a),
    invoke: vi.fn(async (ch: string) => (ch === IPC.engineRestart ? { ok: false, error: { code: 'unsupported', message: 'x' } } : { ok: true, output: { state: 'ready', generation: 1 } })),
  },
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
    w?.reportDrafts(2, { p1: 1 });
    w?.reportDrafts('2', {});
    expect(el.sent).toEqual([[IPC.openProject, 'p1'], [IPC.drafts, 2, { p1: 1 }]]);
    void w?.projectDrafts('p1');
    expect(vi.mocked(ipcRenderer.invoke)).toHaveBeenLastCalledWith(IPC.projectDrafts, 'p1');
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

it('T-16-71: báo đã vẽ xong, không kèm dữ liệu', () => {
  el.api?.window.reportRendered();
  expect(el.sent).toEqual([[IPC.rendered]]);
});

it('T-12-72: lỗi lúc vẽ và lệnh tải lại đi hai kênh riêng', () => {
  el.api?.window.reportRenderError({ area: 'main' });
  el.api?.window.reload();
  expect(el.sent).toEqual([[IPC.renderError, { area: 'main' }], [IPC.reload]]);
});

describe('T-04-35 — kết nối engine qua preload (01 §4, F16 R29)', () => {
  it('AC-16-26: state / restart đi qua invoke (lỗi → ném { error }); onState nghe kênh riêng, listener lỗi không chặn listener khác', async () => {
    const e = el.api?.engine;
    await expect(e?.state()).resolves.toEqual({ state: 'ready', generation: 1 });
    await expect(e?.restart()).rejects.toEqual({ error: { code: 'unsupported', message: 'x' } });
    const got: unknown[] = [];
    e?.onState(() => {
      throw new Error('hỏng');
    });
    const off = e?.onState((c) => got.push(c));
    const down = { state: 'down', generation: 1, cause: 'exited', restarting: true };
    el.on.get(IPC.engineState)?.({}, down);
    off?.();
    el.on.get(IPC.engineState)?.({}, { state: 'ready', generation: 2 });
    expect(got).toEqual([down]);
  });
});
