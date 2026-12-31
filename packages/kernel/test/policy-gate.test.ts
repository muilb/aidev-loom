// T-08-08 (F08 R8–R11, 02 §3.8 quy tắc 6, §8.2, §9): lõi chèn `policy` ngay trước mỗi `git.pr` khi dựng / đọc snapshot,
// từ chối workflow khai `policy` tay hoặc có `git.pr` mà không có `check` / `review` trước; `git.pr` chỉ nhận `checkedSha`
// từ step run `policy` passed / override đứng ngay trước (INV-08, INV-06); approval `policy_override`: Override → passed
// (`overridden: true`, cột `checked_sha`), Từ chối → `failed: policy_violation` resumable; vi phạm → finding `policy`.
import {
  ApiFailure, WorkflowSchema, type Finding, type GitPrOutput, type HumanOutcome, type PolicyViolation, type SessionDetail, type Workflow,
  type WorkspacePin,
} from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { applyHuman, readSnapshot, type FindingsPort, type ReviewPort, type ReviewWrite, type SessionGitPort, type StepType } from '../src/index.ts';
import { policyCheckedSha, withPolicySteps } from '../src/runner/policy-gate.ts';
import type { SessionWorktreePort } from '../src/session/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

const BASE = 'b'.repeat(40);
const C1 = '1'.repeat(40);
const PIN: WorkspacePin = { user: 'le-ba-mui', baseSha: BASE, baseBranch: 'main', baseRef: 'origin/main', lfs: false, submodules: false, projectBase: true };
const VIOLATION: PolicyViolation = { rule: 'executables.deny_new', file: 'npm.cmd', detail: 'Thêm file chạy được npm.cmd', heuristic: false };

const flow = (steps: unknown[]): Workflow =>
  WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'build', title: 'Build', workspace: 'worktree', input: { request: 'required' }, steps });

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

const worktrees: SessionWorktreePort = {
  create: (req) => Promise.resolve({ path: 'D:/wt/x', branch: `aidev/le-ba-mui/${req.seq}-x`, headSha: req.pin.baseSha, gitDir: 'C:/repo/.git/worktrees/x', durationMs: 1 }),
  readHead: () => Promise.resolve(C1),
  changedFiles: () => Promise.resolve([]),
  captureConfig: (r) => Promise.resolve({ worktree: r.path, salt: '0'.repeat(32), files: [], modulesDirs: [] }),
  enforceConfig: () => Promise.resolve({ changes: [] }),
};

function gitPort(pushed: string[]): SessionGitPort {
  return {
    identity: () => Promise.resolve({ name: 'Dev', email: 'd@x.invalid' }),
    commit: () => Promise.resolve({ sha: null }),
    baseStatus: () => Promise.resolve(null),
    push: (r) => (pushed.push(r.checkedSha), Promise.resolve(false)),
    pushContinued: () => Promise.resolve(),
    readPrBody: () => Promise.resolve(''),
    writePrBody: () => Promise.resolve(),
    createPr: () => Promise.resolve({ kind: 'local' }),
  };
}

/** `ReviewPort` giả trên bảng `approvals` thật (như `human.test.ts`). */
function fakeReview() {
  const outcomes = new Map<string, HumanOutcome>();
  const requests: unknown[] = [];
  let n = 0;
  const port: ReviewPort = {
    newApproval(at, req) {
      requests.push(req);
      const approvalId = `01JFPOL00000000000000000${String(++n).padStart(2, '0')}`;
      const write: ReviewWrite = (db) => {
        db.prepare(`INSERT INTO approvals (id, session_id, step_run_id, kind, state, payload_json) VALUES (?, ?, ?, ?, 'pending', '{}')`)
          .run(approvalId, at.sessionId, at.stepRunId, req.type === 'approval' ? req.kind : 'input');
        return 'ok';
      };
      return { approvalId, write };
    },
    outcome: (id) => outcomes.get(id) ?? null,
    pending: () => 0,
  };
  const decide = (c: ChatHarness, sessionId: string, out: HumanOutcome) => {
    const id = c.db.prepare(`SELECT id FROM approvals WHERE session_id = ? AND state = 'pending'`).get<{ id: string }>(sessionId)?.id ?? '';
    applyHuman(c.services, {
      sessionId, session: 'queued',
      write: (db) => (db.prepare(`UPDATE approvals SET state = 'decided', decision = ? WHERE id = ?`).run(out.decision, id), outcomes.set(id, out), 'ok'),
    });
  };
  return { port, requests, decide };
}

