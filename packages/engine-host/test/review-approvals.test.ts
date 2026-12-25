// T-09-03: `service-review` thật nối vào engine (F09): `ReviewPort` tạo / đọc `approvals`, `approval.decide`,
// `input.submit({approvalId, values})` qua router IPC; session có bước approval / input → `waiting` → quyết định → chạy
// tiếp tới bước agent (provider-fake). Step `approval` / `input` thật (T-09-06); `check` / `decide` là bước thử gọi `ctx.human`.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type AuditKeyring, COMMENT_MAX_CHARS } from '@aidev/contracts';
import { createProviderRegistry, EVENT_TEXT_CUT, eventText, runtimeOf, stepRegistry, type StepType } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { createReviewPort } from '@aidev/service-review';
import { BUILTIN_STEP_TYPES } from '@aidev/steps';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { echoScript, type Engine, startEngine, WORKFLOWS_DIR } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const FAKE_CHAIN = { agents: { roles: { assistant: { chain: [{ provider: 'fake', model: 'fake-large' }] } } } };
const DECISION_ID = '01JFDEC0000000000000000001';

const WORKFLOW = `schema: aidev/workflow@1
id: human-flow
title: Người tham gia
steps:
  - id: ask
    uses: input
    with:
      question: "Chọn phạm vi test"
      schema: { scope: { type: enum, values: [smoke, full] } }
  - id: approve
    uses: approval
    with:
      title: "Duyệt thay đổi"
      show: [diff, checks]
      expires_in: 2h
  - id: reply
    uses: agent
    with:
      role: assistant
      profile: chat
      prompt: "scope={{ steps.ask.output.scope }}"
`;
// Bước thử thế chỗ `check`, không phải `policy`: khai `policy` tay bị từ chối (02 §3.8 quy tắc 6, T-08-08).
const POLICY_WORKFLOW = `schema: aidev/workflow@1
id: policy-flow
title: Override policy
steps:
  - id: guard
    uses: check
    with: { checks: [unit] }
`;
const SHA = 'a'.repeat(40);
const DECISION_WORKFLOW = `schema: aidev/workflow@1
id: decision-flow
title: Quyết định lên người
steps:
  - id: pick
    uses: decide
    with: { state: x, question: { type: noul, instructions: q }, on_uncertain: human }
`;

/** Bước thử `check` (policy_override, quy tắc 6) và `decide` (T-14-08 cài thật): chỉ gọi `ctx.human`. `approval` / `input` là bước thật (T-09-06). */
function humanStep(id: string, run: StepType['run']): StepType {
  return { id, parseConfig: (raw) => raw ?? {}, defaults: { timeoutMin: 1, resumable: true, writes: false }, run };
}
const TEST_STEPS: StepType[] = [
  humanStep('check', (ctx) => Promise.resolve(ctx.human.requestApproval({
    kind: 'policy_override', title: 'Vi phạm policy',
    payload: { checkedSha: SHA, violations: [{ rule: 'protected_paths', file: 'a.ts', detail: 'sửa file cấm', heuristic: false }] },
  }))),
  humanStep('decide', (ctx) => Promise.resolve(ctx.human.requestInput({
    kind: 'decision', question: 'Có cần chạy test đầy đủ không?', schema: {},
    payload: { decisionId: DECISION_ID, point: 'step:pick', options: [{ label: 'yes', probability: 0.6 }, { label: 'no', probability: null }] },
  }))),
];

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

