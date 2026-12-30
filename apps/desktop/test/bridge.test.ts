// T-16-02: bridge main — gộp subscribe theo topic cho mọi cửa sổ trên một kết nối engine (NFR-03), chuyển lỗi
// API thành dữ liệu qua IPC, chỉ nhận IPC từ renderer của app.
import { ApiFailure, type EngineApi, type Topic, apiError } from '@aidev/contracts';
import { describe, expect, it, vi } from 'vitest';
import {
  type PushSink, createSubscriptionHub, handleCall, installBridge, isTrustedSender, toWireError,
} from '../src/main/bridge.ts';
import type { EngineState } from '../src/main/engine-link.ts';
import { IPC } from '../src/shared/ipc.ts';
import { readyConnection } from './fake-connection.ts';

const A = 'session:01J0000000000000000000000A' as Topic;
const B = 'session:01J0000000000000000000000B' as Topic;

/** Engine giả: đếm subscribe / unsubscribe, cho phép phát push vào topic. */
function fakeEngine() {
  const listeners = new Map<string, Set<(events: unknown[]) => void>>();
  const log: string[] = [];
  const engine: Pick<EngineApi, 'subscribe'> = {
    subscribe(topic, cb) {
      log.push(`+${topic}`);
      let set = listeners.get(topic);
      if (!set) listeners.set(topic, (set = new Set()));
      const l = cb as (events: unknown[]) => void;
      set.add(l);
      return () => {
        log.push(`-${topic}`);
        set.delete(l);
      };
    },
  };
  const emit = (topic: string, events: unknown[]) => listeners.get(topic)?.forEach((l) => l(events));
  return { engine, log, emit };
}

function sink(id: number): PushSink & { got: [string, unknown[]][] } {
  const got: [string, unknown[]][] = [];
  return { id, got, send: (topic, events) => void got.push([topic, events]) };
}