/** Port finding ghi lại lời gọi `applyFindings`. */
function findingsPort(seen: { stepId: string; reported: readonly Finding[]; scope: unknown }[]): FindingsPort {
  return {
    applyFindings: (sr, reported, scope) => (seen.push({ stepId: sr.stepId, reported, scope }), () => 'ok'),
    selectFeedback: () => () => 'ok',
    accepted: () => false, stuck: () => false, feedback: () => [],
  };
}

const step = (id: string, run: StepType['run']): StepType => ({ id, parseConfig: (raw) => raw ?? {}, defaults: { timeoutMin: 5, resumable: true, writes: false }, run });

/** `check` giả pass ở C1; `policy` giả: vi phạm → `policy_override` qua `ctx.human`, không → pass; `git.pr` gọi `pushAndPr` thật. */
function steps(o: { violations: PolicyViolation[]; prs: (GitPrOutput | string)[] }): StepType[] {
  return [
    step('check', () => Promise.resolve({ status: 'passed', output: { checkedSha: C1, results: [] }, findings: [] })),
    step('policy', (ctx) =>
      Promise.resolve(
        o.violations.length > 0
          ? ctx.human.requestApproval({ kind: 'policy_override', title: 'Policy', payload: { checkedSha: C1, violations: o.violations } })
          : { status: 'passed', output: { checkedSha: C1, violations: [], overridden: false }, findings: [] },
      )),
    step('git.pr', async (ctx) => {
      try {
        const out = (await ctx.git.pushAndPr()) as GitPrOutput;
        o.prs.push(out);
        return { status: 'passed', output: out, findings: [] };
      } catch (err) {
        o.prs.push((err as { reason?: string }).reason ?? 'error');
        return { status: 'failed', reason: 'workspace_error', findings: [] };
      }
    }),
  ];
}

function setup(workflow: Workflow, violations: PolicyViolation[] = []) {
  const prs: (GitPrOutput | string)[] = [];
  const pushed: string[] = [];
  const findings: { stepId: string; reported: readonly Finding[]; scope: unknown }[] = [];
  const review = fakeReview();
  h = chatHarness({
    workflows: [workflow], review: review.port, findings: findingsPort(findings), worktrees, sessionGit: gitPort(pushed),
    projectGate: { check: () => Promise.resolve(null), pin: () => Promise.resolve({ blocked: null, pin: PIN }) },
    extraSteps: steps({ violations, prs }),
  });
  return { h, prs, pushed, findings, review };
}

const create = async (c: ChatHarness) =>
  (await c.call<{ session: SessionDetail }>('session.create', { workflowId: 'build', projectId: PROJECT_ID, request: 'Thêm validate' })).session;

async function failure(p: Promise<unknown>): Promise<ApiFailure['error']> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiFailure) return e.error;
    throw e;
  }
  throw new Error('không ném lỗi');
}

const runs = (c: ChatHarness, id: string) =>
  c.db.prepare('SELECT step_id AS stepId, state, reason, checked_sha AS sha, output_json AS o FROM step_runs WHERE session_id = ? ORDER BY rowid')
    .all<{ stepId: string; state: string; reason: string | null; sha: string | null; o: string | null }>(id);

