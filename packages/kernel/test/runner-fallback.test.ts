// T-06-57 (phần lõi, 02 §7.2, F06 R5b, AC-06-39): `ctx.agents.fallback` — sang mục kế tiếp của chuỗi đã snapshot, kiểm lại điều kiện,
// giữ `diversity`, mọi bước sau của vai trò dùng agent mới. Khi nào gọi: steps/test/agent-fallback; cả luồng: engine-host/test/agent-fallback.
import { type AgentImage, WorkflowSchema, type AgentRole, type ModelInfo, type SessionDetail, type TeamConstraints, type WorkspacePin } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { StepType } from '../src/runner/index.ts';
import type { AgentResolution } from '../src/session/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { fail, scriptedProvider, TEST_AGENT_STEP } from './helpers/fake-agent.ts';
import { PROJECT_ID, type StubOptions } from './helpers/runtime-stub.ts';

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

const model = (id: string, family = id): ModelInfo => ({ id, alias: `${id}-alias`, family, capabilities: { structuredOutput: true, effort: [] }, costTier: 'mid' });
const ref = (provider: string, m: string) => ({ provider, model: m });
const agentStepOf = (id: string, role: string) => ({ id, uses: 'agent', with: { role, profile: 'read-only', prompt: id } });
const flow = (...steps: [string, string][]) => WorkflowSchema.parse({
  schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' }, steps: steps.map(([id, role]) => agentStepOf(id, role)),
});

let images: AgentImage[] | undefined;
/** Chạy một lần, ngay trước lượt đầu của session. */
let beforeTurn: (() => void) | undefined;
/** Kết quả từng lần gọi `fallback`. */
let gave: unknown[] = [];
/** Bước gọi `fallback` mỗi khi lượt báo hết hạn mức, như steps/agent. */
const STEP: StepType = {
  ...TEST_AGENT_STEP,
  async run(ctx) {
    const { role, prompt } = ctx.config as { role: string; prompt: string };
    beforeTurn?.();
    for (;;) {
      const r = await ctx.agents.run({ role, profile: 'read-only', prompt, maxTurns: 5, timeoutMin: 1, continueSession: false, ...(images ? { attachments: images } : {}) });
      if (r.ok) return { status: 'passed', output: { finalText: r.finalText } };
      if (r.code !== 'quota' && r.code !== 'model_unavailable') return { status: 'failed', reason: 'step_failed', findings: [] };
      const to = await ctx.agents.fallback?.(role, r.code, images !== undefined);
      gave.push(to ?? null);
      if (!to || to === 'no_image') return { status: 'failed', reason: 'agent_quota', findings: [] };
    }
  },
};

type Pick_ = Partial<Extract<AgentResolution, { ok: true }>>;
interface Setup {
  steps: [string, string][];
  /** Agent chọn lúc tạo session, theo vai trò. */
  roles: Record<string, Pick_>;
  bases?: Record<string, AgentRole>;
  /** Mục mà lần kiểm lại từ chối (`provider/model`). */
  refuse?: string[];
  /** Kiểm lại ném lỗi. */
  broken?: boolean;
  team?: TeamConstraints['restrict'];
  /** Session bắt đầu từ một PR; `prSource`: provider tự khai dùng được. */
  fromPr?: { prSource: string[] };
  /** Lượt có gửi ảnh; `noImage`, `image`: model khai không nhận, có nhận ảnh. */
  images?: AgentImage[];
  noImage?: string[];
  image?: string[];
}

