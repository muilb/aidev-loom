// T-14-12 (F14 R20, AC-14-15): `aidev-cli decide eval` với dataset 100 dòng và provider giả; phần nói về request dùng adapter Jev
// thật với `fetch` bị thay. Không test nào ra mạng. Số trong báo cáo so với phép đếm riêng bằng số nguyên phần trăm.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DecisionProvider } from '@aidev/contracts';
import { EvalInputError, fakeDecisionProvider } from '@aidev/engine-host';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArgsError, EXIT_FAILED, EXIT_INPUT, EXIT_OK, parseEvalArgs, runCli, startCliEngine } from '../src/index.ts';
import { evalCommand } from '../src/decide-eval.ts';

const DATASET = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'decide-eval.jsonl');
const LINES = fs.readFileSync(DATASET, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { expected: boolean });
/** Có trong `state` của mọi dòng: không được xuất hiện ở stdout / stderr. */
const CONTENT = 'NOI-DUNG-MAU';
const POINT = ['--point', 'approval.scope_drift'];
/** P("có") của dòng thứ i, tính theo phần trăm. */
const percent = (i: number) => (i * 37) % 101;

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const f of cleanups.splice(0).reverse()) await f();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev eval '));
  cleanups.push(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }));
  return d;
}

/** `decisionProvider` vắng = Jev thật theo cài đặt mặc định (mạng phải bị thay trước). */
async function boot(decisionProvider?: DecisionProvider) {
  const cli = await startCliEngine({ env: { AIDEV_HOME: tmp() }, fakeAgent: false, git: null, ...(decisionProvider ? { decisionProvider } : {}) });
  cleanups.push(() => cli.close());
  return {
    db: cli.engine.services.db,
    async run(...argv: string[]) {
      const out: string[] = [];
      const err: string[] = [];
      const code = await runCli(['decide', 'eval', ...argv], cli.api, { out: (l) => out.push(l), err: (l) => err.push(l) }, cli.evaluator);
      expect([...out, ...err].join('\n')).not.toContain(CONTENT);
      return { code, out: out.join('\n'), err: err.join('\n') };
    },
  };
}

function dataset(...lines: string[]): string {
  const file = path.join(tmp(), 'd.jsonl');
  fs.writeFileSync(file, lines.join('\n'));
  return file;
}

const network = (reply: () => Response) => {
  const net = vi.fn((_url: string, _init: { body: string }) => Promise.resolve(reply()));
  vi.stubGlobal('fetch', net);
  vi.stubEnv('TYPESAFE_API_KEY', 'khoa-gia-cho-test');
  return net;
};