async function boot() {
  const errors: unknown[] = [];
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ script: echoScript }));
  const dir = path.join(tempHome('aidev resources '), WORKFLOWS_DIR);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'human-flow.yaml'), WORKFLOW);
  fs.writeFileSync(path.join(dir, 'decision-flow.yaml'), DECISION_WORKFLOW);
  fs.writeFileSync(path.join(dir, 'policy-flow.yaml'), POLICY_WORKFLOW);
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', providers, workflowsDir: dir, onError: (e) => errors.push(e) });
  engines.push(engine);
  const rt = runtimeOf(engine.services);
  if (!rt) throw new Error('chưa gắn runtime');
  const custom = new Set(TEST_STEPS.map((s) => s.id));
  rt.steps = stepRegistry([...BUILTIN_STEP_TYPES.filter((s) => !custom.has(s.id)), ...TEST_STEPS]);
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as {
      ok: boolean; output?: Record<string, unknown>; error?: { code: string; reason?: string; fieldErrors?: Record<string, string> };
    };
  await call('command', 'settings.update', FAKE_CHAIN);
  const db = engine.services.db;
  const approval = (sessionId: string) =>
    db.prepare(`SELECT id, kind, state, decision, comment, payload_json AS p FROM approvals WHERE session_id = ? ORDER BY id DESC LIMIT 1`)
      .get<{ id: string; kind: string; state: string; decision: string | null; comment: string | null; p: string }>(sessionId);
  const events = (sessionId: string, type: string) =>
    db.prepare('SELECT actor, payload_json AS p FROM events WHERE session_id = ? AND type = ? ORDER BY id').all<{ actor: string; p: string }>(sessionId, type)
      .map((e): Record<string, unknown> => ({ actor: e.actor, ...(JSON.parse(e.p) as Record<string, unknown>) }));
  const waitState = (sessionId: string, state: object) =>
    vi.waitFor(async () => expect(await call('query', 'session.get', { sessionId })).toMatchObject({ ok: true, output: state }), { timeout: 10_000, interval: 20 });
  const create = async (workflowId: string) => {
    const r = await call('command', 'session.create', { workflowId, request: 'thử F09' });
    expect(r).toMatchObject({ ok: true });
    return (r.output as { session: { id: string } }).session.id;
  };
  return { engine, rt, call, approval, events, waitState, create, errors };
}

