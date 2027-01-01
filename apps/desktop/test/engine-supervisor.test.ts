// T-04-35, F16 R29, 01 §2 ý 2: main tự mở lại engine khi engine thoát / `fatal` giữa chừng. Link giả, đồng hồ giả.
import type { AuditKeyring, EngineConnection, Topic } from '@aidev/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineEnd, EngineLink, EngineReady, EngineState } from '../src/main/engine-link.ts';
import { type EngineSupervisor, superviseEngine } from '../src/main/engine-supervisor.ts';

const S = 'session:01J0000000000000000000000A' as Topic;
const READY: EngineReady = { pid: 1, startupMs: 5, audit: 'ok' };

/** Một engine giả: test quyết định lúc nào `ready`, lúc nào chết; ghi lại topic và push. */
function fakeLink(keyring: AuditKeyring | null) {
  let markReady: (r: EngineReady) => void = () => undefined;
  let markClosed: (e: EngineEnd) => void = () => undefined;
  let markCopying: () => void = () => undefined;
  let state: EngineState = 'starting';
  const topics = new Map<Topic, (events: unknown[]) => void>();
  const order: string[] = [];
  const link = {
    ready: new Promise<EngineReady>((r) => (markReady = r)),
    copying: new Promise<void>((r) => (markCopying = r)),
    closed: new Promise<EngineEnd>((r) => (markClosed = r)),
    state: () => state,
    audit: () => null,
    call: vi.fn(async () => ({ pong: true })),
    subscribe: vi.fn((topic: Topic, cb: (events: unknown[]) => void) => {
      order.push(`subscribe:${topic}`);
      topics.set(topic, cb);
      return () => void topics.delete(topic);
    }),
    setKeyring: vi.fn(async () => 'ok' as const),
    stop: vi.fn(async () => void ((state = 'stopped'), markClosed('stopped'))),
    terminate: vi.fn(async () => true),
  } as unknown as EngineLink;
  return {
    link, keyring, topics, order,
    ready: (r: EngineReady = READY) => ((state = 'ready'), order.push('ready'), markReady(r)),
    copy: () => markCopying(),
    die: (end: EngineEnd = 'exited') => ((state = 'failed'), markClosed(end)),
    push: (topic: Topic, events: unknown[]) => topics.get(topic)?.(events),
  };
}

function setup(keyrings: () => AuditKeyring | null = () => null) {
  const links: ReturnType<typeof fakeLink>[] = [];
  const logs: [string, unknown][] = [];
  const seen: EngineConnection[] = [];
  const sup: EngineSupervisor = superviseEngine({
    spawn: () => {
      const l = fakeLink(keyrings());
      links.push(l);
      return l.link;
    },
    log: (e, d) => void logs.push([e, d]),
  });
  sup.onConnection((c) => seen.push(c));
  const at = (i: number): ReturnType<typeof fakeLink> => {
    const l = links.at(i);
    if (!l) throw new Error(`chưa có engine thứ ${i}`);
    return l;
  };
  return { sup, links, logs, seen, first: () => at(0), last: () => at(-1) };
}

