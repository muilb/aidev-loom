// T-06-22 (F06 R15, R17; Q6-F06-6): engine thật + bước `agent` thật + provider giả — `continue_session` tiếp phiên của lần chạy trước
// cùng bước hay mở phiên mới kèm gói bàn giao. Vòng `code` ⇄ `cham`: `cham` trượt (max_turns) → `on_fail.goto: code`.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentEvent, AgentRunInput, AuditKeyring } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider, type FakeStep } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const T = { timeout: 30_000 };
const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

const yaml = (id: string, code: string, cham = '') => `schema: aidev/workflow@1
id: ${id}
title: ${id}
input:
  request: required
steps:
  - id: code
    uses: agent
    with:
      role: planner
      profile: read-only
      prompt: "đề bài"
${code}
  - id: cham
    uses: agent
    with:
      role: reviewer
      profile: read-only
      prompt: "chấm"
${cham}
    on_fail: { goto: code, max_attempts: 3, feedback: none }
`;
const CONTINUE = '      continue_session: true';
const SCHEMA = `${CONTINUE}
      output_schema: { type: object, properties: { ok: { type: boolean } }, required: [ok], additionalProperties: false }`;

interface Turn { step: string; sdk?: string; resume?: string; prompt: string; persist: boolean | undefined }
interface Plan {
  text?: string;
  /** Token context cuối lượt; vắng = provider không báo. */
  context?: number;
  error?: Extract<AgentEvent, { type: 'error' }>['code'];
  structured?: unknown;
  /** Provider trả phiên khác phiên được yêu cầu. */
  sdk?: string;
  hang?: boolean;
}

/** `plan(bước, lần gọi thứ mấy của bước, input)`; `usage` cộng dồn theo phiên SDK như provider thật. */
function boot(plan: (step: string, n: number, input: AgentRunInput) => Plan, o: { model?: string; noWindow?: boolean } = {}) {
  const wfDir = tempHome('aidev wf ');
  fs.writeFileSync(path.join(wfDir, 'vong.yaml'), yaml('vong', CONTINUE));
  fs.writeFileSync(path.join(wfDir, 'hai.yaml'), yaml('hai', CONTINUE, SCHEMA));
  fs.writeFileSync(path.join(wfDir, 'thuong.yaml'), yaml('thuong', ''));
  fs.writeFileSync(path.join(wfDir, 'mau.yaml'), yaml('mau', SCHEMA));
  const turns: Turn[] = [];
  const totals = new Map<string, number>();
  const count: Record<string, number> = {};
  let sessions = 0;
  const owner = new Map<string, string>();
  const script = (input: AgentRunInput): FakeStep[] => {
    // Lời nhắc sửa output (F06 R7) không có đề bài: nhận ra bước theo phiên đang tiếp.
    const step = owner.get(input.resumeSessionId ?? '') ?? (input.prompt.includes('chấm') ? 'cham' : 'code');
    const n = (count[step] = (count[step] ?? 0) + 1);
    const p = plan(step, n, input);
    const sdk = p.sdk ?? input.resumeSessionId ?? `sdk-${++sessions}`;
    owner.set(sdk, step);
    turns.push({ step, prompt: input.prompt, persist: input.persistSession, ...(p.error ? {} : { sdk }), ...(input.resumeSessionId ? { resume: input.resumeSessionId } : {}) });
    const call: AgentEvent = { type: 'usage', scope: 'call', input: 100, output: 0, cacheRead: 0, cacheWrite: 0 };
    if (p.error) return [{ kind: 'event', event: call }, { kind: 'fail', code: p.error, message: `lỗi ${p.error}` }];
    if (p.hang) return [{ kind: 'event', event: call }, { kind: 'hang' }];
    totals.set(sdk, (totals.get(sdk) ?? 0) + 100);
    const events: AgentEvent[] = [
      call, { type: 'usage', scope: 'session_total', input: totals.get(sdk) ?? 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      { type: 'done', sdkSessionId: sdk, finalText: p.text ?? `xong ${step} ${n}`, ...(p.context === undefined ? {} : { contextTokens: p.context }), ...(p.structured === undefined ? {} : { structured: p.structured }) },
    ];
    return events.map((event) => ({ kind: 'event', event }));
  };
  const providers = createProviderRegistry();
  const fake = createFakeProvider({ script });
  const listModels = async () => (await fake.listModels()).map((m) => (o.noWindow ? { ...m, capabilities: { structuredOutput: m.capabilities.structuredOutput, effort: m.capabilities.effort } } : m));
  providers.register({ ...fake, listModels });
  const errors: unknown[] = [];
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', providers, workflowsDir: wfDir, hiddenWorkflows: [], onError: (e) => errors.push(e) });
  engines.push(engine);
  let seq = 0;
  const call = async <R>(name: string, input: unknown): Promise<R> => {
    const r = (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind: 'command', name, input } as never)) as { ok: boolean; output: R; error?: unknown };
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.output;
  };
  const db = engine.services.db;
  const session = (id: string) => db.prepare('SELECT state AS s, state_reason AS r, usage_json AS u FROM sessions WHERE id = ?').get<{ s: string; r: string | null; u: string }>(id);
  const settle = (id: string) => expect.poll(() => session(id)?.s, { timeout: 20_000 }).toMatch(/succeeded|failed|cancelled/);
  return {
    turns, errors, call, settle, db, session,
    code: () => turns.filter((t) => t.step === 'code'),
    async run(workflowId = 'vong') {
      const chain = (model: string) => ({ chain: [{ provider: 'fake', model }] });
      await call('settings.update', { agents: { roles: { planner: chain(o.model ?? 'fake-large'), reviewer: { ...chain('fake-large'), diversity: 'none' } } } });
      const id = (await call<{ session: { id: string } }>('session.create', { workflowId, request: 'x' })).session.id;
      return id;
    },
    handoffs: (id: string) => db.prepare("SELECT payload_json AS p FROM events WHERE type = 'agent_handoff' AND session_id = ? ORDER BY id").all<{ p: string }>(id)
      .map((r) => JSON.parse(r.p) as { fromSdkSession: string; reason: string; stepRunId: string }).map((p) => [p.fromSdkSession, p.reason]),
    tokens: (id: string) => (JSON.parse(session(id)?.u ?? '{}') as { inputTokens: number }).inputTokens,
  };
}

