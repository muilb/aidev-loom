// T-03-41: luật đóng, mở finding nằm ở `service-findings`, còn `session.iterations` dựng lại nó theo từng vòng. Test này chạy runner thật với bước
// giả theo nhiều kịch bản ngẫu nhiên có hạt cố định, rồi so số của mỗi vòng với trạng thái trong DB ngay lúc vòng đó kết thúc.
import { checkCompleted, WorkflowSchema, type ApiOutput, type CheckRunResult, type Finding, type SessionDetail, type StepResult } from '@aidev/contracts';
import type { StepType } from '@aidev/kernel';
import { chatHarness, PROJECT_ID } from '@aidev/kernel/testing';
import { createFindingsPort, registerFindingsHandlers } from '@aidev/service-findings';
import { registerIterationsViewHandlers } from '@aidev/service-session-rounds';
import { expect, it } from 'vitest';

const goto = { goto: 'code', max_attempts: 6, feedback: 'findings' };
const FLOW = WorkflowSchema.parse({
  schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' },
  steps: [{ id: 'code', uses: 'test.code' }, { id: 'unit', uses: 'check', with: { checks: ['lint', 'unit'] }, on_fail: goto }, { id: 'soat', uses: 'review', on_fail: goto }],
});

/** Số ngẫu nhiên lặp lại được theo hạt. */
function dice(seed: number) {
  let x = seed * 2654435761 + 1;
  return (n: number): number => {
    x = Math.imul(x ^ (x >>> 15), 2246822519) + 1;
    return (x >>> 8) % n;
  };
}

const finding = (message: string, source: Finding['source']): Finding => ({ file: 'a.ts', line: 1, severity: 'major', message, source });

function check(roll: (n: number) => number): StepResult {
  const one = (name: string): Pick<CheckRunResult, 'name' | 'status' | 'reason'> => {
    const kind = roll(4);
    return { name, status: kind < 2 ? 'passed' : 'failed', ...(kind === 3 ? { reason: 'timeout' } : {}) };
  };
  const first = one('lint');
  const results = first.status === 'passed' || roll(2) === 0 ? [first, one('unit')] : [first];
  if (roll(8) === 0) return { status: 'failed', reason: 'env_error', findings: [], output: { results } };
  const bad = results.filter((r) => r.status === 'failed');
  const coveredSources = results.filter(checkCompleted).map((r) => `check:${r.name}` as const);
  if (bad.length === 0) return { status: 'passed', output: { results }, findings: [], coveredSources };
  return { status: 'failed', reason: 'step_failed', output: { results }, coveredSources, findings: bad.map((r) => finding(`lỗi ${roll(2)}`, `check:${r.name}`)) };
}

function review(roll: (n: number) => number): StepResult {
  const kind = roll(8);
  if (kind === 0) return { status: 'failed', reason: 'step_failed', findings: [] }; // reviewer hết giờ: không có output
  if (kind === 1) return { status: 'failed', reason: 'no_changes', findings: [] };
  if (kind === 2) return { status: 'passed', output: {}, findings: [] };
  return { status: 'failed', reason: 'step_failed', output: {}, findings: [0, 1, 2, 3].filter((n) => n === kind % 4 || roll(2) === 0).map((n) => finding(`vấn đề ${n}`, 'review')) };
}