describe('NFR-03 — SubscriptionHub: một lượt đăng ký mỗi topic trên kết nối engine', () => {
  it('NFR-03: hai cửa sổ nghe cùng topic → engine chỉ thấy một subscribe; push phát cho cả hai', () => {
    const f = fakeEngine();
    const hub = createSubscriptionHub(f.engine);
    const w1 = sink(1);
    const w2 = sink(2);
    hub.add(w1, A);
    hub.add(w2, A);
    hub.add(w1, A); // lặp lại không đổi gì
    hub.add(w2, B);
    expect(f.log).toEqual([`+${A}`, `+${B}`]);
    expect(hub.stats()).toEqual({ engineTopics: 2, windowSubscriptions: 3 });
    f.emit(A, [{ n: 1 }]);
    expect(w1.got).toEqual([[A, [{ n: 1 }]]]);
    expect(w2.got).toEqual([[A, [{ n: 1 }]]]);
  });

  it('NFR-03: huỷ với engine chỉ khi cửa sổ cuối thôi nghe; removeAll khi cửa sổ đóng', () => {
    const f = fakeEngine();
    const hub = createSubscriptionHub(f.engine);
    hub.add(sink(1), A);
    hub.add(sink(2), A);
    hub.add(sink(2), B);
    hub.remove(1, A);
    expect(f.log).toEqual([`+${A}`, `+${B}`]);
    hub.remove(1, A); // đã bỏ rồi: không huỷ lần nữa
    hub.removeAll(2);
    expect(f.log).toEqual([`+${A}`, `+${B}`, `-${A}`, `-${B}`]);
    expect(hub.stats()).toEqual({ engineTopics: 0, windowSubscriptions: 0 });
  });

  it('NFR-03: một cửa sổ lỗi khi nhận push không chặn cửa sổ khác', () => {
    const f = fakeEngine();
    const onError = vi.fn();
    const hub = createSubscriptionHub(f.engine, onError);
    const ok = sink(2);
    hub.add({ id: 1, send: () => { throw new Error('đã đóng'); } }, A);
    hub.add(ok, A);
    f.emit(A, [1]);
    expect(ok.got).toHaveLength(1);
    expect(onError).toHaveBeenCalledOnce();
  });

  it.each(['slots', 'approvals'] as const)('T-16-35: cửa sổ vào sau nhận ngay event mới nhất của topic trạng thái %s', (topic) => {
    const f = fakeEngine();
    const hub = createSubscriptionHub(f.engine);
    const main = sink(-1);
    const late = sink(1);
    hub.add(main, topic);
    f.emit(topic, [{ n: 1 }, { n: 2 }]);
    f.emit(topic, [{ n: 3 }, { n: 4 }]);
    hub.add(late, topic);
    expect(late.got).toEqual([[topic, [{ n: 4 }]]]);
    expect(main.got).toHaveLength(2); // cửa sổ khác không nhận lại
    hub.add(late, topic); // component thứ hai của cùng cửa sổ
    expect(late.got).toHaveLength(2);
    expect(f.log).toEqual([`+${topic}`]);
    f.emit(topic, [{ n: 5 }]);
    expect(late.got.at(-1)).toEqual([topic, [{ n: 5 }]]);
    expect(late.got).toHaveLength(3);
  });

  it('T-16-35: chưa có push nào → không phát lại gì', () => {
    const f = fakeEngine();
    const hub = createSubscriptionHub(f.engine);
    const w = sink(1);
    hub.add(w, 'approvals');
    hub.add(w, 'approvals');
    expect(w.got).toEqual([]);
  });

  it.each(['sessions', 'audit', A] as Topic[])('T-16-35: topic dòng sự kiện %s không phát lại', (topic) => {
    const f = fakeEngine();
    const hub = createSubscriptionHub(f.engine);
    hub.add(sink(-1), topic);
    f.emit(topic, [{ n: 1 }]);
    const late = sink(1);
    hub.add(late, topic);
    expect(late.got).toEqual([]);
  });

  it('T-16-35: mọi cửa sổ thôi nghe topic trạng thái → vẫn giữ và cập nhật bản mới nhất', () => {
    const f = fakeEngine();
    const hub = createSubscriptionHub(f.engine);
    hub.add(sink(1), 'approvals');
    f.emit('approvals', [{ pending: 1 }]);
    hub.remove(1, 'approvals');
    f.emit('approvals', [{ pending: 2 }]);
    const again = sink(1);
    hub.add(again, 'approvals');
    expect(again.got).toEqual([['approvals', [{ pending: 2 }]]]);
  });

  it('T-16-35: engine đã dừng → không phát lại số cũ; engine mới đẩy trạng thái → thay số cũ', () => {
    const f = fakeEngine();
    let live = true;
    const hub = createSubscriptionHub(f.engine, undefined, () => live);
    hub.add(sink(-1), 'approvals');
    f.emit('approvals', [{ pending: 3 }]);
    live = false;
    const w = sink(1);
    hub.add(w, 'approvals');
    expect(w.got).toEqual([]);
    live = true;
    f.emit('approvals', [{ pending: 0 }]);
    hub.add(w, 'approvals');
    expect(w.got).toEqual([['approvals', [{ pending: 0 }]], ['approvals', [{ pending: 0 }]]]);
  });

  it('T-16-35: phát lại lỗi (cửa sổ vừa đóng) → báo onError, không ném', () => {
    const f = fakeEngine();
    const onError = vi.fn();
    const hub = createSubscriptionHub(f.engine, onError);
    hub.add(sink(-1), 'slots');
    f.emit('slots', [{ n: 1 }]);
    hub.add({ id: 1, send: () => { throw new Error('đã đóng'); } }, 'slots');
    expect(onError).toHaveBeenCalledOnce();
  });
});

