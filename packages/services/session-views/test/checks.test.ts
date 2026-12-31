// T-03-10: `session.checks` (F03 R6, F08 §6) — tab Kiểm tra / thẻ duyệt: step run của bước `check` / `policy`, mới nhất
// trước, lọc `stepRunId`, cursor, ≤ 50 mỗi trang, mặc định 20 (INV-11); đuôi output ≤ 16 KB qua `CheckOutputPort` giả.
import { ApiFailure, CHECK_OUTPUT_TAIL_MAX_BYTES, CheckRunViewSchema, pageSchema, utf8Bytes, type CheckRunView } from '@aidev/contracts';
import { harness, type Harness } from '@aidev/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { CheckOutputPort } from '../src/checks.ts';
import { registerSessionViewHandlers } from '../src/index.ts';

const SESSION = '01JF0000000000000000000C01';
const OTHER = '01JF0000000000000000000C02';
const SHA = 'c'.repeat(40);
const OUT = (name: string) => `C:\\Users\\dev\\.aidev\\sessions\\${SESSION}\\checks\\${name}.log`;

let h: Harness | undefined;
afterEach(() => {
  h?.db.close();
  h = undefined;
});

const STEPS = [
  { id: 'code', uses: 'agent', with: { role: 'coder', profile: 'read-only', prompt: 'x' } },
  { id: 'test', uses: 'check', with: {} },
  { id: 'policy', uses: 'policy' },
  { id: 'pr', uses: 'git.pr' },
];