/** `cut`: bước `soat` có lúc chưa được xem hết finding đang mở, như bước `fail_when` khi danh sách quá dài (F06 R20). */
async function play(seed: number, cut = false) {
  const roll = dice(seed);
  const atEnd: number[] = [];
  // Đồng hồ của bộ test đứng yên; cho nó chạy để biết người dùng bấm trước hay sau một lần chạy.
  const tick = () => void (ch.clock.t += 10);
  const type = (id: string, run: StepType['run']): StepType => ({ id, parseConfig: (raw) => raw ?? {}, defaults: { timeoutMin: 1, resumable: false, writes: false }, run });
  const live = () => ch.db.prepare("SELECT id FROM findings WHERE state IN ('open', 'reopened', 'marked_resolved') ORDER BY id").all<{ id: string }>().map((f) => f.id);
  const open = () => live().length;
  const byUser = async () => {
    const f = ch.db.prepare("SELECT id, state FROM findings WHERE state <> 'resolved' ORDER BY id").all<{ id: string; state: string }>();
    const pick = f[roll(f.length + 2)];
    if (pick) await ch.call(pick.state === 'dismissed' ? 'finding.reopen' : 'finding.dismiss', { findingId: pick.id, ...(pick.state === 'dismissed' ? {} : { reason: 'không cần ở bản này' }) });
  };
  const ch = chatHarness({
    workflows: [FLOW],
    extraSteps: [
      type('test.code', async (ctx) => {
        if (ctx.iteration > atEnd.length + 1) atEnd.push(open());
        tick();
        await byUser();
        tick();
        return { status: 'passed', output: {} };
      }),
      type('check', () => { tick(); return Promise.resolve(check(roll)); }), type('review', () => {
        tick();
        const r = review(roll);
        return Promise.resolve(cut && r.status !== 'waiting' ? { ...r, unseenFindings: live().filter(() => roll(2) === 0) } : r);
      }),
    ],
    register: (h) => {
      registerFindingsHandlers(h.router);
      registerIterationsViewHandlers(h.router);
    },
  });
  try {
    ch.rt.findings = createFindingsPort({ db: ch.db, now: ch.services.now });
    const { session } = await ch.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'sửa', projectId: PROJECT_ID });
    await ch.settle();
    const { items } = await ch.call<ApiOutput<'session.iterations'>>('session.iterations', { sessionId: session.id, limit: 20 });
    const total = ch.db.prepare('SELECT COUNT(*) AS n FROM findings').get<{ n: number }>()?.n;
    const closedLast = ch.db.prepare('SELECT COUNT(*) AS n FROM findings f JOIN step_runs r ON r.id = f.resolved_in_run WHERE r.iteration = ?').get<{ n: number }>(items.length)?.n;
    return { rounds: items.reverse().map((r) => r.findings), atEnd: [...atEnd, open()], total, closedLast };
  } finally {
    ch.dispose();
  }
}

it('AC-03-10: 60 kịch bản ngẫu nhiên: số của mỗi vòng khớp trạng thái trong DB lúc vòng đó kết thúc', { timeout: 120_000 }, async () => {
  let rounds = 0;
  let reopened = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const r = await play(seed);
    expect(r.rounds.map((c) => c.open), `hạt ${seed}`).toEqual(r.atEnd);
    expect(r.rounds.reduce((n, c) => n + c.found, 0), `hạt ${seed}`).toBe(r.total);
    expect(r.rounds.at(-1)?.resolved, `hạt ${seed}`).toBe(r.closedLast);
    rounds += r.rounds.length;
    reopened += r.rounds.reduce((n, c) => n + c.reopened, 0);
  }
  // Kịch bản phải thật sự có nhiều vòng và có mở lại, nếu không thì phép so trên không nói lên gì.
  expect(rounds).toBeGreaterThan(150);
  expect(reopened).toBeGreaterThan(20);
});

it('AC-03-10, F06 R20: danh sách đưa cho bước bị cắt → vòng mới nhất vẫn khớp trạng thái trong DB', { timeout: 120_000 }, async () => {
  let older = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const r = await play(seed, true);
    expect(r.rounds.at(-1)?.open, `hạt ${seed}`).toBe(r.atEnd.at(-1));
    expect(r.rounds.at(-1)?.resolved, `hạt ${seed}`).toBe(r.closedLast);
    if (r.rounds.some((c, i) => c.open !== r.atEnd[i])) older++;
  }
  // Giới hạn đã ghi ở F03 R12: chỉ vòng cũ mới lệch được.
  expect(older).toBeGreaterThan(0);
});