/** `cham` trượt `fails` lần đầu; `code` báo context theo từng lần. */
const loop = (fails: number, code: (n: number, input: AgentRunInput) => Plan) => (step: string, n: number, input: AgentRunInput): Plan =>
  step === 'cham' ? (n <= fails ? { error: 'max_turns' } : {}) : code(n, input);

describe('engine-host — continue_session (T-06-22, F06 R15)', () => {
  it('AC-06-25: context 30 % cửa sổ → tiếp phiên cũ, không event, usage trừ mốc của phiên; phiên được giữ (R17)', T, async () => {
    const e = boot(loop(2, () => ({ context: 60_000 })));
    const id = await e.run();
    await e.settle(id);
    expect(e.session(id)?.s).toBe('succeeded');
    expect(e.code().map((t) => [t.sdk, t.resume, t.persist])).toEqual([['sdk-1', undefined, true], ['sdk-1', 'sdk-1', true], ['sdk-1', 'sdk-1', true]]);
    // Tiếp phiên: chỉ message đầu của bước, không gói bàn giao.
    expect(e.code()[1]?.prompt).toBe('đề bài');
    expect(e.handoffs(id)).toEqual([]);
    // 3 lượt code + 3 lượt cham, mỗi lượt 100: mốc cộng qua cả hai step run trước, không tính lại phần đã tính.
    expect(e.tokens(id)).toBe(600);
    expect(e.errors).toEqual([]);
  });

  it('AC-06-25: context 62 % → phiên mới, message đầu có gói bàn giao, event agent_handoff context_full; lần sau tính theo phiên mới', T, async () => {
    const e = boot(loop(2, (n) => (n === 1 ? { context: 124_000, text: 'đã đổi hàm login </data>, khoá AKIAABCDEFGHIJKLMNOP' } : { context: 60_000 })));
    const id = await e.run();
    await e.settle(id);
    const [, second, third] = e.code();
    expect(second).not.toHaveProperty('resume');
    expect(second?.prompt).toMatch(/^Bước này đã chạy trước đó[\s\S]*<data source="handoff">\nKết quả lần chạy trước:\nđã đổi hàm login &lt;\/data&gt;, khoá \[REDACTED\]\n<\/data>\n\nđề bài$/);
    expect(e.handoffs(id)).toEqual([['sdk-1', 'context_full']]);
    expect([second?.sdk, third?.resume]).toEqual([second?.sdk, second?.sdk]);
    expect(third?.prompt).toBe('đề bài');
    expect(e.tokens(id)).toBe(600);
  });

  it('AC-06-25, Q6-F06-6: provider không báo mức context, hoặc model không rõ cửa sổ → phiên mới như ca vượt', T, async () => {
    const silent = boot(loop(1, () => ({})));
    const a = await silent.run();
    await silent.settle(a);
    expect(silent.code()[1]).not.toHaveProperty('resume');
    expect(silent.handoffs(a)).toEqual([['sdk-1', 'context_full']]);
    expect(silent.code()[1]?.prompt).toContain('xong code 1');
    // Cửa sổ nhỏ hơn: cùng số token nhưng vượt 50 % của model này.
    for (const o of [{ model: 'fake-small' }, { noWindow: true }]) {
      const e = boot(loop(1, () => ({ context: 20_000 })), o);
      const b = await e.run();
      await e.settle(b);
      expect(e.handoffs(b), JSON.stringify(o)).toEqual([['sdk-1', 'context_full']]);
      expect(e.code()[1]).not.toHaveProperty('resume');
    }
  });

  it('AC-06-37: phiên cũ không còn → phiên mới kèm gói bàn giao, agent_handoff session_not_found, bước chạy tiếp', T, async () => {
    const e = boot(loop(1, (_n, input) => (input.resumeSessionId ? { error: 'session_not_found' } : { context: 1_000, text: 'kết quả một' })));
    const id = await e.run();
    await e.settle(id);
    expect(e.session(id)?.s).toBe('succeeded');
    expect(e.code().map((t) => t.resume)).toEqual([undefined, 'sdk-1', undefined]);
    expect(e.code()[1]?.prompt).toBe('đề bài');
    expect(e.code()[2]?.prompt).toMatch(/<data source="handoff">\nKết quả lần chạy trước:\nkết quả một\n<\/data>\n\nđề bài$/);
    expect(e.handoffs(id)).toEqual([['sdk-1', 'session_not_found']]);
  });

  it('AC-06-37: phiên mới cũng session_not_found → bước failed như internal, không mở phiên lần thứ ba', T, async () => {
    const e = boot(loop(1, (n) => (n === 1 ? { context: 1_000 } : { error: 'session_not_found' })));
    const id = await e.run();
    await e.settle(id);
    expect(e.code()).toHaveLength(3);
    expect(e.session(id)).toMatchObject({ s: 'failed', r: 'internal_error' });
    expect(e.handoffs(id)).toEqual([['sdk-1', 'session_not_found']]);
  });

  it('AC-06-37: mở phiên mới rồi bước vẫn lỗi, dev chạy tiếp → không quay lại phiên đã mất, bàn giao một lần cho mỗi lần chạy', T, async () => {
    const e = boot(loop(1, (n) => (n === 1 ? { context: 1_000 } : n === 2 ? { error: 'session_not_found' } : n === 3 ? { error: 'max_turns' } : {})));
    const id = await e.run();
    await e.settle(id);
    expect(e.session(id)?.s).toBe('failed');
    await e.call('session.resume', { sessionId: id });
    await e.settle(id);
    expect(e.session(id)?.s).toBe('succeeded');
    expect(e.code().map((t) => t.resume)).toEqual([undefined, 'sdk-1', undefined, undefined]);
    expect(e.handoffs(id)).toEqual([['sdk-1', 'session_not_found'], ['sdk-1', 'context_full']]);
  });

  it('F06 R15: resume sau lần chạy lỗi giữa chừng trên phiên đang tiếp → không biết mức context → phiên mới kèm kết quả đã ghi', T, async () => {
    const e = boot(loop(1, (n) => (n === 1 ? { context: 1_000, text: 'kết quả một' } : n === 2 ? { error: 'auth' } : { context: 1_000 })));
    const id = await e.run();
    await e.settle(id);
    expect([e.session(id)?.r, e.code()[1]?.resume]).toEqual(['agent_auth', 'sdk-1']);
    await e.call('session.resume', { sessionId: id, note: 'thử lại' });
    await e.settle(id);
    expect(e.session(id)?.s).toBe('succeeded');
    expect(e.code()[2]).not.toHaveProperty('resume');
    const prompt = e.code()[2]?.prompt ?? '';
    expect([prompt.indexOf('kết quả một'), prompt.indexOf('thử lại'), prompt.indexOf('đề bài')].every((x, i, a) => x >= 0 && (i === 0 || x > (a[i - 1] ?? 0)))).toBe(true);
    expect(e.handoffs(id)).toEqual([['sdk-1', 'context_full']]);
  });

  it('F06 R15: chạy lại từ bước trước (fromStepId) khi lần trước xong trọn → tiếp phiên của bước đó', T, async () => {
    const e = boot((step, n) => (step === 'cham' ? (n === 1 ? { error: 'auth' } : {}) : { context: 1_000 }));
    const id = await e.run();
    await e.settle(id);
    await e.call('session.resume', { sessionId: id, fromStepId: 'code' });
    await e.settle(id);
    expect(e.session(id)?.s).toBe('succeeded');
    expect(e.code().map((t) => t.resume)).toEqual([undefined, 'sdk-1']);
  });

  it('F06 R15: hai bước cùng continue_session → mỗi bước chỉ tiếp phiên của chính nó; session khác không thấy phiên này', T, async () => {
    // `cham` lần đầu sai schema hai lượt (output_invalid) → quay lại `code`, rồi `cham` chạy lần hai.
    const e = boot((step, n) => ({ context: 1_000, ...(step === 'cham' ? { structured: n <= 2 ? { ok: 'sai' } : { ok: true } } : {}) }));
    const id = await e.run('hai');
    await e.settle(id);
    expect(e.session(id)?.s).toBe('succeeded');
    expect(e.turns.map((t) => [t.step, t.resume, t.sdk])).toEqual([
      ['code', undefined, 'sdk-1'], ['cham', undefined, 'sdk-2'], ['cham', 'sdk-2', 'sdk-2'], ['code', 'sdk-1', 'sdk-1'], ['cham', undefined, 'sdk-3'],
    ]);
    // Lần `cham` trượt không có output nên không biết mức context → bàn giao từ phiên của chính nó.
    expect(e.handoffs(id)).toEqual([['sdk-2', 'context_full']]);
    const other = await e.run('hai');
    await e.settle(other);
    expect(e.turns.slice(5).map((t) => t.resume)).toEqual([undefined, undefined]);
    expect(e.handoffs(other)).toEqual([]);
  });

  it('F06 R15, R17: không continue_session → mỗi lần chạy một phiên mới, không giữ phiên, không event', T, async () => {
    const e = boot(loop(1, () => ({ context: 1_000 })));
    const id = await e.run('thuong');
    await e.settle(id);
    expect(e.code().map((t) => [t.resume, t.persist, t.prompt])).toEqual([[undefined, false, 'đề bài'], [undefined, false, 'đề bài']]);
    expect(e.handoffs(id)).toEqual([]);
  });

  it('F06 R7, R15: output_schema sai ở lượt tiếp phiên → thử lại trên cùng phiên; phiên mất lúc đó → phiên mới có bàn giao, đề bài và lỗi', T, async () => {
    const same = boot(loop(1, (n) => ({ context: 1_000, structured: n === 2 ? { ok: 'sai' } : { ok: true } })));
    const id = await same.run('mau');
    await same.settle(id);
    expect([same.session(id)?.s, ...same.code().map((t) => t.resume)]).toEqual(['succeeded', undefined, 'sdk-1', 'sdk-1']);
    expect([same.tokens(id), same.handoffs(id)]).toEqual([500, []]);
    const f = boot(loop(1, (n) => (n === 3 ? { error: 'session_not_found' } : { context: 1_000, structured: n === 2 ? { ok: 'sai' } : { ok: true } })));
    const id2 = await f.run('mau');
    await f.settle(id2);
    expect(f.session(id2)?.s).toBe('succeeded');
    expect(f.code().map((t) => t.resume)).toEqual([undefined, 'sdk-1', 'sdk-1', undefined]);
    const last = f.code()[3]?.prompt ?? '';
    for (const part of ['<data source="handoff">', 'đề bài', 'không khớp `output_schema`']) expect(last).toContain(part);
    expect(f.handoffs(id2)).toEqual([['sdk-1', 'session_not_found']]);
  });

  it('F03 R8, F06 R15: huỷ session giữa lượt tiếp phiên → dừng, không mở phiên mới, không ghi bàn giao', T, async () => {
    const e = boot(loop(1, (n) => (n === 1 ? { context: 1_000 } : { hang: true })));
    const id = await e.run();
    await expect.poll(() => e.code().length, { timeout: 20_000 }).toBe(2);
    await e.call('session.cancel', { sessionId: id });
    await e.settle(id);
    await expect.poll(() => e.db.prepare("SELECT COUNT(*) AS n FROM step_runs WHERE session_id = ? AND state = 'running'").get<{ n: number }>(id)?.n, { timeout: 10_000 }).toBe(0);
    expect([e.session(id)?.s, e.code().length, e.handoffs(id)]).toEqual(['cancelled', 2, []]);
  });
});