/** Chờ các promise `ready` / `closed` của link giả chạy xong. */
const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('T-04-35 — supervisor engine (F16 R29)', () => {
  it('AC-16-26: engine thoát → down {restarting}, sau 1 s mở engine mới, topic gắn lại trước ready, push tới callback cũ', async () => {
    const t = setup();
    const got: unknown[] = [];
    t.sup.subscribe(S, (ev) => got.push(...ev));
    t.first().ready();
    await flush();
    expect(t.sup.connection()).toEqual({ state: 'ready', generation: 1 });
    t.first().die();
    await flush();
    expect(t.sup.connection()).toEqual({ state: 'down', generation: 1, cause: 'exited', restarting: true });
    expect(t.sup.state()).toBe('failed');
    await vi.advanceTimersByTimeAsync(999);
    expect(t.links).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.links).toHaveLength(2);
    expect(t.sup.connection()).toEqual({ state: 'starting', generation: 2 });
    t.last().ready();
    await flush();
    expect(t.last().order).toEqual([`subscribe:${S}`, 'ready']);
    expect(t.seen.map((c) => `${c.state}:${c.generation}`)).toEqual(['ready:1', 'down:1', 'starting:2', 'ready:2']);
    t.last().push(S, [{ n: 1 }]);
    expect(got).toEqual([{ n: 1 }]);
    await t.sup.call('ping', {});
    expect(t.last().link.call).toHaveBeenCalledTimes(1);
    expect(t.logs.map(([e]) => e)).toEqual(['engine:down', 'engine:restart']);
  });

  it('huỷ đăng ký: không gắn lại lên engine mới', async () => {
    const t = setup();
    const off = t.sup.subscribe(S, () => undefined);
    off();
    off();
    t.first().die();
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.last().link.subscribe).not.toHaveBeenCalled();
    expect(t.first().topics.size).toBe(0);
  });

  it('AC-16-26: chờ 1 s / 3 s / 10 s; chết lần 4 liên tiếp → thôi, chờ Thử lại; Thử lại mở lại và đặt lại bộ đếm', async () => {
    const t = setup();
    for (const delay of [1000, 3000, 10_000]) {
      t.last().die('fatal');
      await flush();
      expect(t.sup.connection()).toMatchObject({ state: 'down', cause: 'fatal', restarting: true });
      await vi.advanceTimersByTimeAsync(delay - 1);
      const before = t.links.length;
      await vi.advanceTimersByTimeAsync(1);
      expect(t.links.length).toBe(before + 1);
    }
    t.last().die();
    await flush();
    expect(t.sup.connection()).toEqual({ state: 'down', generation: 4, cause: 'exited', restarting: false });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.links).toHaveLength(4);
    expect(t.logs.at(-1)?.[0]).toBe('engine:restart-giveup');
    expect(t.sup.restart()).toBe(true);
    expect(t.sup.connection()).toMatchObject({ state: 'down', restarting: true });
    await flush();
    expect(t.links[3]?.link.terminate).toHaveBeenCalled();
    expect(t.links).toHaveLength(5);
    expect(t.sup.connection()).toEqual({ state: 'starting', generation: 5 });
    expect(t.sup.restart()).toBe(false);
    t.last().die();
    await flush();
    expect(t.sup.connection()).toMatchObject({ restarting: true });
  });

  it('AC-16-29: dữ liệu do bản app mới hơn ghi → thôi ngay lần đầu, không tự mở lại', async () => {
    const t = setup();
    t.last().die('data_too_new');
    await flush();
    expect(t.sup.connection()).toEqual({ state: 'down', generation: 1, cause: 'fatal', restarting: false, problem: 'data_too_new' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.links).toHaveLength(1);
  });

  it('AC-16-31: engine báo không giữ được dữ liệu cũ → ghi lúc đó, còn qua lần engine mở lại; engine không báo thì không có', async () => {
    const t = setup();
    t.last().ready({ ...READY, oldDataNotKept: true });
    await flush();
    const at = Date.now();
    expect(t.sup.connection()).toEqual({ state: 'ready', generation: 1, oldDataNotKeptAt: at });
    t.last().die();
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.sup.connection()).toEqual({ state: 'starting', generation: 2 });
    t.last().ready();
    await flush();
    expect(t.sup.connection()).toEqual({ state: 'ready', generation: 2, oldDataNotKeptAt: at });
  });

  it('AC-16-30: engine báo đang chép dữ liệu cũ → `starting` có dấu đó, `ready` thì mất; báo muộn của engine cũ bị bỏ', async () => {
    const t = setup();
    t.last().copy();
    await flush();
    expect(t.sup.connection()).toEqual({ state: 'starting', generation: 1, copyingOldData: true });
    t.last().ready();
    await flush();
    expect(t.sup.connection()).toEqual({ state: 'ready', generation: 1 });
    t.last().die();
    await vi.advanceTimersByTimeAsync(1000);
    t.first().copy();
    await flush();
    expect(t.sup.connection()).toEqual({ state: 'starting', generation: 2 });
  });

  it('chạy đủ 60 s sau ready rồi mới chết → không tính liên tiếp; chết sớm thì tính', async () => {
    const t = setup();
    t.last().die();
    await vi.advanceTimersByTimeAsync(1000);
    t.last().ready();
    await vi.advanceTimersByTimeAsync(59_999);
    t.last().die();
    await flush();
    expect(t.logs.at(-1)).toEqual(['engine:down', { cause: 'exited', generation: 2, failures: 2, restarting: true }]);
    await vi.advanceTimersByTimeAsync(3000);
    t.last().ready();
    await vi.advanceTimersByTimeAsync(60_000);
    t.last().die();
    await flush();
    expect(t.logs.at(-1)).toEqual(['engine:down', { cause: 'exited', generation: 3, failures: 1, restarting: true }]);
  });

  it('AC-16-26: thoát app lúc đang chờ mở lại → không mở nữa, stopped; thoát lúc engine chạy → dừng gọn, không mở lại', async () => {
    const t = setup();
    t.last().die();
    await flush();
    await t.sup.stop();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(t.links).toHaveLength(1);
    expect(t.sup.connection()).toEqual({ state: 'stopped', generation: 1 });
    expect(t.sup.restart()).toBe(false);

    const u = setup();
    u.last().ready();
    await flush();
    await u.sup.stop();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(u.links).toHaveLength(1);
    expect(u.last().link.stop).toHaveBeenCalledTimes(1);
    expect(u.seen.at(-1)).toEqual({ state: 'stopped', generation: 1 });
  });

  it('engine mới mở bằng keyring hiện tại (sau xoay khoá); setKeyring / audit đi theo engine hiện tại', async () => {
    const ring = (id: string): AuditKeyring => ({ activeKeyId: id, keys: [{ id, keyHex: 'a'.repeat(64) }] });
    let current = ring('k1');
    const t = setup(() => current);
    current = ring('k2');
    t.last().die();
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.links.map((l) => l.keyring?.activeKeyId)).toEqual(['k1', 'k2']);
    await t.sup.setKeyring(current);
    expect(t.first().link.setKeyring).not.toHaveBeenCalled();
    expect(t.last().link.setKeyring).toHaveBeenCalledWith(current, undefined, undefined);
  });

  it('fork hỏng khi mở lại → down, thôi tự mở lại (không làm sập main); listener lỗi không chặn listener khác', async () => {
    let n = 0;
    const seen: EngineConnection[] = [];
    const first = fakeLink(null);
    const sup = superviseEngine({
      spawn: () => {
        n += 1;
        if (n > 1) throw new Error('fork hỏng');
        return first.link;
      },
      log: () => undefined,
    });
    sup.onConnection(() => {
      throw new Error('listener hỏng');
    });
    sup.onConnection((c) => seen.push(c));
    first.die();
    await vi.advanceTimersByTimeAsync(1000);
    expect(seen.at(-1)).toEqual({ state: 'down', generation: 1, cause: 'exited', restarting: false });
  });
});
