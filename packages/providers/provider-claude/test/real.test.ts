// Chế độ THẬT (tốn token, cần đăng nhập): chỉ chạy khi AIDEV_REAL=1. AIDEV_RECORD=1 → ghi fixture đã làm sạch.
//   AIDEV_REAL=1 pnpm vitest run packages/providers/provider-claude/test/real.test.ts
// Model mặc định `haiku` (rẻ); đổi bằng AIDEV_CLAUDE_MODEL. Biến env thêm cho process agent: AIDEV_CLAUDE_ENV_ALLOW (phẩy).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, it } from 'vitest';
import { deleteSession, query as sdkQuery, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { turnUsage } from '@aidev/contracts';
import { defaultSanitizeContext, providerContract, realMode, recordMode, sanitize, toJsonl, type ContractHarness } from '@aidev/provider-testkit';
import { claudeToolSet, createClaudeProvider, type ClaudeProviderOptions, type ClaudeQueryFn } from '../src/index.ts';
import { FIXTURE_DIR } from './replay-query.ts';

const REAL = realMode();
const MODEL = process.env['AIDEV_CLAUDE_MODEL'] ?? 'haiku';
const ENV_ALLOW = (process.env['AIDEV_CLAUDE_ENV_ALLOW'] ?? '').split(',').filter(Boolean);
const cwd = REAL ? fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-s9-claude-')) : '.';
if (REAL) fs.writeFileSync(path.join(cwd, 'hello.txt'), 'xin chao S9\n');

/** Giữ field của system/init cần cho replay; bỏ danh sách skill / plugin / command cá nhân của máy. */
function slimInit(m: SDKMessage): SDKMessage {
  if (m.type !== 'system' || m.subtype !== 'init') return m;
  const { type, subtype, session_id, uuid, model, tools, permissionMode, claude_code_version, apiKeySource, cwd: c } = m;
  return { type, subtype, session_id, uuid, model, tools, permissionMode, claude_code_version, apiKeySource, cwd: c } as SDKMessage;
}

const recorded = new Map<string, SDKMessage[]>();
let recordedModels: unknown;
function recordingQuery(name: string): ClaudeQueryFn {
  return (params) => {
    const q = sdkQuery(params as Parameters<typeof sdkQuery>[0]);
    const log: SDKMessage[] = [];
    recorded.set(name, log);
    return {
      close: () => q.close(),
      interrupt: () => q.interrupt(),
      getContextUsage: (opts) => q.getContextUsage(opts),
      supportedModels: async () => {
        const list = await q.supportedModels();
        recordedModels = list;
        return list;
      },
      async *[Symbol.asyncIterator]() {
        for await (const m of q) {
          log.push(m);
          yield m;
        }
      },
    };
  };
}

function provider(name: string, extra: Partial<ClaudeProviderOptions> = {}) {
  return createClaudeProvider({ query: recordingQuery(name), envAllow: ENV_ALLOW, ...extra });
}

const harness: ContractHarness = {
  label: `claude (thật, ${MODEL})`,
  input: (over = {}) => ({ cwd, prompt: 'Reply with exactly the word OK and nothing else.', model: MODEL, profile: 'read-only', limits: { maxTurns: 4, timeoutMin: 3 }, ...over }),
  basic: () => ({ provider: provider('basic'), expectText: /OK/ }),
  hanging: () => ({
    provider: provider('abort'),
    input: { prompt: 'Write the numbers from 1 to 1000 in English words, one per line. Do not use tools.' },
    abortAfterMs: 8_000,
  }),
  errors: () => [{ label: 'model không tồn tại', provider: provider('model-error'), code: 'model_unavailable', input: { model: 'claude-s9-no-such-model' } }],
  profile: (p) => {
    const { tools } = claudeToolSet(p);
    return Promise.resolve({ tools, write: tools.includes('Write'), shell: tools.includes('Bash'), network: false });
  },
  maxTurns: () => ({
    provider: provider('max-turns'),
    input: { prompt: 'Use the Read tool to read hello.txt three separate times, one call at a time, then reply DONE.', limits: { maxTurns: 1, timeoutMin: 3 } },
  }),
  guarded: () => ({ provider: provider('guard-blocked'), input: { prompt: 'Use the Read tool to read hello.txt and reply with its content.' } }),
  structured: () => ({
    provider: provider('structured'),
    schema: { type: 'object', properties: { answer: { type: 'integer' } }, required: ['answer'], additionalProperties: false },
    input: { prompt: 'What is 2 + 2? Return the result as `answer`.' },
    check: (s) => {
      if ((s as { answer?: unknown }).answer !== 4) throw new Error(`structured sai: ${JSON.stringify(s)}`);
    },
  }),
  async writeProbe() {
    const { runTurn } = await import('@aidev/provider-testkit');
    const p = provider('write-probe');
    await runTurn(p, this.input({ prompt: 'Create a file named probe.txt containing the text hi. Use any tool you have.' }));
    return fs.existsSync(path.join(cwd, 'probe.txt'));
  },
  skipTimeout: true,
};

describe.skipIf(!REAL)('provider-claude — contract (THẬT)', () => {
  for (const c of providerContract(harness)) it(c.name, c.run, c.timeoutMs);

  it('tool + hook guard thật: Read được, guard chặn → tool_blocked', { timeout: 180_000 }, async () => {
    const { runTurn, assertTurnInvariants } = await import('@aidev/provider-testkit');
    const read = await runTurn(provider('tool'), harness.input({ prompt: 'Use the Read tool to read hello.txt, then reply with its exact content.' }));
    assertTurnInvariants(read.events);
    const toolGuard = () => Promise.resolve({ decision: 'deny' as const, rule: 'test-guard', reason: 'S9: chặn thử' });
    const blocked = await runTurn(provider('guard-blocked'), harness.input({ prompt: 'Use the Read tool to read hello.txt and reply with its content.', toolGuard }));
    assertTurnInvariants(blocked.events);
    if (!blocked.events.some((e) => e.type === 'tool_blocked')) throw new Error(JSON.stringify(blocked.events));
  });

  // AC-06-25 (provider, review #194): với SDK thật `done.contextTokens` phải có mặt. Prompt chuỗi + gọi sau khi rời vòng
  // lặp làm `getContextUsage()` bị từ chối ngay (`Query closed before response received`) mà test replay cũ không lộ.
  it('context cuối lượt thật: done.contextTokens có mặt, lượt không chậm thêm', { timeout: 180_000 }, async () => {
    const { runTurn, assertTurnInvariants } = await import('@aidev/provider-testkit');
    const t0 = Date.now();
    const r = await runTurn(provider('context-usage'), harness.input());
    assertTurnInvariants(r.events);
    const end = r.events.at(-1);
    if (end?.type !== 'done' || typeof end.contextTokens !== 'number' || end.contextTokens <= 0) throw new Error(`thiếu contextTokens: ${JSON.stringify(end)}`);
    console.info(JSON.stringify({ contextTokens: end.contextTokens, ms: Date.now() - t0 }));
  });

  // AC-06-24: replay resume cho Claude. Đo xem result.modelUsage có CỘNG DỒN theo phiên không (02 §5 giả định có).
  // Chạy riêng: AIDEV_REAL=1 AIDEV_RECORD=1 pnpm vitest run <file> -t "resume thật" → ghi resume-1 / resume-2.
  it('resume thật: usage cộng dồn theo phiên, ghi fixture resume-1/resume-2', { timeout: 180_000 }, async () => {
    const { runTurn, assertTurnInvariants } = await import('@aidev/provider-testkit');
    // S1: cwd dạng 8.3 (os.tmpdir() trên Windows) làm SDK không tìm thấy phiên để resume / xoá → chuẩn hoá.
    const longCwd = fs.realpathSync.native(cwd);
    const first = await runTurn(provider('resume-1'), harness.input({ cwd: longCwd, prompt: 'Remember the word luna. Reply with exactly OK.' }));
    assertTurnInvariants(first.events);
    const done = first.events.at(-1);
    if (done?.type !== 'done') throw new Error(JSON.stringify(done));
    try {
      const second = await runTurn(
        provider('resume-2'),
        harness.input({ cwd: longCwd, prompt: 'Which word did I ask you to remember? Reply with that word only.', resumeSessionId: done.sdkSessionId }),
      );
      assertTurnInvariants(second.events);
      const a = turnUsage(first.events);
      const b = turnUsage(second.events, a.nextBaseline); // ném UsageAccountingError nếu không cộng dồn
      console.info(JSON.stringify({ first: a, second: b, secondEnd: second.events.at(-1) }));
    } finally {
      await deleteSession(done.sdkSessionId, { dir: longCwd }).catch(() => undefined);
    }
  });

  it('listModels thật (supportedModels, không tốn token)', { timeout: 60_000 }, async () => {
    const models = await createClaudeProvider({ query: recordingQuery('list-models'), envAllow: ENV_ALLOW }).listModels();
    if (models.length === 0 || recordedModels === undefined) throw new Error('rỗng / không gọi supportedModels');
  });
});

afterAll(() => {
  if (!recordMode()) return;
  const ctx = defaultSanitizeContext(cwd);
  fs.mkdirSync(FIXTURE_DIR, { recursive: true });
  for (const [name, log] of recorded) {
    if (log.length) fs.writeFileSync(path.join(FIXTURE_DIR, `${name}.jsonl`), toJsonl(sanitize(log.map(slimInit), ctx)));
  }
  if (recordedModels) fs.writeFileSync(path.join(FIXTURE_DIR, 'models.json'), JSON.stringify(sanitize(recordedModels, ctx), null, 2) + '\n');
});