type Calls = [string, string, number][];
let snapSeq = 0;
function seed(port?: CheckOutputPort): Harness {
  h = harness();
  registerSessionViewHandlers(h.router, port ? { checkOutput: port } : {});
  const hash = `snap-checks-${++snapSeq}`;
  const wf = { schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', steps: STEPS };
  h.db.prepare('INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES (?, ?, 1)')
    .run(hash, JSON.stringify({ isolationLevel: 'A', source: 'built-in', workflow: wf }));
  for (const id of [SESSION, OTHER]) {
    h.db.prepare(`INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at)
      VALUES (?, ?, ?, 't', '{}', 'running', 1, 1)`).run(id, id === SESSION ? 1 : 2, hash);
  }
  return h;
}

/** Port giả: ghi lại lời gọi, trả đuôi theo tên file. */
function fakePort(tails: Record<string, { text: string; truncated: boolean } | null | Error>): { port: CheckOutputPort; calls: Calls } {
  const calls: Calls = [];
  const port: CheckOutputPort = {
    tail: (sessionId, outputPath, maxBytes) => {
      calls.push([sessionId, outputPath, maxBytes]);
      const t = tails[outputPath];
      return t instanceof Error ? Promise.reject(t) : Promise.resolve(t ?? null);
    },
  };
  return { port, calls };
}

const result = (name: string, more: Record<string, unknown> = {}) => ({
  name, status: 'passed', exitCode: 0, durationMs: 12, summary: null, findings: [], outputPath: OUT(name), cached: false, flaky: false, ...more,
});
const checkOutput = (...names: string[]) => ({ checkedSha: SHA, results: names.map((n) => result(n)) });
const policyOutput = { checkedSha: SHA, violations: [{ rule: 'protected_paths', file: '.github/ci.yml', detail: 'sửa file bảo vệ', heuristic: false }], overridden: false };

let runSeq = 0;
function run(x: Harness, stepId: string, output: unknown, more: { session?: string; state?: string; raw?: string } = {}): string {
  const id = `01JF00000000000000000R${String(++runSeq).padStart(4, '0')}`;
  const json = more.raw ?? (output === null ? null : JSON.stringify(output));
  x.db.prepare('INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, started_at, ended_at, output_json) VALUES (?, ?, ?, ?, 1, ?, 10, 20, ?)')
    .run(id, more.session ?? SESSION, stepId, runSeq, more.state ?? 'passed', json);
  return id;
}

const Page = pageSchema(CheckRunViewSchema, 50);
async function page(input: Record<string, unknown> = {}): Promise<{ items: CheckRunView[]; nextCursor: string | null }> {
  // Đầu ra luôn đúng contract (không lộ `outputPath`, đuôi ≤ 16 KB).
  return Page.parse(await h?.call('session.checks', { sessionId: SESSION, ...input }));
}
const failure = (p: Promise<unknown>) => p.then(() => { throw new Error('phải lỗi'); }, (e: unknown) => {
  expect(e).toBeInstanceOf(ApiFailure);
  return (e as ApiFailure).error;
});
const checkResults = (v: CheckRunView | undefined) => (v?.uses === 'check' ? v.output?.results ?? [] : []);

describe('service-session-views/checks — session.checks (T-03-10, F03 R6)', () => {
  it('F03 R6: chỉ step run của bước check / policy, mới nhất trước; policy `auto`; output F08 §6 bỏ outputPath, thêm đuôi qua port', async () => {
    const { port, calls } = fakePort({ [OUT('unit')]: { text: 'ok 3 tests\n', truncated: false }, [OUT('lint')]: { text: '…\n0 problems', truncated: true } });
    const x = seed(port);
    run(x, 'code', { finalText: 'xong' });
    const t1 = run(x, 'test', checkOutput('unit', 'lint'), { state: 'failed' });
    run(x, 'pr', { url: 'https://example.test/pr/1' });
    const p1 = run(x, 'policy', policyOutput);
    run(x, 'test', checkOutput('unit'), { session: OTHER });
    const out = await page();
    expect(out.nextCursor).toBeNull();
    expect(out.items.map((i) => [i.stepRunId, i.stepId, i.uses, i.auto, i.state])).toEqual([
      [p1, 'policy', 'policy', true, 'passed'],
      [t1, 'test', 'check', false, 'failed'],
    ]);
    expect(out.items[0]).toMatchObject({ attempt: 4, startedAt: 10, endedAt: 20, output: policyOutput });
    const [unit, lint] = checkResults(out.items[1]);
    expect(unit).toEqual({ ...result('unit'), outputPath: undefined, outputTail: 'ok 3 tests\n', outputTruncated: false });
    expect(unit && 'outputPath' in unit).toBe(false);
    expect(lint).toMatchObject({ name: 'lint', outputTail: '…\n0 problems', outputTruncated: true });
    expect(calls).toEqual([[SESSION, OUT('unit'), CHECK_OUTPUT_TAIL_MAX_BYTES], [SESSION, OUT('lint'), CHECK_OUTPUT_TAIL_MAX_BYTES]]);
  });

  it('INV-11: mặc định 20 mỗi trang, cursor đi tiếp không trùng không sót; limit > 50 bị từ chối', async () => {
    const x = seed();
    const ids = Array.from({ length: 23 }, () => run(x, 'test', checkOutput('unit'))).reverse();
    const first = await page();
    expect(first.items.map((i) => i.stepRunId)).toEqual(ids.slice(0, 20));
    expect(first.nextCursor).not.toBeNull();
    const second = await page({ cursor: first.nextCursor });
    expect(second.items.map((i) => i.stepRunId)).toEqual(ids.slice(20));
    expect(second.nextCursor).toBeNull();
    const small = await page({ limit: 5 });
    expect(small.items).toHaveLength(5);
    expect((await page({ limit: 50 })).items).toHaveLength(23);
    await expect(page({ limit: 51 })).rejects.toThrow(/<=50/); // contract chặn trước handler
    expect((await failure(page({ cursor: 'không-phải-cursor' }))).code).toBe('invalid_input');
  });

  it('F03 R2 → R6: `stepRunId` chỉ trả lần chạy đó; step run của bước khác loại / session khác → rỗng', async () => {
    const x = seed();
    run(x, 'test', checkOutput('unit'));
    const t2 = run(x, 'test', checkOutput('unit'));
    const code = run(x, 'code', { finalText: 'x' });
    const other = run(x, 'test', checkOutput('unit'), { session: OTHER });
    expect((await page({ stepRunId: t2 })).items.map((i) => i.stepRunId)).toEqual([t2]);
    expect((await page({ stepRunId: code })).items).toEqual([]);
    expect((await page({ stepRunId: other })).items).toEqual([]);
  });

  it('F08 §6: step run chưa xong / output sai dạng → output null; trường ngoài contract (gitConfig, untrustedCommand) không lên', async () => {
    const x = seed();
    const running = run(x, 'test', null, { state: 'running' });
    const broken = run(x, 'test', null, { raw: '{không phải json' });
    const wrong = run(x, 'policy', { checkedSha: 'ngắn', violations: [], overridden: false });
    const extra = run(x, 'test', { ...checkOutput('unit'), gitConfig: { changes: [] }, untrustedCommand: { files: [] } });
    const byId = new Map((await page()).items.map((i) => [i.stepRunId, i]));
    expect(byId.get(running)?.output).toBeNull();
    expect(byId.get(broken)?.output).toBeNull();
    expect(byId.get(wrong)?.output).toBeNull();
    expect(byId.get(extra)?.output).toEqual({ checkedSha: SHA, results: [{ ...result('unit'), outputPath: undefined, outputTail: null, outputTruncated: false }] });
  });

  it('INV-12: chưa nối port (engine-host trước T-03-12) → query vẫn có, `outputTail: null`; port trả null / lỗi → null', async () => {
    let x = seed();
    run(x, 'test', checkOutput('unit'));
    expect(checkResults((await page()).items[0])).toMatchObject([{ outputTail: null, outputTruncated: false }]);
    h?.db.close();
    const { port } = fakePort({ [OUT('gone')]: null, [OUT('outside')]: new Error('đường dẫn ngoài thư mục session') });
    x = seed(port);
    run(x, 'test', checkOutput('gone', 'outside'));
    expect(checkResults((await page()).items[0]).map((r) => [r.name, r.outputTail, r.outputTruncated])).toEqual([['gone', null, false], ['outside', null, false]]);
  });

  it('INV-11: port trả quá 16 KB → giữ 16 KB cuối, không cắt đôi ký tự, `outputTruncated`', async () => {
    const text = `ĐẦU-BỊ-BỎ ${'é'.repeat(CHECK_OUTPUT_TAIL_MAX_BYTES)} CUỐI`;
    const { port } = fakePort({ [OUT('big')]: { text, truncated: false } });
    const x = seed(port);
    run(x, 'test', checkOutput('big'));
    const [big] = checkResults((await page()).items[0]);
    expect(big?.outputTruncated).toBe(true);
    expect(big?.outputTail?.endsWith(' CUỐI')).toBe(true);
    expect(big?.outputTail?.includes('ĐẦU')).toBe(false);
    expect(big?.outputTail?.startsWith('\uFFFD')).toBe(false);
    expect(utf8Bytes(big?.outputTail ?? '')).toBeLessThanOrEqual(CHECK_OUTPUT_TAIL_MAX_BYTES);
    expect(utf8Bytes(big?.outputTail ?? '')).toBeGreaterThan(CHECK_OUTPUT_TAIL_MAX_BYTES - 2);
  });

  it('session không có → not_found', async () => {
    seed();
    expect((await failure(page({ sessionId: '01JF0000000000000000000C99' }))).code).toBe('not_found');
  });
});
