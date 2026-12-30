// Ca đo thời gian, chạy sau và một mình (project `perf` ở vitest.config.ts, T-15-30).
import { describe, expect, it } from 'vitest';
import { addSession, env, P1, P2, pr, PR, setup, stepRun, workspace } from './helpers/tree.ts';

/**
 * Chạy `call` năm lần, trả kết quả và lần nhanh nhất (ms). Runner CI chạy nhiều file test cùng lúc nên một lần đo có thể gồm cả lúc
 * chờ CPU; mã chậm thật thì cả năm lần đều chậm.
 */
async function fastest<T>(call: () => Promise<T>): Promise<{ result: T; ms: number }> {
  let best: { result: T; ms: number } | undefined;
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    const result = await call();
    const ms = performance.now() - t0;
    if (!best || ms < best.ms) best = { result, ms };
  }
  return best as { result: T; ms: number };
}

type Tree = { projects: { roots: { childCount: number; children?: unknown[]; branch: string | null; prUrl: string | null }[] }[] };

describe('service-views/tree — thời gian lọc 1 000 session (F01 R7)', () => {
  it('AC-01-09 (NFR-02): 1 000 session, lọc theo từ khoá < 100 ms', async () => {
    setup();
    env.db.tx(() => {
      for (let i = 0; i < 1000; i++) addSession({ project: i % 2 ? P1 : P2, title: `Phiên số ${i} tính năng ${i % 7}`, request: 'yêu cầu dài '.repeat(20) });
    });
    await env.call('session.tree', { query: 'tính năng 3' });
    const { result: t, ms } = await fastest(() => env.call('session.tree', { query: 'tính năng 3' }));
    expect(t.projects.reduce((n, p) => n + p.roots.length, 0)).toBe(100);
    expect(ms).toBeLessThan(100);
  });

  it('AC-01-09 (NFR-02): 1 000 session có cha–con, lọc "Cần tôi" < 100 ms', async () => {
    setup();
    env.db.tx(() => {
      for (let i = 0; i < 250; i++) {
        const parent = addSession({ project: i % 2 ? P1 : P2, state: 'waiting', waitingFor: 'children', title: `Cha ${i}` });
        for (let k = 0; k < 3; k++) {
          addSession({ project: i % 2 ? P1 : P2, parent, state: k === 0 && i % 5 === 0 ? 'waiting' : 'running', waitingFor: k === 0 && i % 5 === 0 ? 'approval' : null });
        }
      }
    });
    await env.call('session.tree', { filter: 'needs_me' });
    const { result: roots, ms } = await fastest(async () => ((await env.call('session.tree', { filter: 'needs_me' })) as Tree).projects.flatMap((p) => p.roots));
    expect(roots).toHaveLength(50);
    expect(roots.every((r) => r.childCount === 3 && r.children?.length === 1)).toBe(true);
    expect(ms).toBeLessThan(100);
  });

  it('AC-01-09 (NFR-02), INV-11: 1 000 session có branch + nhiều lần chạy git.pr, lọc theo từ khoá < 100 ms (một truy vấn PR cho cả trang)', async () => {
    setup();
    env.db.tx(() => {
      for (let i = 0; i < 1000; i++) {
        const id = addSession({ project: i % 2 ? P1 : P2, workflow: 'pr', title: `Phiên số ${i} tính năng ${i % 7}`, request: 'yêu cầu dài '.repeat(20) });
        workspace(id, { branch: `aidev/dev-a/${i}-x` });
        stepRun(id, 'code', { text: 'xong' });
        stepRun(id, 'pr', pr('compare', 'https://github.example/o/r/compare/main...x'));
        stepRun(id, 'pr', pr('pr', `${PR}${i}`));
      }
    });
    await env.call('session.tree', { query: 'tính năng 3' });
    const { result, ms } = await fastest(() => env.call('session.tree', { query: 'tính năng 3' }));
    const t = result as Tree;
    const roots = t.projects.flatMap((p) => p.roots);
    expect(roots).toHaveLength(100);
    expect(roots.every((r) => r.prUrl?.startsWith(PR) && r.branch?.startsWith('aidev/dev-a/'))).toBe(true);
    expect(ms).toBeLessThan(100);
  });
});
