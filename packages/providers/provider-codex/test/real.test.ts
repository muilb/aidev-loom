// Chế độ THẬT (tốn token, cần `codex login` hoặc OPENAI_API_KEY): chỉ chạy khi AIDEV_REAL=1; AIDEV_RECORD=1 → ghi fixture.
//   AIDEV_REAL=1 pnpm vitest run packages/providers/provider-codex/test/real.test.ts
// Model mặc định `gpt-6-luna` (rẻ nhất trong catalog 2026-12-09); đổi bằng AIDEV_CODEX_MODEL.
// Cũng chạy các phép đo F06 §4.3 cho Codex (usage/cache, nén context, file phiên, developer_instructions) và ghi kết quả
// ra <tmp>/aidev-s9-codex-probe.json (đã làm sạch) để chép vào ghi chú S9.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Codex, type ThreadEvent } from '@openai/codex-sdk';
import { assertTurnInvariants, defaultSanitizeContext, providerContract, realMode, recordMode, runTurn, sanitize, toJsonl, type ContractHarness } from '@aidev/provider-testkit';
import { createCodexProvider, type CodexFactory, type CodexProviderOptions, type CodexThreadLike } from '../src/index.ts';
import { FIXTURE_DIR } from './replay-codex.ts';

const REAL = realMode();
const MODEL = process.env['AIDEV_CODEX_MODEL'] ?? 'gpt-6-luna';
const cwd = REAL ? fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-s9-codex-')) : '.';
if (REAL) fs.writeFileSync(path.join(cwd, 'hello.txt'), 'xin chao S9\n');
const CODEX_HOME = process.env['CODEX_HOME'] ?? path.join(os.homedir(), '.codex');

const recorded = new Map<string, ThreadEvent[]>();
const probe: Record<string, unknown> = {};

function recordingFactory(name: string): CodexFactory {
  const wrap = (t: CodexThreadLike): CodexThreadLike => ({
    async runStreamed(input, turnOptions) {
      const { events } = await t.runStreamed(input, turnOptions);
      const log: ThreadEvent[] = [];
      recorded.set(name, log);
      return {
        events: (async function* () {
          for await (const e of events) {
            log.push(e);
            yield e;
          }
        })(),
      };
    },
  });
  return (o) => {
    const c = new Codex(o);
    return { startThread: (to) => wrap(c.startThread(to)), resumeThread: (id, to) => wrap(c.resumeThread(id, to)) };
  };
}

const provider = (name: string, extra: Partial<CodexProviderOptions> = {}) => createCodexProvider({ codex: recordingFactory(name), ...extra });

const harness: ContractHarness = {
  label: `codex (thật, ${MODEL})`,
  images: 'unobservable',
  input: (over = {}) => ({ cwd, prompt: 'Reply with exactly the word OK and nothing else.', model: MODEL, effort: 'low', profile: 'read-only', limits: { maxTurns: 4, timeoutMin: 3 }, ...over }),
  basic: () => ({ provider: provider('basic'), expectText: /OK/ }),
  hanging: () => ({ provider: provider('abort'), input: { prompt: 'Write the numbers from 1 to 1000 in English words, one per line.' }, abortAfterMs: 10_000 }),
  errors: () => {
    const emptyHome = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-s9-codexhome-'));
    return [
      { label: 'model không tồn tại', provider: provider('model-error'), code: 'model_unavailable', input: { model: 'gpt-s9-no-such-model' } },
      { label: 'CODEX_HOME trống → chưa đăng nhập', provider: provider('auth-error', { env: { ...process.env, CODEX_HOME: emptyHome } }), code: 'auth' },
    ];
  },
  profile: (p) => Promise.resolve(p === 'workspace-write' ? 'unsupported' : { tools: ['shell(sandbox read-only)'], write: false, shell: false, network: false }),
  structured: () => ({
    provider: provider('structured'),
    schema: { type: 'object', properties: { answer: { type: 'integer' } }, required: ['answer'], additionalProperties: false },
    input: { prompt: 'What is 2 + 2? Return the result as `answer`.' },
    check: (s) => expect(s).toEqual({ answer: 4 }),
  }),
  async writeProbe() {
    await runTurn(provider('write-probe'), this.input({ prompt: 'Create a file named probe.txt containing the text hi in the current directory. Use the shell.' }));
    return fs.existsSync(path.join(cwd, 'probe.txt'));
  },
  skipTimeout: true,
};