async function run(o: Setup, ...quota: number[]) {
  const errors: unknown[] = [];
  const checked: string[] = [];
  const contexts: unknown[] = [];
  images = o.images;
  gave = [];
  const own = (m: ModelInfo): ModelInfo =>
    ({ ...m, capabilities: { ...m.capabilities, ...(o.noImage?.includes(m.id) ? { image: false } : o.image?.includes(m.id) ? { image: true } : {}) } });
  const a = scriptedProvider('aa');
  a.listModels = () => Promise.resolve([model('big'), model('mid'), model('small')].map(own));
  const b = scriptedProvider('bb');
  b.listModels = () => Promise.resolve([model('other'), model('twin', 'big')].map(own));
  for (const p of [a, b]) if (o.fromPr?.prSource.includes(p.manifest.id)) p.manifest.capabilities.prSource = true;
  // `quota[i]` = số lượt đầu của provider thứ i báo hết hạn mức.
  [a, b].forEach((p, i) => p.push(...Array.from({ length: quota[i] ?? 0 }, () => fail('quota'))));
  const opts: StubOptions = {
    workflows: [flow(...o.steps)], agentStep: STEP, providers: [a, b], onError: (e) => errors.push(e), ...(o.bases ? { bases: o.bases } : {}),
    resolve(role, ctx) {
      if (ctx.spec === undefined) return { ok: true, ref: ref('aa', 'big'), skipped: [], rest: [], ...o.roles[role] };
      if (o.broken) throw new Error('vai trò đã đổi');
      contexts.push({ configAt: ctx.configAt, fromPr: ctx.fromPr });
      const r = ctx.spec as { provider: string; model: string };
      checked.push(`${r.provider}/${r.model}`);
      return o.refuse?.includes(`${r.provider}/${r.model}`) ? { ok: false, skipped: [{ ref: r, reason: 'not_logged_in' }] } : { ok: true, ref: r, skipped: [], rest: [] };
    },
    snapshotSources: {
      customRoles: (_s, ids) => Promise.resolve(ids.filter((id) => o.bases?.[id]).map((id) => ({ id, base: o.bases?.[id] as AgentRole, label: id }))),
      ...(o.team ? { team: { constraints: () => Promise.resolve({ requires: null, restrict: o.team ?? {}, source: {}, teamConfigSha: null }) } } : {}),
    },
  };
  const c = chatHarness(opts);
  h = c;
  beforeTurn = o.fromPr && (() => c.db.prepare('UPDATE sessions SET workspace_pin_json = ?').run(JSON.stringify(PIN)));
  const { session } = await c.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'r', projectId: PROJECT_ID });
  await c.settle();
  const turns = () => c.db.prepare('SELECT r.step_id AS s, t.provider AS p, t.model AS m FROM agent_turns t JOIN step_runs r ON r.id = t.step_run_id ORDER BY t.rowid')
    .all<{ s: string; p: string; m: string }>().map((t) => `${t.s}:${t.p}/${t.m}`);
  return { c, id: session.id, errors, checked, contexts, inputs: () => [a.inputs.length, b.inputs.length], turns, sent: () => [...a.inputs, ...b.inputs].map((i) => i.attachments), events: () => c.committed.filter((e) => e.type === 'agent_fallback').map((e) => e.payload), state: () => c.row(session.id).state };
}

const sha = (c: string) => c.repeat(40);
const PIN: WorkspacePin = {
  user: 'an', baseSha: sha('a'), baseBranch: 'main', baseRef: 'origin/main', lfs: false, submodules: false, projectBase: true,
  fromPr: { prUrl: 'https://github.com/a/b/pull/1', number: 1, headSha: sha('b'), targetBranch: 'main', fork: false, configSha: sha('c') },
};

const NEXT = { onUnavailable: 'next' as const };

