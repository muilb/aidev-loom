import { describe, expect, it } from 'vitest';
import {
  CHECK_OUTPUT_TAIL_MAX_BYTES,
  CheckRunViewSchema,
  DIFF_FILES_MAX,
  ENGINE_COMMANDS,
  ENGINE_QUERIES,
  MAX_PAGE_LIMIT,
  SESSION_GIT_CONFLICTS_SHOWN,
  SESSION_CHECKS_PAGE_MAX,
  SESSION_STEPS_MAX,
  WORKFLOW_LIMITS,
  SessionDetailSchema,
  SessionDiffOutputSchema,
  SessionGitViewSchema,
  StepViewSchema,
  apiKind,
  type SessionDetail,
  type StepView,
} from '../src/index.ts';

const SID = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D3';
const RUN = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D6';
const SHA = 'b'.repeat(40);

const step = (over: Partial<StepView> = {}): StepView => ({
  stepId: 'triage',
  uses: 'decide',
  auto: false,
  state: 'passed',
  attempts: 1,
  durationMs: 1200,
  lastStepRunId: RUN,
  loop: null,
  decision: { label: 'feature', probability: 0.86 },
  ...over,
});

const detail = (over: Partial<SessionDetail> = {}): SessionDetail => ({
  id: SID,
  seq: 1,
  title: 'Sửa lỗi đăng nhập',
  projectId: null,
  parentId: null,
  workflow: { id: 'implement', title: 'Implement', source: 'built-in', hash: 'a'.repeat(64) },
  request: 'Sửa lỗi đăng nhập',
  params: {},
  state: 'paused',
  stateReason: null,
  waitingFor: null,
  queueReason: null,
  resumable: true,
  currentStepId: 'code',
  iteration: 1,
  budget: { tokens: 300_000, turns: 40, minutes: null },
  usage: { tokens: 0, turns: 0, minutes: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
  agent: null,
  isolationLevel: 'A',
  pinned: false,
  archived: false,
  createdAt: 1,
  updatedAt: 2,
  endedAt: null,
  ...over,
});

const git = {
  branch: 'aidev/mui/1-sua-loi-dang-nhap',
  baseBranch: 'main',
  baseRef: 'origin/main',
  baseSha: SHA,
  fetchedAt: 10,
  stale: false,
  baseStatus: null,
  prUrl: null,
  pushedSha: null,
};

describe('T-03-05 contracts màn session Phase 2 (F03 §6)', () => {
  it('đăng ký session.steps / checks / diff là query, session.pause là command', () => {
    expect(apiKind('session.steps')).toBe('query');
    expect(apiKind('session.checks')).toBe('query');
    expect(apiKind('session.diff')).toBe('query');
    expect(apiKind('session.pause')).toBe('command');
  });

  it('AC-03-09: dải bước giữ nguyên nhãn + xác suất decide; xác suất ngoài 0…1 bị từ chối', () => {
    expect(StepViewSchema.parse(step()).decision).toEqual({ label: 'feature', probability: 0.86 });
    expect(StepViewSchema.safeParse(step({ decision: { label: 'feature', probability: 1.2 } })).success).toBe(false);
    expect(StepViewSchema.safeParse(step({ decision: { label: 'feature', probability: null } })).success).toBe(true);
  });

  it('dải bước: not_started không có step run; skipped có thể không có; loop ↺ n/max; bước policy auto', () => {
    expect(StepViewSchema.safeParse(step({ state: 'not_started', attempts: 0, lastStepRunId: null, durationMs: null, decision: null })).success).toBe(true);
    expect(StepViewSchema.safeParse(step({ state: 'not_started', attempts: 0 })).success).toBe(false);
    expect(StepViewSchema.safeParse(step({ state: 'skipped', attempts: 0, lastStepRunId: null })).success).toBe(true);
    expect(StepViewSchema.safeParse(step({ state: 'failed', lastStepRunId: null })).success).toBe(false);
    expect(StepViewSchema.safeParse(step({ stepId: 'policy', uses: 'policy', auto: true, decision: null, loop: { count: 2, max: 3 } })).success).toBe(true);
  });

  it('INV-11: session.steps ≤ 60 dòng (30 bước + policy trước mỗi git.pr), session.checks limit ≤ 50 (mặc định 20), diff ≤ 500 file', () => {
    const steps = ENGINE_QUERIES['session.steps'].output;
    expect(steps.safeParse({ items: Array.from({ length: SESSION_STEPS_MAX }, () => step()) }).success).toBe(true);
    expect(steps.safeParse({ items: Array.from({ length: SESSION_STEPS_MAX + 1 }, () => step()) }).success).toBe(false);

    const checks = ENGINE_QUERIES['session.checks'].input;
    expect(checks.parse({ sessionId: SID }).limit).toBe(20);
    expect(checks.safeParse({ sessionId: SID, limit: SESSION_CHECKS_PAGE_MAX }).success).toBe(true);
    expect(checks.safeParse({ sessionId: SID, limit: SESSION_CHECKS_PAGE_MAX + 1 }).success).toBe(false);
    expect(SESSION_CHECKS_PAGE_MAX).toBeLessThanOrEqual(MAX_PAGE_LIMIT);
    expect(SESSION_STEPS_MAX).toBe(2 * WORKFLOW_LIMITS.maxSteps);

    const file = { path: 'a.ts', status: 'modified', added: 1, deleted: 0, protected: false, runnerConfig: false, binary: false };
    expect(SessionDiffOutputSchema.safeParse({ files: Array.from({ length: DIFF_FILES_MAX }, () => file), moreFiles: 3 }).success).toBe(true);
    expect(SessionDiffOutputSchema.safeParse({ files: Array.from({ length: DIFF_FILES_MAX + 1 }, () => file), moreFiles: 0 }).success).toBe(false);
  });

  it('session.checks: output không lộ outputPath, đuôi output có trần 16 KB; policy dùng output F08 §6', () => {
    const base = { stepRunId: RUN, stepId: 'check', attempt: 1, state: 'passed', auto: false, startedAt: 1, endedAt: 2 };
    const result = { name: 'test', status: 'passed', exitCode: 0, durationMs: 5, summary: null, findings: [], cached: false, flaky: false };
    const ok = { ...base, uses: 'check', output: { checkedSha: SHA, results: [{ ...result, outputTail: 'ok', outputTruncated: false }] } };
    expect(CheckRunViewSchema.safeParse(ok).success).toBe(true);
    const leak = { ...ok, output: { checkedSha: SHA, results: [{ ...result, outputPath: '/x', outputTail: null, outputTruncated: false }] } };
    expect(CheckRunViewSchema.safeParse(leak).success).toBe(false);
    const big = { ...ok, output: { checkedSha: SHA, results: [{ ...result, outputTail: 'é'.repeat(CHECK_OUTPUT_TAIL_MAX_BYTES / 2 + 1), outputTruncated: true }] } };
    expect(CheckRunViewSchema.safeParse(big).success).toBe(false);
    const policy = { ...base, stepId: 'policy', uses: 'policy', auto: true, output: { checkedSha: SHA, violations: [], overridden: false } };
    expect(CheckRunViewSchema.safeParse(policy).success).toBe(true);
  });

  it('session.diff: from / to đi cùng nhau; nhị phân không có số dòng; đổi tên cần oldPath', () => {
    const input = ENGINE_QUERIES['session.diff'].input;
    expect(input.safeParse({ sessionId: SID, from: SHA }).success).toBe(false);
    expect(input.safeParse({ sessionId: SID, from: SHA, to: SHA, file: 'a.ts' }).success).toBe(true);
    const f = { path: 'logo.png', status: 'added', added: null, deleted: null, protected: false, runnerConfig: false, binary: true };
    expect(SessionDiffOutputSchema.safeParse({ files: [f], moreFiles: 0 }).success).toBe(true);
    expect(SessionDiffOutputSchema.safeParse({ files: [{ ...f, binary: false }], moreFiles: 0 }).success).toBe(false);
    expect(SessionDiffOutputSchema.safeParse({ files: [{ ...f, status: 'renamed' }], moreFiles: 0 }).success).toBe(false);
    expect(SessionDiffOutputSchema.safeParse({ files: [{ ...f, status: 'renamed', oldPath: 'old.png' }], moreFiles: 0 }).success).toBe(true);
  });

  it('session.pause: reason chỉ user | app_quit; key lạ bị từ chối', () => {
    const input = ENGINE_COMMANDS['session.pause'].input;
    expect(input.safeParse({ sessionId: SID }).success).toBe(true);
    expect(input.safeParse({ sessionId: SID, reason: 'app_quit' }).success).toBe(true);
    expect(input.safeParse({ sessionId: SID, reason: 'crash' }).success).toBe(false);
    expect(input.safeParse({ sessionId: SID, force: true }).success).toBe(false);
  });

  it('AC-03-14: SessionDetail.git — PR chỉ https, ≤ 5 file xung đột; pauseReason / git tuỳ chọn cho engine Phase 1', () => {
    expect(SessionDetailSchema.safeParse(detail()).success).toBe(true);
    expect(SessionDetailSchema.safeParse(detail({ pauseReason: 'app_quit', git })).success).toBe(true);
    expect(SessionGitViewSchema.safeParse({ ...git, prUrl: 'https://github.com/o/r/pull/1' }).success).toBe(true);
    expect(SessionGitViewSchema.safeParse({ ...git, prUrl: 'http://github.com/o/r/pull/1' }).success).toBe(false);
    expect(SessionGitViewSchema.safeParse({ ...git, prUrl: 'javascript:alert(1)' }).success).toBe(false);
    const conflicts = Array.from({ length: SESSION_GIT_CONFLICTS_SHOWN }, (_, i) => `f${i}.ts`);
    expect(SessionGitViewSchema.safeParse({ ...git, baseStatus: { aheadBy: 3, conflicts, moreConflicts: 7 } }).success).toBe(true);
    expect(SessionGitViewSchema.safeParse({ ...git, baseStatus: { aheadBy: 3, conflicts: [...conflicts, 'x.ts'], moreConflicts: 0 } }).success).toBe(false);
    expect(SessionGitViewSchema.safeParse({ ...git, branch: 'feature/x' }).success).toBe(false);
  });

  it('F03 R1, R3: pausePending / pendingApprovalId tuỳ chọn (vắng = chưa biết); null = không có việc chờ; sai kiểu bị từ chối', () => {
    const ok = (o: object) => SessionDetailSchema.safeParse({ ...detail(), ...o }).success;
    expect(ok({ pausePending: true, pendingApprovalId: null })).toBe(true);
    expect(ok({ pausePending: false, pendingApprovalId: SID })).toBe(true);
    expect(ok({ pausePending: null })).toBe(false);
    expect(ok({ pendingApprovalId: 'abc' })).toBe(false);
  });
});