describe('T-16-02 — call qua IPC', () => {
  it('T-16-02: kết quả thành công / ApiFailure giữ nguyên ApiError', async () => {
    const ok = { call: vi.fn().mockResolvedValue({ pong: true, apiVersion: 1 }) };
    expect(await handleCall(ok, 'ping', {})).toEqual({ ok: true, output: { pong: true, apiVersion: 1 } });
    expect(ok.call).toHaveBeenCalledWith('ping', {});
    const err = apiError('not_found', 'Không có API x');
    const bad = { call: vi.fn().mockRejectedValue(new ApiFailure(err)) };
    expect(await handleCall(bad, 'x', {})).toEqual({ ok: false, error: err });
  });

  it('T-16-02: tên API không phải chuỗi → invalid_input, không gọi engine', async () => {
    const engine = { call: vi.fn() };
    for (const name of [undefined, 1, '', 'x'.repeat(201)]) {
      const r = await handleCall(engine, name, {});
      expect(r.ok ? null : r.error.code).toBe('invalid_input');
    }
    expect(engine.call).not.toHaveBeenCalled();
  });

  it('T-16-02: lỗi lạ → internal, message đã che secret', () => {
    // Secret giả ghép lúc chạy để cổng secret-scan không bắt nhầm.
    const fakeKey = ['sk', 'ant', 'api03', 'A'.repeat(30)].join('-');
    const e = toWireError(new Error(`hỏng: ${fakeKey}`));
    expect(e.code).toBe('internal');
    expect(e.reason).toBe('bridge_error');
    expect(e.message).not.toContain(fakeKey);
    expect(toWireError({ error: apiError('conflict', 'x') }).code).toBe('conflict');
  });

  it('01 §6.4: chỉ nhận IPC từ frame aidev://app', () => {
    expect(isTrustedSender({ senderFrame: { url: 'aidev://app/index.html' } } as never)).toBe(true);
    for (const url of ['https://evil.example/', 'aidev://other/index.html', 'file:///C:/x.html', 'không phải url']) {
      expect(isTrustedSender({ senderFrame: { url } } as never)).toBe(false);
    }
    expect(isTrustedSender({ senderFrame: null } as never)).toBe(false);
  });
});

/** ipcMain giả + webContents giả cho installBridge. */
function fakeIpc() {
  const handlers = new Map<string, (e: unknown, ...args: unknown[]) => unknown>();
  const ons = new Map<string, (e: unknown, ...args: unknown[]) => void>();
  const ipcMain = {
    handle: (ch: string, h: (e: unknown, ...args: unknown[]) => unknown) => void handlers.set(ch, h),
    on: (ch: string, h: (e: unknown, ...args: unknown[]) => void) => void ons.set(ch, h),
  };
  function sender(id: number) {
    const events = new Map<string, ((e: unknown) => void)[]>();
    const sent: unknown[][] = [];
    const wc = {
      id,
      sent,
      destroyed: false,
      isDestroyed: () => wc.destroyed,
      send: (...args: unknown[]) => void sent.push(args),
      once: (ev: string, l: (e: unknown) => void) => void events.set(ev, [...(events.get(ev) ?? []), l]),
      on: (ev: string, l: (e: unknown) => void) => void events.set(ev, [...(events.get(ev) ?? []), l]),
      fire: (ev: string, e: unknown = {}) => events.get(ev)?.forEach((l) => l(e)),
    };
    return wc;
  }
  const evt = (wc: ReturnType<typeof sender>, url = 'aidev://app/index.html') => ({ sender: wc, senderFrame: { url } });
  return { ipcMain, handlers, ons, sender, evt };
}