describe('service-review: approval / input qua engine (T-09-03)', () => {
  it('AC-09-06 (engine), INV-10: input → waiting(input) → input.submit kiểm giá trị → approval → approval.decide → bước agent dùng {{steps.ask.output.scope}}', async () => {
    const { call, approval, events, waitState, create, errors, engine } = await boot();
    const id = await create('human-flow');
    await waitState(id, { state: 'waiting', waitingFor: 'input' });
    const ask = approval(id);
    expect(ask).toMatchObject({ kind: 'input', state: 'pending' });
    expect(JSON.parse(ask?.p ?? '{}')).toMatchObject({ kind: 'input', question: 'Chọn phạm vi test', expiresAt: null });
    expect(events(id, 'approval_requested')).toEqual([
      { actor: 'system', approvalId: ask?.id, kind: 'input', stepId: 'ask', title: 'Chọn phạm vi test', expiresAt: null, notify: true },
    ]);
    expect(runtimeOf(engine.services)?.review?.pending()).toBe(1);

    // Kiểm theo loại: approval.decide không trả lời được thẻ input; giá trị ngoài enum / trường lạ bị từ chối.
    expect(await call('command', 'approval.decide', { approvalId: ask?.id, decision: 'approve' }))
      .toMatchObject({ ok: false, error: { code: 'invalid_input', reason: 'decision_not_allowed' } });
    expect(await call('command', 'input.submit', { approvalId: ask?.id, values: { scope: 'all', extra: true } })).toMatchObject({
      ok: false, error: { code: 'invalid_input', reason: 'input_values', fieldErrors: { 'values.scope': 'not_in_enum', 'values.extra': 'unknown' } },
    });
    expect(approval(id)?.state).toBe('pending');
    expect(await call('command', 'input.submit', { approvalId: ask?.id, values: { scope: 'full' } })).toMatchObject({ ok: true, output: { session: { id } } });

    await waitState(id, { state: 'waiting', waitingFor: 'approval' });
    const card = approval(id);
    expect(card).toMatchObject({ kind: 'changes', state: 'pending' });
    // Bước `approval` thật (T-09-06): `show` có `diff` → `changes`; session không có worktree → không có head / base / Jev.
    const cardPayload = JSON.parse(card?.p ?? '{}') as { expiresAt: number };
    expect(cardPayload).toMatchObject({
      kind: 'changes', title: 'Duyệt thay đổi', show: ['diff', 'checks'], onChanges: null, headSha: null, baseStatus: null, scopeDrift: null,
    });
    expect(cardPayload.expiresAt - engine.services.now()).toBeGreaterThan(2 * 3_600_000 - 60_000);
    // input.submit không trả lời được thẻ duyệt; override chỉ cho policy_override; comment bắt buộc với request_changes.
    expect(await call('command', 'input.submit', { approvalId: card?.id, values: { scope: 'full' } }))
      .toMatchObject({ ok: false, error: { code: 'invalid_input', reason: 'not_input_approval' } });
    expect(await call('command', 'approval.decide', { approvalId: card?.id, decision: 'override', comment: 'đủ mười ký tự rồi' }))
      .toMatchObject({ ok: false, error: { code: 'invalid_input', reason: 'decision_not_allowed' } });
    expect(await call('command', 'approval.decide', { approvalId: card?.id, decision: 'request_changes', comment: '   ' }))
      .toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    expect(await call('command', 'approval.decide', { approvalId: '01JFZZZZZZZZZZZZZZZZZZZZZZ', decision: 'approve' }))
      .toMatchObject({ ok: false, error: { code: 'not_found' } });
    expect(await call('command', 'approval.decide', { approvalId: card?.id, decision: 'approve' })).toMatchObject({ ok: true, output: { session: { id } } });

    await waitState(id, { state: 'succeeded' });
    expect(approval(id)).toMatchObject({ id: card?.id, state: 'decided', decision: 'approve', comment: null });
    expect(events(id, 'approval_decided')).toEqual([
      { actor: 'user', approvalId: ask?.id, kind: 'input', decision: 'submit', comment: null },
      { actor: 'user', approvalId: card?.id, kind: 'changes', decision: 'approve', comment: null },
    ]);
    const reply = engine.services.db.prepare(`SELECT output_json AS o FROM step_runs WHERE session_id = ? AND step_id = 'reply'`).get<{ o: string }>(id);
    expect(reply?.o).toContain('scope=full');
    expect(runtimeOf(engine.services)?.review?.pending()).toBe(0);
    expect(errors).toEqual([]);
  });

  it('T-09-07, T-09-13 (engine): approvals.pending / approval.get qua router đọc bản ghi service-review ghi; view khác đã nối', async () => {
    const { call, approval, waitState, create, errors } = await boot();
    const id = await create('human-flow');
    await waitState(id, { state: 'waiting', waitingFor: 'input' });
    const ask = approval(id);
    const pending = await call('query', 'approvals.pending', {});
    expect(pending).toMatchObject({ ok: true, output: { items: [{ id: ask?.id, sessionId: id, kind: 'input', title: 'Chọn phạm vi test', expiresAt: null }], nextCursor: null } });
    expect(await call('query', 'approval.get', { approvalId: ask?.id }))
      .toMatchObject({ ok: true, output: { approval: { id: ask?.id, kind: 'input' }, state: 'pending', payload: { kind: 'input', question: 'Chọn phạm vi test' }, decision: null } });
    await call('command', 'input.submit', { approvalId: ask?.id, values: { scope: 'full' } });
    await waitState(id, { state: 'waiting', waitingFor: 'approval' });
    const card = approval(id);
    // Thẻ input đã quyết định rời hàng chờ; thẻ duyệt mới vào; approval.get trả quyết định của thẻ cũ.
    expect(await call('query', 'approvals.pending', {})).toMatchObject({ ok: true, output: { items: [{ id: card?.id, kind: 'changes', title: 'Duyệt thay đổi' }] } });
    expect(((await call('query', 'approvals.pending', {})).output?.['items'] as unknown[]).length).toBe(1);
    expect(await call('query', 'approval.get', { approvalId: ask?.id }))
      .toMatchObject({ ok: true, output: { state: 'decided', decision: { decision: 'submit', comment: JSON.stringify({ scope: 'full' }) } } });
    expect(await call('query', 'approval.get', { approvalId: '01JFZZZZZZZZZZZZZZZZZZZZZZ' })).toMatchObject({ ok: false, error: { code: 'not_found' } });
    // T-03-09, T-03-26, T-13-05, T-13-09: read model đăng ký cùng `session.tree` đọc được cùng dữ liệu.
    expect(await call('query', 'session.steps', { sessionId: id }))
      .toMatchObject({ ok: true, output: { items: [{ stepId: 'ask', state: 'passed' }, { stepId: 'approve' }, { stepId: 'reply', state: 'not_started' }] } });
    expect(await call('query', 'session.memoryUsage', { sessionId: id })).toMatchObject({ ok: true });
    expect(await call('query', 'audit.list', { filter: { sessionId: id, types: ['approval_requested'] } })).toMatchObject({ ok: true, output: { items: [{}, {}] } });
    // DB thật của engine (better-sqlite3) không nhận tham số `?1`/`?2` của cột Memory → trước đây `internal`.
    expect(await call('query', 'usage.report', { groupBy: 'provider', range: { from: 0, to: Date.now() } }))
      .toMatchObject({ ok: true, output: { memory: { injectTokensEst: 0, readTokensEst: 0, decisionTokens: 0 } } });
    expect(errors).toEqual([]);
  });

  it('AC-09-05, R9: hai cửa sổ cùng quyết định → một thành công, một conflict; chỉ một event approval_decided', async () => {
    const { call, approval, events, waitState, create } = await boot();
    const id = await create('human-flow');
    await waitState(id, { state: 'waiting', waitingFor: 'input' });
    await call('command', 'input.submit', { approvalId: approval(id)?.id, values: { scope: 'smoke' } });
    await waitState(id, { state: 'waiting', waitingFor: 'approval' });
    const aid = approval(id)?.id;
    const [a, b] = await Promise.all([
      call('command', 'approval.decide', { approvalId: aid, decision: 'reject', comment: 'sai hướng' }),
      call('command', 'approval.decide', { approvalId: aid, decision: 'approve' }),
    ]);
    expect([a.ok, b.ok]).toEqual([true, false]);
    expect(b.error).toMatchObject({ code: 'conflict', reason: 'decided' });
    expect(events(id, 'approval_decided').filter((e) => e['approvalId'] === aid)).toEqual([
      { actor: 'user', approvalId: aid, kind: 'changes', decision: 'reject', comment: 'sai hướng' },
    ]);
    // Lõi áp `reject` khi chạy lại (T-09-02): outcome đọc đúng comment từ bản ghi.
    await waitState(id, { state: 'failed', stateReason: 'approval_rejected' });
    expect(approval(id)).toMatchObject({ state: 'decided', decision: 'reject', comment: 'sai hướng' });
    expect(await call('command', 'input.submit', { approvalId: aid, values: {} })).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
  });

  it('F08 R10: policy_override chỉ nhận override (lý do ≥ 10) / reject; override ghi event policy_override actor=user, bước passed', async () => {
    const { call, approval, events, waitState, create } = await boot();
    const id = await create('policy-flow');
    await waitState(id, { state: 'waiting', waitingFor: 'approval' });
    const card = approval(id);
    expect(card).toMatchObject({ kind: 'policy_override', state: 'pending' });
    expect(await call('command', 'approval.decide', { approvalId: card?.id, decision: 'approve' }))
      .toMatchObject({ ok: false, error: { code: 'invalid_input', reason: 'decision_not_allowed' } });
    expect(await call('command', 'approval.decide', { approvalId: card?.id, decision: 'override', comment: 'ngắn' }))
      .toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    expect(await call('command', 'approval.decide', { approvalId: card?.id, decision: 'override', comment: 'đã thống nhất với team bảo mật' }))
      .toMatchObject({ ok: true });
    expect(events(id, 'policy_override')).toEqual([
      { actor: 'user', approvalId: card?.id, checkedSha: SHA, reason: 'đã thống nhất với team bảo mật', violations: 1 },
    ]);
    expect(events(id, 'approval_decided')).toEqual([
      { actor: 'user', approvalId: card?.id, kind: 'policy_override', decision: 'override', comment: 'đã thống nhất với team bảo mật' },
    ]);
    await waitState(id, { state: 'succeeded' });
  });

  it('F13 R2, F09 R3: lời dài hết mức app cho nhập (8 000 ký tự có dấu) → quyết định vẫn ghi được; bản đủ ở `approvals`, event giữ phần đầu', async () => {
    const { call, approval, events, waitState, create, errors } = await boot();
    const long = 'Lý do rất dài, có dấu tiếng Việt.\n'.repeat(400).slice(0, COMMENT_MAX_CHARS - 1).trimEnd();
    const id = await create('policy-flow');
    await waitState(id, { state: 'waiting', waitingFor: 'approval' });
    const card = approval(id);
    expect(await call('command', 'approval.decide', { approvalId: card?.id, decision: 'override', comment: long })).toMatchObject({ ok: true });
    await waitState(id, { state: 'succeeded' });
    expect(approval(id)).toMatchObject({ state: 'decided', decision: 'override', comment: long });
    expect(await call('query', 'approval.get', { approvalId: card?.id })).toMatchObject({ ok: true, output: { decision: { comment: long } } });
    for (const text of [events(id, 'approval_decided')[0]?.['comment'], events(id, 'policy_override')[0]?.['reason']]) {
      expect(text).toBe(eventText(long));
      expect(String(text).endsWith(EVENT_TEXT_CUT)).toBe(true);
    }
    expect(errors).toEqual([]);
  });

  it('R11: thẻ decision trả lời bằng input.submit {choice}, kiểm theo decisionInputSpec, ghi recordHuman cùng transaction', async () => {
    const { engine, rt, call, approval, waitState, create } = await boot();
    const recorded: [string, string][] = [];
    rt.review = createReviewPort({ services: engine.services, decisions: { recordHuman: (pid, label) => (recorded.push([pid, label]), 'rec') } });
    const id = await create('decision-flow');
    await waitState(id, { state: 'waiting', waitingFor: 'input' });
    const card = approval(id);
    expect(card).toMatchObject({ kind: 'decision', state: 'pending' });
    expect(await call('command', 'input.submit', { approvalId: card?.id, values: { choice: 'maybe' } }))
      .toMatchObject({ ok: false, error: { code: 'invalid_input', fieldErrors: { 'values.choice': 'not_in_enum' } } });
    expect(recorded).toEqual([]);
    expect(await call('command', 'input.submit', { approvalId: card?.id, values: { choice: 'no' } })).toMatchObject({ ok: true });
    expect(recorded).toEqual([[DECISION_ID, 'no']]);
    await waitState(id, { state: 'succeeded' });
    const out = engine.services.db.prepare(`SELECT output_json AS o FROM step_runs WHERE session_id = ? AND step_id = 'pick'`).get<{ o: string }>(id);
    expect(JSON.parse(out?.o ?? 'null')).toEqual({ choice: 'no' });
    // Lần hai → conflict, không ghi decisions lần nữa.
    expect(await call('command', 'input.submit', { approvalId: card?.id, values: { choice: 'yes' } }))
      .toMatchObject({ ok: false, error: { code: 'conflict', reason: 'decided' } });
    expect(recorded).toHaveLength(1);
  });

  it('INV-03: recordHuman ném lỗi → rollback cả quyết định lẫn chuyển state', async () => {
    const { engine, rt, call, approval, events, waitState, create } = await boot();
    rt.review = createReviewPort({ services: engine.services, decisions: { recordHuman: () => { throw new Error('decider hỏng'); } } });
    const id = await create('decision-flow');
    await waitState(id, { state: 'waiting', waitingFor: 'input' });
    const card = approval(id);
    expect((await call('command', 'input.submit', { approvalId: card?.id, values: { choice: 'yes' } })).ok).toBe(false);
    expect(approval(id)).toMatchObject({ state: 'pending', decision: null });
    expect(events(id, 'approval_decided')).toEqual([]);
    expect(await call('query', 'session.get', { sessionId: id })).toMatchObject({ output: { state: 'waiting', waitingFor: 'input' } });
  });
});
