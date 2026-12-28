// T-08-03: khoá `exclusive` của check (F08 R2b, AC-08-10): FIFO theo (project, nhóm), huỷ bỏ chờ, chờ không tính
// vào thời lượng / timeout, không file khoá trên đĩa.
import fs from 'node:fs';
import path from 'node:path';
import { type CheckDef, type CheckRunRequest, type ProcessResult, type ProcessRunner, type ShellRunRequest } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { createCheckRunners, createExclusiveLocks, type ExclusiveHolder } from '../src/index.ts';
import { tempDir } from './helpers.ts';

const flush = () => new Promise((r) => setTimeout(r, 0));
const who = (sessionSeq: number, check = 'e2e'): ExclusiveHolder => ({ sessionSeq, check });

describe('createExclusiveLocks (R2b)', () => {
  it('FIFO theo (project, nhóm); nhóm khác / project khác không chặn nhau; nhả nhiều lần không sao', async () => {
    const locks = createExclusiveLocks();
    const order: number[] = [];
    const r1 = await locks.acquire('p1', 'db', who(1));
    const p2 = locks.acquire('p1', 'db', who(2)).then((r) => (order.push(2), r));
    const p3 = locks.acquire('p1', 'db', who(3)).then((r) => (order.push(3), r));
    const other = await locks.acquire('p1', 'gpu', who(4));
    const otherProject = await locks.acquire('p2', 'db', who(5));
    expect(other).not.toBeNull();
    expect(otherProject).not.toBeNull();
    expect(locks.waiting('p1', 'db')).toBe(2);
    r1?.();
    r1?.();
    const r2 = await p2;
    expect(locks.holder('p1', 'db')).toEqual(who(2));
    r2?.();
    (await p3)?.();
    expect(order).toEqual([2, 3]);
    expect(locks.holder('p1', 'db')).toBeNull();
    expect(locks.waiting('p1', 'db')).toBe(0);
  });

  it('onWait báo người đang giữ, báo lại khi người giữ đổi; huỷ trong lúc chờ → null và rời hàng', async () => {
    const locks = createExclusiveLocks();
    const r1 = await locks.acquire('p1', 'db', who(1));
    const seen3: ExclusiveHolder[] = [];
    const ac = new AbortController();
    const p2 = locks.acquire('p1', 'db', who(2), { signal: ac.signal });
    const p3 = locks.acquire('p1', 'db', who(3), { onWait: (h) => seen3.push(h) });
    expect(seen3).toEqual([who(1)]);
    ac.abort();
    expect(await p2).toBeNull();
    expect(locks.waiting('p1', 'db')).toBe(1);
    r1?.();
    const r3 = await p3;
    expect(locks.holder('p1', 'db')).toEqual(who(3));
    r3?.();
    // Huỷ sẵn → không lấy khoá, không vào hàng.
    expect(await locks.acquire('p1', 'db', who(9), { signal: AbortSignal.abort() })).toBeNull();
    expect(locks.holder('p1', 'db')).toBeNull();
  });

  it('người giữ đổi khi vẫn còn chờ → onWait được gọi lại với người giữ mới', async () => {
    const locks = createExclusiveLocks();
    const r1 = await locks.acquire('p1', 'db', who(1));
    const p2 = locks.acquire('p1', 'db', who(2));
    const seen: ExclusiveHolder[] = [];
    const p3 = locks.acquire('p1', 'db', who(3), { onWait: (h) => seen.push(h) });
    r1?.();
    (await p2)?.();
    (await p3)?.();
    expect(seen).toEqual([who(1), who(2)]);
  });
});

const res = (s: Partial<ProcessResult> = {}): ProcessResult => ({
  outcome: 'exited', exitCode: 0, stdout: '', stderr: '', truncated: false, durationMs: 5, treeKill: 'job-object', ...s,
});

/** ProcessRunner giả: mỗi lần chạy treo tới khi test gọi `finish`; ghi khoảng thời gian chạy theo đồng hồ giả. */
function gatedRunner(clock: { t: number }) {
  const running: { req: ShellRunRequest; done: (r: ProcessResult) => void }[] = [];
  const spans: { cmd: string; cwd: string; start: number; end: number }[] = [];
  const runner: ProcessRunner = {
    run: () => Promise.reject(new Error('không dùng')),
    runShell(req) {
      const start = clock.t;
      return new Promise<ProcessResult>((resolve) => {
        running.push({
          req,
          done: (r) => {
            spans.push({ cmd: req.commandLine, cwd: req.cwd, start, end: clock.t });
            resolve(r);
          },
        });
      });
    },
  };
  /** Kết thúc lần chạy đang treo đầu tiên của `cmd` ở `cwd`. */
  const finish = async (cmd: string, cwd: string, r: Partial<ProcessResult> = {}) => {
    await flush();
    const i = running.findIndex((x) => x.req.commandLine === cmd && x.req.cwd === cwd);
    if (i < 0) throw new Error(`không có lần chạy ${cmd} ở ${cwd}`);
    const [x] = running.splice(i, 1);
    x?.done(res(r));
    await flush();
  };
  return { runner, running, spans, finish };
}