describe('kernel — bước policy lõi chèn + cổng checkedSha của git.pr (T-08-08)', () => {
  it('AC-08-09 (02 §3.8 quy tắc 6): khai policy tay → validation_failed; git.pr không có check / review trước → validation_failed; review trước là đủ', async () => {
    const manual = setup(flow([{ id: 'ck', uses: 'check' }, { id: 'pol', uses: 'policy' }, { id: 'pr', uses: 'git.pr' }]));
    expect(await failure(create(manual.h))).toMatchObject({ code: 'validation_failed', fieldErrors: { 'steps.1.uses': 'policy_manual' } });
    manual.h.dispose();
    const bare = setup(flow([{ id: 'pr', uses: 'git.pr' }, { id: 'ck', uses: 'check' }]));
    expect(await failure(create(bare.h))).toMatchObject({ code: 'validation_failed', fieldErrors: { 'steps.0.uses': 'pr_without_check' } });
    bare.h.dispose();
    h = undefined;
    expect(withPolicySteps(flow([{ id: 'rv', uses: 'review' }, { id: 'pr', uses: 'git.pr' }])).steps.map((s) => s.id)).toEqual(['rv', 'policy', 'pr']);
  });

  it('AC-08-09, INV-08: snapshot có policy ngay trước MỖI git.pr (mang when của PR, id không trùng); snapshot cũ không có bước này vẫn được chèn khi đọc', async () => {
    const w = flow([
      { id: 'policy', uses: 'check' }, { id: 'pr', uses: 'git.pr' }, { id: 'pr2', uses: 'git.pr', when: 'params.again' },
    ]);
    expect(withPolicySteps(w).steps.map((s) => [s.id, s.uses, s.when ?? null])).toEqual([
      ['policy', 'check', null], ['policy-1-2', 'policy', null], ['pr', 'git.pr', null], ['policy-2', 'policy', 'params.again'], ['pr2', 'git.pr', 'params.again'],
    ]);
    // Chèn hai lần cho cùng kết quả (đọc snapshot bỏ policy rồi chèn lại).
    expect(withPolicySteps(withPolicySteps(w))).toEqual(withPolicySteps(w));
    const { h: c } = setup(flow([{ id: 'ck', uses: 'check' }, { id: 'pr', uses: 'git.pr' }]));
    const s = await create(c);
    const hash = c.db.prepare('SELECT workflow_snapshot AS h FROM sessions WHERE id = ?').get<{ h: string }>(s.id)?.h ?? '';
    const stored = JSON.parse(c.db.prepare('SELECT workflow_json AS w FROM workflow_snapshots WHERE hash = ?').get<{ w: string }>(hash)?.w ?? '{}') as { workflow: Workflow };
    expect(stored.workflow.steps.map((x) => x.id)).toEqual(['ck', 'policy', 'pr']);
    // Snapshot ghi trước T-08-08 (không có bước policy) → đọc vẫn có policy trước git.pr.
    c.db.prepare(`INSERT INTO workflow_snapshots (hash, workflow_json, policy_json, agents_json, created_at) VALUES ('old', ?, NULL, '{}', 0)`)
      .run(JSON.stringify({ workflow: flow([{ id: 'ck', uses: 'check' }, { id: 'pr', uses: 'git.pr' }]), source: 'built-in' }));
    expect(readSnapshot(c.db, 'old').workflow.steps.map((x) => x.id)).toEqual(['ck', 'policy', 'pr']);
  });

  it('INV-08, INV-06: policy pass → git.pr push đúng checkedSha của policy; cột checked_sha ghi cho check và policy', async () => {
    const { h: c, prs, pushed } = setup(flow([{ id: 'ck', uses: 'check' }, { id: 'pr', uses: 'git.pr' }]));
    const s = await create(c);
    await c.settle();
    expect(c.row(s.id).state).toBe('succeeded');
    expect(prs).toEqual([{ kind: 'local', pushedSha: C1 }]);
    expect(pushed).toEqual([C1]);
    expect(runs(c, s.id).map((r) => [r.stepId, r.state, r.sha])).toEqual([['ck', 'passed', C1], ['policy', 'passed', C1], ['pr', 'passed', null]]);
  });

  it('AC-08-02, R10: vi phạm → chờ policy_override, finding nguồn policy; Override → policy passed overridden, PR dùng checkedSha', async () => {
    const { h: c, prs, findings, review } = setup(flow([{ id: 'ck', uses: 'check' }, { id: 'pr', uses: 'git.pr' }]), [VIOLATION]);
    const s = await create(c);
    await c.settle();
    expect(c.row(s.id)).toMatchObject({ state: 'waiting', waitingFor: 'approval' });
    expect(findings.filter((f) => f.stepId === 'policy')).toEqual([
      { stepId: 'policy', scope: 'full', reported: [{ file: 'npm.cmd', line: null, severity: 'major', message: 'executables.deny_new: Thêm file chạy được npm.cmd', source: 'policy' }] },
    ]);
    expect(prs).toEqual([]);
    review.decide(c, s.id, { decision: 'override', reason: 'Script build nội bộ, đã xem' });
    await c.settle();
    expect(c.row(s.id).state).toBe('succeeded');
    const pol = runs(c, s.id).find((r) => r.stepId === 'policy');
    expect(pol).toMatchObject({ state: 'passed', sha: C1 });
    expect(JSON.parse(pol?.o ?? '{}')).toEqual({ checkedSha: C1, violations: [VIOLATION], overridden: true });
    expect(prs).toEqual([{ kind: 'local', pushedSha: C1 }]);
  });

  it('AC-08-03 (02 §8.2): Từ chối → step run và session failed: policy_violation, resume được; không push', async () => {
    const v: PolicyViolation = { rule: 'protected_paths', file: '.github/workflows/x.yml', detail: 'Sửa đường dẫn được bảo vệ', heuristic: false };
    const { h: c, prs, pushed, review } = setup(flow([{ id: 'ck', uses: 'check' }, { id: 'pr', uses: 'git.pr' }]), [v]);
    const s = await create(c);
    await c.settle();
    review.decide(c, s.id, { decision: 'reject', comment: 'Không sửa CI' });
    await c.settle();
    expect(c.row(s.id)).toMatchObject({ state: 'failed', stateReason: 'policy_violation', resumable: 1 });
    const pol = runs(c, s.id).find((r) => r.stepId === 'policy');
    expect(pol).toMatchObject({ state: 'failed', reason: 'policy_violation' });
    expect(JSON.parse(pol?.o ?? '{}')).toEqual({ checkedSha: C1, violations: [v], overridden: false });
    expect(prs).toEqual([]);
    expect(pushed).toEqual([]);
  });

  it('INV-08: git.pr chỉ nhận checkedSha khi step run ngay trước (bỏ qua lần chạy trước của chính PR) là policy passed', async () => {
    const { h: c } = setup(flow([{ id: 'ck', uses: 'check' }, { id: 'pr', uses: 'git.pr' }]));
    const s = await create(c);
    const snap = readSnapshot(c.db, c.db.prepare('SELECT workflow_snapshot AS h FROM sessions WHERE id = ?').get<{ h: string }>(s.id)?.h ?? '');
    const add = (id: string, stepId: string, state: string, sha: string | null) =>
      c.db.prepare(`INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, checked_sha) VALUES (?, ?, ?, 1, 1, ?, ?)`).run(id, s.id, stepId, state, sha);
    add('r1', 'ck', 'passed', C1);
    add('r2', 'pr', 'running', null);
    // Ngay trước PR là `check` (không phải policy) → không nhận checkedSha của check.
    expect(policyCheckedSha(c.db, snap.workflow.steps, s.id, 'r2')).toBeNull();
    add('r3', 'policy', 'failed', C1);
    add('r4', 'pr', 'running', null);
    expect(policyCheckedSha(c.db, snap.workflow.steps, s.id, 'r4')).toBeNull();
    add('r5', 'policy', 'passed', C1);
    add('r6', 'pr', 'failed', null);
    add('r7', 'pr', 'running', null);
    // Resume PR sau `head_mismatch`: lần chạy trước của chính PR bị bỏ qua, policy passed vẫn là bước ngay trước.
    expect(policyCheckedSha(c.db, snap.workflow.steps, s.id, 'r7')).toBe(C1);
    add('r8', 'ck', 'passed', C1);
    add('r9', 'pr', 'running', null);
    expect(policyCheckedSha(c.db, snap.workflow.steps, s.id, 'r9')).toBeNull();
  });
});