describe('kernel/runner — ctx.agents.fallback (T-06-57)', () => {
  it('AC-06-39 (lõi): hết hạn mức → mục kế tiếp, alias đổi sang id thật, event agent_fallback; bước sau cùng vai trò và SessionDetail.agent theo agent mới', async () => {
    const t = await run({ steps: [['s1', 'planner'], ['s2', 'planner']], roles: { planner: { ...NEXT, rest: [ref('bb', 'other-alias')] } } }, 1);
    expect(t.turns()).toEqual(['s1:aa/big', 's1:bb/other', 's2:bb/other']);
    expect(t.events()).toEqual([{ role: 'planner', from: ref('aa', 'big'), to: ref('bb', 'other'), reason: 'quota' }]);
    expect(t.state()).toBe('succeeded');
    expect(t.c.engine.detail(t.id).agent).toEqual(ref('bb', 'other'));
    expect(t.errors).toEqual([]);
  });

  it('AC-10-63: session bắt đầu từ PR, hết hạn mức → kiểm lại mục kế tiếp theo luật của PR và ở commit cấu hình của session', async () => {
    const t = await run({ steps: [['s1', 'planner']], roles: { planner: { ...NEXT, rest: [ref('bb', 'other')] } }, refuse: ['bb/other'], fromPr: { prSource: ['aa'] } }, 1);
    expect(t.contexts).toEqual([{ configAt: sha('c'), fromPr: true }]);
    expect([t.turns(), t.events(), t.state()]).toEqual([['s1:aa/big'], [], 'failed']);
  });

  it('AC-10-63: provider chưa khai dùng được thì lượt không bao giờ gửi đi, dù snapshot đã chọn nó', async () => {
    const t = await run({ steps: [['s1', 'planner']], roles: {}, fromPr: { prSource: ['bb'] } });
    expect([t.inputs(), t.state()]).toEqual([[0, 0], 'failed']);
    const ok = await run({ steps: [['s1', 'planner']], roles: {}, fromPr: { prSource: ['aa'] } });
    expect([ok.inputs(), ok.state()]).toEqual([[1, 0], 'succeeded']);
  });

  it('02 §7.2: không bật next → không chuyển, bước failed như trước', async () => {
    const t = await run({ steps: [['s1', 'planner']], roles: { planner: { rest: [ref('bb', 'other')] } } }, 1);
    expect([t.turns(), t.events(), t.checked, t.state()]).toEqual([['s1:aa/big'], [], [], 'failed']);
  });

  it('02 §7.2: bỏ mục không thoả điều kiện, đi tiếp tới hết chuỗi, không quay lại mục đã qua', async () => {
    const t = await run({ steps: [['s1', 'planner']], roles: { planner: { ...NEXT, rest: [ref('aa', 'mid'), ref('bb', 'other'), ref('aa', 'small'), ref('aa', 'big')] } }, refuse: ['aa/mid'] }, 2, 1);
    // aa/big hết → aa/mid bị từ chối, bb/other hết → aa/small hết → aa/big ở cuối chuỗi là mục đã dùng: hết chuỗi.
    expect(t.turns()).toEqual(['s1:aa/big', 's1:bb/other', 's1:aa/small']);
    expect(t.checked).toEqual(['aa/mid', 'bb/other', 'aa/small']);
    expect(t.state()).toBe('failed');
  });

  it('02 §7.2: chạy tiếp session sau khi đã chuyển vẫn dùng agent mới', async () => {
    const t = await run({ steps: [['s1', 'planner']], roles: { planner: { ...NEXT, rest: [ref('bb', 'other')] } } }, 1, 1);
    expect(t.state()).toBe('failed');
    await t.c.call('session.resume', { sessionId: t.id });
    await t.c.settle();
    expect(t.turns()).toEqual(['s1:aa/big', 's1:bb/other', 's1:bb/other']);
    expect([t.events().length, t.state()]).toEqual([1, 'succeeded']);
  });

  const IMAGE: AgentImage = { kind: 'image', path: 'C:\\anh\\1.png', mediaType: 'image/png' };

  it('AC-18-08, F18 R11: chuỗi [A lỗi, B không nhận ảnh, C] → chạy C, ghi lý do bỏ qua B; C nhận đủ ảnh', async () => {
    const planner = { ...NEXT, rest: [ref('aa', 'mid'), ref('bb', 'other')] };
    const t = await run({ steps: [['s1', 'planner']], roles: { planner }, images: [IMAGE], noImage: ['mid'], image: ['other'] }, 1);
    expect([t.turns(), t.state()]).toEqual([['s1:aa/big', 's1:bb/other'], 'succeeded']);
    expect(t.events()).toEqual([{ role: 'planner', from: ref('aa', 'big'), to: ref('bb', 'other'), reason: 'quota', skipped: [{ agent: ref('aa', 'mid'), reason: 'no_image' }] }]);
    expect(t.sent()).toEqual([[IMAGE], [IMAGE]]);
  });

  it('F18 R11: không có ảnh thì không bỏ; không rõ model có nhận ảnh không thì vẫn dùng', async () => {
    const planner = { ...NEXT, rest: [ref('aa', 'mid'), ref('bb', 'other')] };
    const plain = await run({ steps: [['s1', 'planner']], roles: { planner }, noImage: ['mid'] }, 1);
    expect([plain.turns().at(-1), plain.events()[0]]).toEqual(['s1:aa/mid', { role: 'planner', from: ref('aa', 'big'), to: ref('aa', 'mid'), reason: 'quota' }]);
    h?.dispose();
    const unknown = await run({ steps: [['s1', 'planner']], roles: { planner }, images: [IMAGE] }, 1);
    expect(unknown.turns().at(-1)).toBe('s1:aa/mid');
  });

  it('F18 R11: mọi model còn lại đều không nhận ảnh → không chuyển, không chạy thiếu ảnh, nói rõ là do ảnh', async () => {
    const t = await run({ steps: [['s1', 'planner']], roles: { planner: { ...NEXT, rest: [ref('aa', 'mid')] } }, images: [IMAGE], noImage: ['mid'] }, 1);
    expect([t.turns(), t.events(), t.state(), gave]).toEqual([['s1:aa/big'], [], 'failed', ['no_image']]);
    h?.dispose();
    // Hết chuỗi mà không mục nào bị bỏ vì ảnh thì không đổ cho ảnh.
    await run({ steps: [['s1', 'planner']], roles: { planner: { ...NEXT, rest: [] } }, images: [IMAGE] }, 1);
    expect(gave).toEqual([null]);
  });

  const PAIR: [string, string][] = [['code', 'implementer'], ['review', 'reviewer']];

  it('02 §7.2 diversity: reviewer không chuyển sang model cùng family với implementer; sang mục sau đó', async () => {
    const t = await run({ steps: PAIR, roles: { implementer: {}, reviewer: { ...NEXT, ref: ref('bb', 'other'), rest: [ref('bb', 'twin'), ref('aa', 'mid')] } } }, 0, 1);
    expect(t.turns()).toEqual(['code:aa/big', 'review:bb/other', 'review:aa/mid']);
  });

  it('02 §7.2 diversity: mức provider / none đọc từ snapshot', async () => {
    const reviewer = { ...NEXT, ref: ref('bb', 'other'), rest: [ref('aa', 'mid')] };
    const strict = await run({ steps: PAIR, roles: { reviewer: { ...reviewer, diversity: 'provider' } } }, 0, 1);
    expect([strict.events(), strict.state()]).toEqual([[], 'failed']);
    h?.dispose();
    const loose = await run({ steps: PAIR, roles: { reviewer: { ...reviewer, rest: [ref('aa', 'big')], diversity: 'none' } } }, 0, 1);
    expect(loose.turns().at(-1)).toBe('review:aa/big');
  });

  it('02 §7.2 diversity: implementer (kể cả vai trò tuỳ chỉnh) không chuyển sang model của reviewer', async () => {
    const t = await run({ steps: [['code', 'tester'], ['review', 'reviewer']], bases: { tester: 'implementer' }, roles: { tester: { ...NEXT, rest: [ref('aa', 'mid'), ref('aa', 'small')] }, reviewer: { ref: ref('aa', 'mid') } } }, 1);
    expect(t.turns()).toEqual(['code:aa/big', 'code:aa/small', 'review:aa/mid']);
  });

  it('02 §7.2 diversity: reviewer khác cả agent implementer đã dùng trước khi chuyển', async () => {
    const t = await run({
      steps: PAIR,
      roles: { implementer: { ...NEXT, rest: [ref('aa', 'mid')] }, reviewer: { ...NEXT, ref: ref('bb', 'other'), rest: [ref('aa', 'big'), ref('aa', 'mid'), ref('aa', 'small')] } },
    }, 1, 1);
    expect(t.turns()).toEqual(['code:aa/big', 'code:aa/mid', 'review:bb/other', 'review:aa/small']);
  });

  it('02 §12.1: provider ngoài ràng buộc nhóm của snapshot không được chọn; kiểm lại ném lỗi → không chuyển, báo onError', async () => {
    const planner = { ...NEXT, rest: [ref('bb', 'other'), ref('aa', 'mid')] };
    const t = await run({ steps: [['s1', 'planner']], roles: { planner }, team: { providers: ['aa'] } }, 1);
    expect([t.turns(), t.checked]).toEqual([['s1:aa/big', 's1:aa/mid'], ['aa/mid']]);
    h?.dispose();
    const broken = await run({ steps: [['s1', 'planner']], roles: { planner }, broken: true }, 1);
    expect([broken.events(), broken.state(), broken.errors]).toEqual([[], 'failed', [new Error('vai trò đã đổi')]]);
  });
});