function req(worktree: string, sessionSeq: number, def: Partial<CheckDef>, extra: Partial<CheckRunRequest> = {}): CheckRunRequest {
  return {
    projectId: 'p1',
    sessionSeq,
    worktree,
    def: { name: 'e2e', run: 'npm run e2e', timeoutSec: 1800, continueOnFail: false, retryOnFlaky: 0, ...def },
    cacheDirs: [],
    sharedCache: {},
    ...extra,
  };
}

describe('CheckRunner + exclusive (AC-08-10 phía runner)', () => {
  it('hai session, e2e exclusive: db → không chồng thời gian; unit không exclusive vẫn song song; thời lượng tính từ lúc lấy khoá', async () => {
    const clock = { t: 1000 };
    const g = gatedRunner(clock);
    const home = tempDir('lock home ');
    const runners = createCheckRunners({ aidevHome: home, processRunner: g.runner, now: () => clock.t });
    const wtA = tempDir('lock a ');
    const wtB = tempDir('lock b ');
    const waits: unknown[] = [];
    const e2eA = runners.at(path.join(home, 'a')).run(req(wtA, 11, { exclusive: 'db' }));
    const e2eB = runners.at(path.join(home, 'b')).run(req(wtB, 12, { exclusive: 'db' }, { onWait: (h) => waits.push(h) }));
    const unitA = runners.at(path.join(home, 'a')).run(req(wtA, 11, { name: 'unit', run: 'npm test' }));
    const unitB = runners.at(path.join(home, 'b')).run(req(wtB, 12, { name: 'unit', run: 'npm test' }));
    await flush();
    // B đang chờ khoá: chỉ e2e của A và hai unit đang chạy.
    expect(g.running.map((x) => `${x.req.commandLine}@${x.req.cwd === wtA ? 'A' : 'B'}`).sort()).toEqual(['npm run e2e@A', 'npm test@A', 'npm test@B']);
    expect(waits).toEqual([{ sessionSeq: 11, check: 'e2e' }]);
    clock.t = 5000;
    await g.finish('npm run e2e', wtA);
    await g.finish('npm test', wtA);
    await g.finish('npm test', wtB);
    clock.t = 9000;
    await g.finish('npm run e2e', wtB);
    const [a, b] = await Promise.all([e2eA, e2eB, unitA, unitB]);
    const spanA = g.spans.find((s) => s.cmd === 'npm run e2e' && s.cwd === wtA);
    const spanB = g.spans.find((s) => s.cmd === 'npm run e2e' && s.cwd === wtB);
    expect(spanA && spanB && spanB.start >= spanA.end).toBe(true);
    expect(a?.durationMs).toBe(4000);
    // B chờ từ 1000 tới 5000 nhưng thời lượng chỉ tính từ lúc lấy khoá (5000 → 9000).
    expect(b?.durationMs).toBe(4000);
  });

  it('huỷ session khi đang chờ khoá → cancelled, không chạy lệnh; check lỗi / cleanTree ném lỗi vẫn nhả khoá', async () => {
    const clock = { t: 0 };
    const g = gatedRunner(clock);
    const home = tempDir('lock home ');
    let failClean = true;
    const runners = createCheckRunners({
      aidevHome: home,
      processRunner: g.runner,
      now: () => clock.t,
      cleanTree: () => (failClean ? Promise.reject(new Error('dirty_tree')) : Promise.resolve()),
    });
    const wt = tempDir('lock wt ');
    const r = runners.at(path.join(home, 'x'));
    await expect(r.run(req(wt, 1, { exclusive: 'db' }))).rejects.toThrow('dirty_tree');
    failClean = false;
    const first = r.run(req(wt, 2, { exclusive: 'db' }));
    const ac = new AbortController();
    const second = r.run(req(wt, 3, { exclusive: 'db' }), ac.signal);
    await flush();
    ac.abort();
    const cancelled = await second;
    expect(cancelled.status).toBe('cancelled');
    expect(fs.readFileSync(cancelled.outputPath, 'utf8')).toContain('huỷ trong lúc chờ khoá');
    expect(g.running).toHaveLength(1);
    await g.finish('npm run e2e', wt, { exitCode: 1 });
    expect((await first).status).toBe('failed');
    // Khoá đã nhả: lần sau chạy ngay.
    const third = r.run(req(wt, 4, { exclusive: 'db' }));
    await g.finish('npm run e2e', wt);
    expect((await third).status).toBe('passed');
  });

  it('exclusive: true → nhóm default: hai check khác tên cùng nhóm default không chạy đồng thời', async () => {
    const g = gatedRunner({ t: 0 });
    const home = tempDir('lock home ');
    const runners = createCheckRunners({ aidevHome: home, processRunner: g.runner });
    const wt = tempDir('lock wt ');
    const r = runners.at(path.join(home, 'x'));
    const one = r.run(req(wt, 1, { name: 'lint', run: 'npm run lint', exclusive: 'default' }));
    const two = r.run(req(wt, 2, { name: 'e2e', run: 'npm run e2e', exclusive: 'default' }));
    await flush();
    expect(g.running.map((x) => x.req.commandLine)).toEqual(['npm run lint']);
    await g.finish('npm run lint', wt);
    await g.finish('npm run e2e', wt);
    await Promise.all([one, two]);
  });
});