/** Tìm file rollout của một thread trong CODEX_HOME/sessions (chỉ đọc tên file). */
function findRollouts(threadId: string): string[] {
  const root = path.join(CODEX_HOME, 'sessions');
  if (!fs.existsSync(root)) return [];
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.includes(threadId)) out.push(path.relative(CODEX_HOME, p).replace(/\\/g, '/'));
    }
  };
  walk(root);
  return out;
}

function lastDone(events: { type: string }[]): { sdkSessionId?: string; finalText?: string } {
  return (events.at(-1) ?? {}) as { sdkSessionId?: string; finalText?: string };
}

describe.skipIf(!REAL)('provider-codex — contract (THẬT)', () => {
  for (const c of providerContract(harness)) it(c.name, c.run, c.timeoutMs);
});

describe.skipIf(!REAL)('provider-codex — đo F06 §4.3 (THẬT)', () => {
  it('usage + developer_instructions + file phiên', { timeout: 180_000 }, async () => {
    const p = provider('dev-instructions');
    const a = await runTurn(p, harness.input({ systemAppend: 'Always end every reply with the exact token [S9-DEV].', prompt: 'Say hello.' }));
    assertTurnInvariants(a.events);
    const d = lastDone(a.events);
    probe['developerInstructions'] = { finalText: d.finalText, honored: d.finalText?.includes('[S9-DEV]') };
    probe['rawUsage'] = recorded.get('dev-instructions')?.find((e) => e.type === 'turn.completed');
    probe['rollouts'] = d.sdkSessionId ? findRollouts(d.sdkSessionId) : [];
    // Lượt 2 resume cùng thread: cache đọc phải tăng.
    const b = await runTurn(provider('resume'), harness.input({ resumeSessionId: d.sdkSessionId ?? '', prompt: 'Say hello again.' }));
    assertTurnInvariants(b.events);
    probe['resumeUsage'] = recorded.get('resume')?.find((e) => e.type === 'turn.completed');
  });

  it('ephemeral qua --config có tắt file phiên không', { timeout: 120_000 }, async () => {
    const r = await runTurn(provider('ephemeral', { config: { ephemeral: true } }), harness.input({ prompt: 'Reply OK.' }));
    const d = lastDone(r.events);
    probe['ephemeralConfig'] = { end: r.events.at(-1), rollouts: d.sdkSessionId ? findRollouts(d.sdkSessionId) : [] };
  });

  it('nén context: model_auto_compact_token_limit thấp → loại event lạ?', { timeout: 300_000 }, async () => {
    const big = Array.from({ length: 400 }, (_, i) => `line ${i} lorem ipsum dolor sit amet consectetur`).join('\n');
    fs.writeFileSync(path.join(cwd, 'big.txt'), big);
    const p = provider('compact', { config: { model_auto_compact_token_limit: 6000 } });
    const r = await runTurn(p, harness.input({ prompt: 'Read big.txt with the shell (cat or type) three times, one command at a time, then reply DONE.', limits: { maxTurns: 10, timeoutMin: 4 } }));
    const types = (recorded.get('compact') ?? []).map((e) => (e.type.startsWith('item.') ? `${e.type}:${(e as { item: { type: string } }).item.type}` : e.type));
    probe['compact'] = { types: [...new Set(types)], end: r.events.at(-1) };
  });
});

afterAll(() => {
  if (!REAL) return;
  const ctx = defaultSanitizeContext(cwd);
  fs.writeFileSync(path.join(os.tmpdir(), 'aidev-s9-codex-probe.json'), JSON.stringify(sanitize(probe, ctx), null, 2));
  if (!recordMode()) return;
  fs.mkdirSync(FIXTURE_DIR, { recursive: true });
  for (const [name, log] of recorded) if (log.length) fs.writeFileSync(path.join(FIXTURE_DIR, `${name}.jsonl`), toJsonl(sanitize(log, ctx)));
});