describe('T-16-02 — installBridge', () => {
  function setup(state: () => EngineState = () => 'ready') {
    const ipc = fakeIpc();
    const f = fakeEngine();
    const call = vi.fn().mockResolvedValue({ pong: true, apiVersion: 1 });
    const pickFolder = vi.fn().mockResolvedValue('D:\\thư mục có dấu');
    const log = vi.fn();
    const openSession = vi.fn((id: unknown) => typeof id === 'string');
    const projectDrafts = vi.fn((_id: unknown, sender: number) => sender);
    const audit = { state: () => ({ status: 'ok' as const, keyCount: 1 }), rotateKey: vi.fn(), resetKey: vi.fn() };
    const hub = installBridge({ ipcMain: ipc.ipcMain as never, engine: { call, subscribe: f.engine.subscribe, state }, pickFolder, audit, openSession, openProject: () => true, projectDrafts, onCommand: () => undefined, focusMain: () => true, shell: { openExternal: vi.fn(), openSessionFolder: vi.fn(), openLicenses: vi.fn() }, connection: readyConnection, broadcast: () => undefined, log });
    return { ipc, f, call, pickFolder, openSession, projectDrafts, log, hub };
  }

  it('NFR-03: hai cửa sổ subscribe cùng topic qua IPC → một subscribe tới engine; push tới đúng cửa sổ', () => {
    const { ipc, f, hub } = setup();
    const w1 = ipc.sender(1);
    const w2 = ipc.sender(2);
    ipc.ons.get(IPC.subscribe)?.(ipc.evt(w1), A);
    ipc.ons.get(IPC.subscribe)?.(ipc.evt(w2), A);
    expect(f.log).toEqual([`+${A}`]);
    f.emit(A, [{ k: 1 }]);
    expect(w1.sent).toEqual([[IPC.push, A, [{ k: 1 }]]]);
    expect(w2.sent).toEqual([[IPC.push, A, [{ k: 1 }]]]);
    // Cửa sổ 1 tải lại trang → bỏ đăng ký cũ; cửa sổ 2 đóng → engine huỷ topic.
    w1.fire('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    expect(hub.stats()).toEqual({ engineTopics: 1, windowSubscriptions: 1 });
    w2.destroyed = true;
    f.emit(A, [{ k: 2 }]);
    expect(w2.sent).toHaveLength(1);
    w2.fire('destroyed');
    expect(f.log).toEqual([`+${A}`, `-${A}`]);
  });

  it('T-12-57: hỏi bản nháp của project → main biết cửa sổ nào hỏi; sender lạ → từ chối, không hỏi', async () => {
    const { ipc, projectDrafts, log } = setup();
    const ask = ipc.handlers.get(IPC.projectDrafts);
    expect(await ask?.(ipc.evt(ipc.sender(7)), A)).toEqual({ ok: true, output: 7 });
    expect(await ask?.(ipc.evt(ipc.sender(8), 'https://evil.example/'), A)).toMatchObject({ ok: false, error: { code: 'unsupported' } });
    expect(projectDrafts.mock.calls).toEqual([[A, 7]]);
    expect(log).toHaveBeenCalledWith('bridge:untrusted-sender', { channel: IPC.projectDrafts });
  });

  it('T-16-35: tải lại trang → trang mới nhận lại approvals hiện tại; engine đã dừng thì không', () => {
    let state: EngineState = 'starting';
    const { ipc, f } = setup(() => state);
    const w = ipc.sender(1);
    ipc.ons.get(IPC.subscribe)?.(ipc.evt(w), 'approvals');
    f.emit('approvals', [{ type: 'approvals', pending: 2 }]);
    w.fire('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    w.sent.length = 0;
    // Push tới trước `ready` (hai kênh khác nhau): vẫn phát lại.
    ipc.ons.get(IPC.subscribe)?.(ipc.evt(w), 'approvals');
    expect(w.sent).toEqual([[IPC.push, 'approvals', [{ type: 'approvals', pending: 2 }]]]);
    for (state of ['failed', 'stopped'] as const) ipc.ons.get(IPC.subscribe)?.(ipc.evt(w), 'approvals');
    expect(w.sent).toHaveLength(1);
  });

  it('01 §6.4: IPC từ sender lạ hoặc topic sai bị bỏ, có log', async () => {
    const { ipc, f, call, pickFolder, log } = setup();
    const w = ipc.sender(1);
    const evil = ipc.evt(w, 'https://evil.example/');
    const r = (await ipc.handlers.get(IPC.call)?.(evil, 'ping', {})) as { ok: boolean; error?: { code: string } };
    expect(r).toMatchObject({ ok: false, error: { code: 'unsupported', reason: 'untrusted_sender' } });
    expect(call).not.toHaveBeenCalled();
    ipc.ons.get(IPC.subscribe)?.(evil, A);
    ipc.ons.get(IPC.subscribe)?.(ipc.evt(w), 'session:không-phải-ulid');
    expect(f.log).toEqual([]);
    expect(await ipc.handlers.get(IPC.pickFolder)?.(evil)).toBeNull();
    expect(pickFolder).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('bridge:untrusted-sender', { channel: IPC.call });
  });

  it('Q7: dialog.pickFolder gọi hộp thoại cho đúng cửa sổ', async () => {
    const { ipc, call, pickFolder } = setup();
    const w = ipc.sender(7);
    expect(await ipc.handlers.get(IPC.pickFolder)?.(ipc.evt(w))).toBe('D:\\thư mục có dấu');
    expect(pickFolder).toHaveBeenCalledWith(w);
    expect(await ipc.handlers.get(IPC.call)?.(ipc.evt(w), 'ping', {})).toEqual({ ok: true, output: { pong: true, apiVersion: 1 } });
    expect(call).toHaveBeenCalledOnce();
  });
});
