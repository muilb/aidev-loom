// T-16-02: phía main của kết nối engine nói đúng giao thức contracts/engine-wire.ts với engine-host THẬT
// (`runUtilityProcess`, DB `:memory:`), qua cặp parentPort / MessagePort giả lập như Electron.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type EngineInit, type StationKeyOutcome, type Topic, API_VERSION } from '@aidev/contracts';
import { type Engine, type ParentPortLike, runUtilityProcess, type StationKeyPort } from '@aidev/engine-host';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSubscriptionHub } from '../src/main/bridge.ts';
import { ENGINE_UNAVAILABLE } from '@aidev/contracts';
import { type EngineChildLike, type MainPortLike, linkEngine } from '../src/main/engine-link.ts';

const STATION_KEY = `aidst_${'ab'.repeat(32)}`;

type PortEvent = { data: unknown };

/** Cặp MessagePort kiểu Electron: message tới bất đồng bộ, dạng `{ data }`, đã structured clone. */
function portPair(sent: unknown[]) {
  const make = () => {
    const ls = new Set<(e: PortEvent) => void>();
    const end = {
      ls,
      peer: null as null | { ls: Set<(e: PortEvent) => void> },
      closed: false,
      postMessage(m: unknown) {
        sent.push(m);
        const peer = end.peer;
        const data = structuredClone(m);
        if (!end.closed) queueMicrotask(() => peer?.ls.forEach((l) => l({ data })));
      },
      on: (_e: 'message', l: (e: PortEvent) => void) => void ls.add(l),
      off: (_e: 'message', l: (e: PortEvent) => void) => void ls.delete(l),
      start() {},
      close() {
        end.closed = true;
      },
    };
    return end;
  };
  const a = make();
  const b = make();
  a.peer = b;
  b.peer = a;
  return { main: a as MainPortLike, engine: b };
}

/** utilityProcess giả: `child` (phía main) ⇄ `parent` (process.parentPort phía engine). */
function processPair() {
  const toMain = new Set<(m: unknown) => void>();
  const onExit = new Set<(code: number) => void>();
  const toEngine = new Set<(e: { data: unknown; ports?: never[] }) => void>();
  const child: EngineChildLike & { exit(code: number): void } = {
    postMessage: (m) => queueMicrotask(() => toEngine.forEach((l) => l({ data: structuredClone(m) }))),
    on: ((ev: string, l: (x: never) => void) => {
      if (ev === 'message') toMain.add(l as (m: unknown) => void);
      else onExit.add(l as (c: number) => void);
    }) as EngineChildLike['on'],
    kill: vi.fn(),
    exit: (code) => onExit.forEach((l) => l(code)),
  };
  const parent: ParentPortLike & { deliver(data: unknown, ports?: unknown[]): void } = {
    on: (_ev, l) => void toEngine.add(l as never),
    postMessage: (m) => queueMicrotask(() => toMain.forEach((l) => l(structuredClone(m)))),
    deliver: (data, ports) => toEngine.forEach((l) => l({ data, ports: ports as never })),
  };
  return { child, parent };
}

const homes: string[] = [];
afterEach(() => {
  for (const h of homes.splice(0)) fs.rmSync(h, { recursive: true, force: true });
});

function start(opts: { dbFile?: string; init?: Partial<EngineInit> | 'bad'; saveStationKey?: (key: string | null) => Promise<StationKeyOutcome> } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev link '));
  homes.push(home);
  const sent: unknown[] = [];
  const ports = portPair(sent);
  const proc = processPair();
  const events: [string, Record<string, unknown>][] = [];
  const log = (event: string, data: Record<string, unknown> = {}) => void events.push([event, data]);
  const link = linkEngine(proc.child, ports.main, log, { saveStationKey: opts.saveStationKey });
  let stationKey: StationKeyPort | undefined;
  const current = runUtilityProcess(proc.parent, {
    engine: { dbFile: opts.dbFile ?? ':memory:' }, exit: (code) => proc.child.exit(code), onStationKey: (p) => (stationKey = p),
  });
  const init: EngineInit = {
    type: 'init', aidevHome: path.join(home, 'dữ liệu'), isPackaged: false, resourcesPath: home, forkedAt: Date.now(), keyring: null,
  };
  proc.parent.deliver(opts.init === 'bad' ? { type: 'init' } : { ...init, ...opts.init }, [ports.engine]);
  return { link, events, sent, proc, stationKey: () => stationKey as StationKeyPort, engine: current as () => Engine | null };
}