describe('aidev-cli decide eval (T-14-12)', () => {
  it('AC-14-15: dataset 100 dòng → coverage và độ chính xác cho 0.6…0.95, phân bố xác suất, độ trễ, token; mỗi dòng hỏi đúng một lần', async () => {
    const fake = await fakeDecisionProvider({
      script: LINES.map((_, i) => ({ answers: { eval: { p: percent(i) / 100 } }, usage: { inputTokens: 100 + i, outputTokens: 2 } })),
    });
    const ask = vi.fn<DecisionProvider['ask']>((req, signal) => fake.ask(req, signal));
    const e = await boot({ manifest: fake.manifest, status: () => fake.status(), ask });
    const r = await e.run(DATASET, ...POINT);
    expect(r.code).toBe(EXIT_OK);
    expect(LINES).toHaveLength(100);
    expect(ask).toHaveBeenCalledTimes(100);
    expect(r.err).toContain('100 câu hỏi qua provider fake (giả, không gửi request nào ra mạng)');

    const wrongAt70: number[] = [];
    for (const t of [60, 65, 70, 75, 80, 85, 90, 95]) {
      const said = LINES.flatMap(({ expected }, i) => (percent(i) >= t ? [{ i, ok: expected }] : percent(i) <= 100 - t ? [{ i, ok: !expected }] : []));
      const ok = said.filter((s) => s.ok).length;
      expect(r.out).toContain(`| ${t / 100} | ${said.length} | ${said.length.toFixed(1)} % | ${ok} | ${((ok / said.length) * 100).toFixed(1)} % |`);
      if (t === 70) wrongAt70.push(...said.filter((s) => !s.ok).map((s) => s.i + 1));
    }
    // Ngưỡng của ADR-010 cho điểm này là 0.7: nêu số dòng để mở dataset xem, không in nội dung.
    expect(wrongAt70.length).toBeGreaterThan(0);
    expect(r.out).toContain('- Ngưỡng hiện tại: 0.7 (active)');
    expect(r.out).toContain(`Tự quyết sai ở ngưỡng hiện tại: dòng ${wrongAt70.join(', ')}`);

    const top = LINES.map(({ expected }, i) => ({ p: Math.max(percent(i), 100 - percent(i)), ok: percent(i) >= 50 === expected }));
    for (const from of [0, 10, 20, 30, 40, 50, 60, 70, 80, 90]) {
      const bin = top.filter((x) => Math.min(90, Math.floor(x.p / 10) * 10) === from);
      expect(r.out).toContain(`| ${(from / 100).toFixed(1)}–${(from / 100 + 0.1).toFixed(1)} | ${bin.length} | ${bin.filter((x) => x.ok).length} |`);
    }
    expect(r.out).toMatch(/- Độ trễ: p50 \d+ ms, p95 \d+ ms/);
    expect(r.out).toContain(`- Token: vào ${LINES.reduce((n, _, i) => n + 100 + i, 0)}, ra 200`);
    // Đo thôi: không để lại quyết định hay event nào.
    expect(e.db.prepare('SELECT (SELECT COUNT(*) FROM decisions) AS d, (SELECT COUNT(*) FROM sessions) AS s').get()).toEqual({ d: 0, s: 0 });
  }, 60_000);

  it('Jev thật, không có --yes → báo số request và nơi nhận rồi dừng, 0 request', async () => {
    const net = network(() => new Response('{}', { status: 500 }));
    const e = await boot();
    const r = await e.run(DATASET, ...POINT);
    expect(r).toMatchObject({ code: EXIT_INPUT, out: '' });
    expect(r.err).toContain('sẽ gửi 100 request (tối đa 300 nếu phải thử lại) kèm nội dung dataset tới api.typesafe.ai, model jev-1.14.0');
    expect(r.err).toContain('--yes');
    expect(net).not.toHaveBeenCalled();
  }, 60_000);

  it('khoá sai → dừng sớm, không gửi hết dataset; báo cáo nói rõ chưa đủ, không in message của provider', async () => {
    const net = network(() => new Response(JSON.stringify({ detail: `Invalid API key ${CONTENT}` }), { status: 401 }));
    const e = await boot();
    const r = await e.run(DATASET, ...POINT, '--yes');
    expect(r.code).toBe(EXIT_FAILED);
    expect(net.mock.calls.length).toBeGreaterThan(0);
    expect(net.mock.calls.length).toBeLessThanOrEqual(4);
    expect(r.out).toContain(`Ví dụ: 100, có câu trả lời: 0, lỗi: ${net.mock.calls.length}, chưa gửi: ${100 - net.mock.calls.length}`);
    expect(r.out).toContain('Báo cáo chưa đủ: chỉ tính 0/100 ví dụ.');
    expect(r.out).toContain('- dòng 1: auth (HTTP 401)');
  }, 60_000);

  it('INV-12: secret trong dataset bị che trước khi gửi', async () => {
    const token = `ghp_${'a1B2'.repeat(9)}`;
    const net = network(() => new Response('{}', { status: 401 }));
    const e = await boot();
    await e.run(dataset(JSON.stringify({ expected: true, state: { task: 'x', diff: `+const t = "${token}";` } })), ...POINT, '--yes');
    expect(net).toHaveBeenCalledTimes(1);
    expect(net.mock.calls[0]?.[1].body).toContain('+const t =');
    expect(net.mock.calls[0]?.[1].body).not.toContain(token);
  }, 60_000);

  it('dataset hoặc điểm sai → mã 2, nêu số dòng, không chép nội dung, không hỏi Jev', async () => {
    const net = network(() => new Response('{}', { status: 500 }));
    const e = await boot();
    const good = JSON.stringify({ expected: true, state: { task: CONTENT, diff: CONTENT } });
    const cases: [string[], string][] = [
      // So cả câu: lỗi gốc của JSON.parse chép vài ký tự đầu của dòng.
      [[good, `${CONTENT} không phải JSON`], '"message":"dòng 2: không phải JSON"}'],
      [[good, '', JSON.stringify({ expected: CONTENT, state: { task: 'a', diff: 'b' } })], 'dòng 3: `expected` phải là true / false'],
      [[JSON.stringify({ expected: true, state: { task: CONTENT } })], 'dòng 1: thiếu `state.diff`'],
      [[JSON.stringify({ expected: true, state: { task: 'a', diff: 'b', [CONTENT]: 'c' } })], 'dòng 1: `state` chỉ gồm task, diff'],
      [[JSON.stringify([CONTENT])], 'dòng 1: cần object'],
      [[''], 'dataset không có ví dụ nào'],
    ];
    for (const [lines, message] of cases) {
      const r = await e.run(dataset(...lines), ...POINT, '--yes');
      expect(r).toMatchObject({ code: EXIT_INPUT, out: '' });
      expect(r.err).toContain(message);
    }
    expect((await e.run(DATASET, '--point', 'memory.same', '--yes')).err).toContain('điểm không chạy eval được');
    expect(await e.run(path.join(tmp(), 'khong-co.jsonl'), ...POINT, '--yes')).toMatchObject({ code: EXIT_INPUT });
    expect(net).not.toHaveBeenCalled();
  }, 60_000);

  it('tham số: thiếu dataset / --point, tham số lạ → ArgsError', () => {
    expect(parseEvalArgs(['decide', 'eval', 'a.jsonl', '--point', 'p'])).toEqual({ dataset: 'a.jsonl', point: 'p', yes: false, fakeAgent: false });
    for (const argv of [['decide'], ['decide', 'x'], ['decide', 'eval'], ['decide', 'eval', 'a'], ['decide', 'eval', '--point', 'p'], ['decide', 'eval', 'a', '--point'], ['decide', 'eval', 'a', 'b', '--point', 'p'], ['decide', 'eval', 'a', '--point', 'p', '--la']]) {
      expect(() => parseEvalArgs(argv), argv.join(' ')).toThrow(ArgsError);
    }
  });
});

it('INV-12: khoá trong câu lỗi của dataset bị che trước khi in', async () => {
  // Khoá giả dựng lúc chạy để secret-scan không báo nhầm.
  const key = `ghp_${'a1B2'.repeat(9)}`;
  const err: string[] = [];
  const evaluator = { prepare: () => { throw new EvalInputError(`dòng 1 hỏng: ${key}`); }, run: () => Promise.reject(new Error('không được chạy')) };
  expect(await evalCommand(evaluator, parseEvalArgs(['decide', 'eval', DATASET, ...POINT]), { out: () => {}, err: (l) => err.push(l) })).toBe(EXIT_INPUT);
  expect(err).toEqual([JSON.stringify({ error: 'invalid_dataset', message: 'dòng 1 hỏng: [REDACTED]' })]);
});
