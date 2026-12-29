// T-04-35, T-16-44, 01 §2 ý 2: mở lại engine thì tiến trình cũ phải thoát hẳn trước khi mở tiến trình mới — không bao giờ có hai
// engine cùng chạy. Link thật (`linkEngine`) + supervisor thật trên tiến trình giả (đếm số tiến trình đang sống).
import { API_VERSION, type EngineStatus } from '@aidev/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type EngineChildLike, type MainPortLike, linkEngine } from '../src/main/engine-link.ts';
import { type EngineSupervisor, superviseEngine } from '../src/main/engine-supervisor.ts';

/** Cách tiến trình giả cư xử: báo gì sau khi mở, có chịu thoát khi bị kill không. */
interface Behaviour {
  onStart: 'fatal' | 'ready';
  /** `false` = bỏ qua `kill()` thường, chỉ thoát khi bị buộc dừng. */
  obeysKill: boolean;
  /** `true` = buộc dừng cũng không thoát (treo trong nhân hệ điều hành). */
  survivesForce?: boolean;
}

const KILL_EXIT_MS = 50;

function world(behaviour: () => Behaviour, graceMs = 500) {
  const procs: FakeProcess[] = [];
  let maxAlive = 0;
  const alive = (): FakeProcess[] => procs.filter((p) => p.alive);

  class FakeProcess {
    alive = true;
    readonly pid = 1000 + procs.length;
    private readonly onMessage = new Set<(m: unknown) => void>();
    private readonly onExit = new Set<(code: number) => void>();
    readonly child: EngineChildLike;
    private readonly b: Behaviour;

    constructor(b: Behaviour) {
      this.b = b;
      const kill = vi.fn(() => {
        if (this.b.obeysKill) this.exitLater(KILL_EXIT_MS);
      });
      this.child = {
        pid: this.pid,
        postMessage: (m) => {
          if (m.type === 'shutdown') queueMicrotask(() => (this.send({ type: 'stopped' }), this.exitLater(0)));
        },
        on: ((ev: string, l: (x: never) => void) => {
          if (ev === 'message') this.onMessage.add(l as (m: unknown) => void);
          else this.onExit.add(l as (c: number) => void);
        }) as EngineChildLike['on'],
        kill,
      };
      queueMicrotask(() =>
        this.send(
          b.onStart === 'fatal'
            ? { type: 'fatal', code: 'engine_already_running', message: 'đang có engine khác' }
            : { type: 'ready', apiVersion: API_VERSION, pid: this.pid, startupMs: 0, audit: 'ok' },
        ),
      );
    }

    send(msg: EngineStatus): void {
      if (this.alive) this.onMessage.forEach((l) => l(msg));
    }

    /** Hệ điều hành buộc dừng (SIGKILL / TerminateProcess). */
    forced(): void {
      if (!this.b.survivesForce) this.exitLater(1);
    }

    /** Tiến trình tự chết (crash). */
    crash(): void {
      this.exitLater(0);
    }

    exitLater(ms: number): void {
      setTimeout(() => {
        if (!this.alive) return;
        this.alive = false;
        this.onExit.forEach((l) => l(1));
      }, ms);
    }
  }

  const port = (): MainPortLike => ({ postMessage: () => undefined, on: () => undefined, off: () => undefined, start: () => undefined, close: () => undefined });
  const forceKill = vi.fn((pid: number) => procs.find((p) => p.pid === pid)?.forced());
  const events: string[] = [];
  const sup: EngineSupervisor = superviseEngine({
    spawn: () => {
      const p = new FakeProcess(behaviour());
      procs.push(p);
      maxAlive = Math.max(maxAlive, alive().length);
      return linkEngine(p.child, port(), () => undefined, { graceMs, forceKill });
    },
    log: (e) => void events.push(e),
  });
  return { sup, events, procs, alive, forceKill, maxAlive: () => maxAlive, last: () => procs.at(-1) as FakeProcess };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('T-04-35 — mở lại engine: không bao giờ có hai tiến trình engine cùng sống (01 §2 ý 2)', () => {
  it('fatal lúc khởi động, qua mọi lần thử lại → mỗi lúc tối đa một tiến trình; hết lượt thì không còn tiến trình nào', async () => {
    const w = world(() => ({ onStart: 'fatal', obeysKill: true }));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(w.procs).toHaveLength(4);
    expect(w.maxAlive()).toBe(1);
    expect(w.alive()).toEqual([]);
    expect(w.sup.connection()).toMatchObject({ state: 'down', cause: 'fatal', restarting: false });
    expect(w.procs.every((p) => vi.mocked(p.child.kill).mock.calls.length >= 1)).toBe(true);
  });

  it('tiến trình không chịu thoát khi bị kill → buộc dừng rồi mới mở engine mới', async () => {
    // Hạn chờ sau kill (1,5 s) dài hơn lần chờ mở lại đầu (1 s).
    const w = world(() => ({ onStart: 'fatal', obeysKill: false }), 1500);
    await vi.advanceTimersByTimeAsync(1400);
    // Engine 1 vẫn sống (bỏ qua kill) → chưa mở engine 2 dù đã tới giờ mở lại.
    expect(w.procs).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(101);
    expect(w.procs).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.procs).toHaveLength(4);
    expect(w.maxAlive()).toBe(1);
    expect(w.forceKill).toHaveBeenCalledTimes(4);
    expect(w.alive()).toEqual([]);
  });

  it('fatal khi đang chạy, rồi Thử lại → engine cũ đã thoát trước khi mở engine mới', async () => {
    const w = world(() => ({ onStart: 'ready', obeysKill: true }));
    await vi.advanceTimersByTimeAsync(0);
    expect(w.sup.connection()).toEqual({ state: 'ready', generation: 1 });
    // Bốn lần chết liên tiếp, xen kẽ `fatal` (tiến trình còn sống) và tự thoát.
    for (let i = 0; i < 4; i += 1) {
      if (i % 2 === 0) w.last().send({ type: 'fatal', code: 'db_corrupt', message: 'x' });
      else w.last().crash();
      await vi.advanceTimersByTimeAsync(15_000);
    }
    expect(w.procs).toHaveLength(4);
    expect(w.maxAlive()).toBe(1);
    expect(w.sup.connection()).toMatchObject({ state: 'down', restarting: false });
    expect(w.sup.restart()).toBe(true);
    // Bấm lần hai trong lúc chờ tiến trình cũ thoát → không mở thêm.
    expect(w.sup.restart()).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(w.procs).toHaveLength(5);
    expect(w.maxAlive()).toBe(1);
  });

  it('AC-16-26 (T-16-44): buộc dừng rồi mà tiến trình cũ vẫn sống → không mở engine mới, báo như hết lượt và chờ Thử lại', async () => {
    const w = world(() => ({ onStart: 'fatal', obeysKill: false, survivesForce: true }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.procs).toHaveLength(1);
    expect(w.sup.connection()).toEqual({ state: 'down', generation: 1, cause: 'fatal', restarting: false });
    expect(w.events.at(-1)).toBe('engine:restart-blocked');

    // Thử lại khi nó vẫn sống: buộc dừng thêm lần nữa, vẫn không mở engine thứ hai.
    const forced = w.forceKill.mock.calls.length;
    expect(w.sup.restart()).toBe(true);
    expect(w.sup.connection()).toMatchObject({ state: 'down', restarting: true });
    await vi.advanceTimersByTimeAsync(5000);
    expect(w.forceKill.mock.calls.length).toBe(forced + 1);
    expect(w.procs).toHaveLength(1);
    expect(w.sup.connection()).toMatchObject({ state: 'down', restarting: false });

    // Tiến trình cũ cuối cùng cũng thoát → Thử lại mở engine mới.
    w.last().crash();
    await vi.advanceTimersByTimeAsync(0);
    expect(w.sup.restart()).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(w.procs).toHaveLength(2);
    expect(w.maxAlive()).toBe(1);
  });

  it('AC-16-26 (T-16-44): thoát app khi tiến trình cũ không chịu dừng → stop() vẫn xong, app không bị treo', async () => {
    const w = world(() => ({ onStart: 'fatal', obeysKill: false, survivesForce: true }));
    await vi.advanceTimersByTimeAsync(60_000);
    let stopped = false;
    void w.sup.stop().then(() => (stopped = true));
    await vi.advanceTimersByTimeAsync(1000);
    expect(stopped).toBe(true);
    expect(w.sup.connection()).toEqual({ state: 'stopped', generation: 1 });
    expect(w.procs).toHaveLength(1);
  });

  it('AC-16-26 (T-16-44): thoát app trong lúc chờ tiến trình cũ thoát để mở lại → không mở engine mới', async () => {
    // Tiến trình cũ chỉ thoát sau khi buộc dừng (1,5 s); hẹn mở lại đã tới (1 s) nên đang chờ nó thoát.
    const w = world(() => ({ onStart: 'fatal', obeysKill: false }), 1500);
    await vi.advanceTimersByTimeAsync(1200);
    expect(w.events).toContain('engine:restart');
    expect(w.alive()).toHaveLength(1);
    const stopping = w.sup.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    await stopping;
    expect(w.procs).toHaveLength(1);
    expect(w.alive()).toEqual([]);
    expect(w.sup.connection()).toEqual({ state: 'stopped', generation: 1 });
  });

  it('thoát app ngay sau fatal → stop() chỉ xong khi tiến trình đã thoát, không mở engine mới', async () => {
    const w = world(() => ({ onStart: 'ready', obeysKill: false }));
    await vi.advanceTimersByTimeAsync(0);
    w.last().send({ type: 'fatal', code: 'db_corrupt', message: 'x' });
    let stopped = false;
    void w.sup.stop().then(() => (stopped = true));
    await vi.advanceTimersByTimeAsync(400);
    expect(stopped).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(stopped).toBe(true);
    expect(w.alive()).toEqual([]);
    expect(w.procs).toHaveLength(1);
  });

  it('thoát app khi engine chạy bình thường → shutdown, tiến trình thoát, không kill', async () => {
    const w = world(() => ({ onStart: 'ready', obeysKill: true }));
    await vi.advanceTimersByTimeAsync(0);
    const stopping = w.sup.stop();
    await vi.advanceTimersByTimeAsync(0);
    await stopping;
    expect(w.alive()).toEqual([]);
    expect(w.last().child.kill).not.toHaveBeenCalled();
    expect(w.sup.connection()).toEqual({ state: 'stopped', generation: 1 });
  });
});