describe('T-16-02 — main ⇄ engine-host (contracts/engine-wire.ts)', () => {
  it('T-16-02: init keyring null → ready với audit no_safe_storage; ping qua kết nối duy nhất', async () => {
    const { link, events } = start();
    const ready = await link.ready;
    expect(ready.audit).toBe('no_safe_storage');
    expect(link.state()).toBe('ready');
    expect(link.audit()).toBe('no_safe_storage');
    await expect(link.call('ping', {})).resolves.toEqual({ pong: true, apiVersion: API_VERSION });
    expect(events.find(([e]) => e === 'engine:ready')?.[1]).toMatchObject({ audit: 'no_safe_storage', apiVersion: API_VERSION });
    await link.stop();
  });

  it('NFR-03: hai cửa sổ nghe cùng session:<id> → một subscribe trên MessagePort; push tới cả hai', async () => {
    const { link, sent, engine } = start();
    await link.ready;
    const hub = createSubscriptionHub(link);
    const topic = 'session:01J0000000000000000000000A' as Topic;
    const got: [number, unknown[]][] = [];
    for (const id of [1, 2]) {
      hub.add({ id, send: () => undefined }, topic);
      hub.add({ id, send: (_t, events) => void got.push([id, events]) }, 'approvals');
    }
    await link.call('ping', {}); // đợi subscribe tới engine trước
    const subs = sent.filter((m) => (m as { kind?: string }).kind === 'subscribe');
    expect(subs).toHaveLength(1);
    // Push đi qua client của contracts (validate schema topic) rồi phát cho từng cửa sổ.
    // Engine đã đẩy trạng thái ban đầu `{pending: 0}` khi kết nối (02 §11), có thể cùng đợt flush với event dưới đây.
    engine()?.router.publish('approvals', [{ type: 'approvals', pending: 1 }]);
    const last = (id: number) => got.filter(([w]) => w === id).flatMap(([, events]) => events).at(-1);
    await vi.waitFor(() => {
      expect(last(1)).toEqual({ type: 'approvals', pending: 1 });
      expect(last(2)).toEqual({ type: 'approvals', pending: 1 });
    });
    hub.removeAll(1);
    hub.removeAll(2);
    await link.call('ping', {});
    expect(sent.filter((m) => (m as { kind?: string }).kind === 'unsubscribe')).toHaveLength(1);
    await link.stop();
  });

  it('T-16-02: init sai → fatal; ready bị từ chối, call trả engine_unavailable', async () => {
    const { link, events } = start({ init: 'bad' });
    await expect(link.ready).rejects.toThrow(/invalid_init/);
    expect(link.state()).toBe('failed');
    await expect(link.closed).resolves.toBe('fatal');
    await expect(link.call('ping', {})).rejects.toMatchObject({ error: { code: 'internal', reason: ENGINE_UNAVAILABLE } });
    expect(events.some(([e, d]) => e === 'engine:fatal' && d['code'] === 'invalid_init')).toBe(true);
    await expect(link.stop()).resolves.toBeUndefined();
  });

  it('AC-16-29: dữ liệu do bản app mới hơn ghi → closed `data_too_new`, file dữ liệu không đổi', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev moi hon '));
    homes.push(home);
    const dbFile = path.join(home, 'aidev.db');
    const newer = start({ dbFile });
    await newer.link.ready;
    newer.engine()?.services.db.prepare('UPDATE schema_meta SET version = 9999').run();
    await newer.link.stop();
    const before = fs.readFileSync(dbFile);
    const { link, events, proc } = start({ dbFile });
    await expect(link.closed).resolves.toBe('data_too_new');
    expect(link.state()).toBe('failed');
    expect(events.find(([e]) => e === 'engine:fatal')?.[1]).toMatchObject({ code: 'store_schema_too_new' });
    expect(proc.child.kill).toHaveBeenCalled();
    expect(fs.readFileSync(dbFile).equals(before)).toBe(true);
  });

  it('T-16-02: stop → shutdown → engine báo stopped và thoát 0; engine thoát bất ngờ → failed', async () => {
    const a = start();
    await a.link.ready;
    await a.link.stop();
    expect(a.link.state()).toBe('stopped');
    await expect(a.link.closed).resolves.toBe('stopped');
    expect(a.events.map(([e]) => e)).toEqual(expect.arrayContaining(['engine:stopped', 'engine:exit']));
    expect(a.engine()).toBeNull();

    const b = start();
    await b.link.ready;
    b.proc.child.exit(3);
    expect(b.link.state()).toBe('failed');
    await expect(b.link.closed).resolves.toBe('exited');
    await expect(b.link.call('ping', {})).rejects.toMatchObject({ error: { reason: ENGINE_UNAVAILABLE } });
    b.engine()?.close();
  });

  it('T-16-12: setKeyring → MainControl keyring tới engine, resolve với trạng thái audit engine báo lại', async () => {
    const { link, events } = start();
    await link.ready;
    const keyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: 'ab'.repeat(32) }] };
    await expect(link.setKeyring(keyring)).resolves.toBe('ok');
    expect(link.audit()).toBe('ok');
    await expect(link.setKeyring(null)).resolves.toBe('no_safe_storage');
    // Log không chứa vật liệu khoá.
    expect(JSON.stringify(events)).not.toContain('ab'.repeat(32));
    await link.stop();
    await expect(link.setKeyring(keyring)).rejects.toThrow(/không chạy/);
  });

  it('T-16-12: engine thoát khi đang chờ setKeyring → reject', async () => {
    const proc = processPair();
    const link = linkEngine(proc.child, portPair([]).main, () => {});
    proc.parent.postMessage({ type: 'ready', apiVersion: API_VERSION, pid: 1, startupMs: 0, audit: 'no_safe_storage' });
    await link.ready;
    const pending = link.setKeyring(null);
    proc.child.exit(1);
    await expect(pending).rejects.toThrow(/thoát/);
  });

  it('T-16-02: engine không trả stopped trong hạn → kill', async () => {
    vi.useFakeTimers();
    try {
      const sent: unknown[] = [];
      const ports = portPair(sent);
      const proc = processPair();
      const link = linkEngine(proc.child, ports.main, () => {});
      const stopping = link.stop(500);
      await vi.advanceTimersByTimeAsync(600);
      expect(proc.child.kill).toHaveBeenCalledOnce();
      proc.child.exit(1);
      await stopping;
      expect(link.state()).toBe('stopped');
    } finally {
      vi.useRealTimers();
    }
  });

  it('AC-17-16: khoá trạm đi qua main; chỉ dùng khi main báo đã cất, ngừng dùng ngay khi xoá', async () => {
    let answer: StationKeyOutcome = { ok: false, reason: 'no_safe_storage' };
    const asked: (string | null)[] = [];
    const a = start({ saveStationKey: async (k) => (asked.push(k), answer) });
    await a.link.ready;
    const port = a.stationKey();
    await expect(port.save(STATION_KEY)).resolves.toEqual(answer);
    expect(port.current()).toBeNull();
    answer = { ok: true };
    await expect(port.save(STATION_KEY)).resolves.toEqual(answer);
    expect(port.current()).toBe(STATION_KEY);
    await port.clear();
    expect(port.current()).toBeNull();
    expect(asked).toEqual([STATION_KEY, STATION_KEY, null]);
    await a.link.stop();
  });
});

describe('F16 R32 — main tự đếm giờ khi engine chép dữ liệu cũ', () => {
  /** Engine giả chỉ gửi trạng thái: lúc chép, engine thật bị chặn nên không gửi gì thêm cho tới `ready`. */
  function copying() {
    const proc = processPair();
    const events: string[] = [];
    const link = linkEngine(proc.child, portPair([]).main, (e) => void events.push(e)); // mặc định 2 giây (F16 R32)
    let shown = false;
    void link.copying.then(() => (shown = true));
    const status = async (m: unknown) => (proc.parent.postMessage(m as never), await vi.advanceTimersByTimeAsync(0));
    return { proc, link, events, status, shown: () => shown };
  }
  const READY = { type: 'ready', apiVersion: API_VERSION, pid: 1, startupMs: 1, audit: 'ok' };

  it('bắt đầu chép, quá 2 giây chưa ready → báo đang chép, dù engine không gửi thêm gì', async () => {
    vi.useFakeTimers();
    try {
      const t = copying();
      await t.status({ type: 'copying_old_data' });
      await vi.advanceTimersByTimeAsync(1999);
      expect(t.shown()).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect([t.shown(), t.events]).toEqual([true, ['engine:copy-started', 'engine:copying-old-data']]);
      await t.status(READY);
      expect(t.link.state()).toBe('ready');
    } finally {
      vi.useRealTimers();
    }
  });

  it('ready trong 2 giây, hay engine thoát → không báo', async () => {
    vi.useFakeTimers();
    try {
      const fast = copying();
      await fast.status({ type: 'copying_old_data' });
      await vi.advanceTimersByTimeAsync(1500);
      await fast.status(READY);
      await vi.advanceTimersByTimeAsync(5000);
      expect(fast.shown()).toBe(false);
      const died = copying();
      await died.status({ type: 'copying_old_data' });
      died.proc.child.exit(1);
      await vi.advanceTimersByTimeAsync(5000);
      expect(died.shown()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
