// Chạy thử (F05 R7; AC-05-05; T-05-26): runner thật của lõi trên một DB SQLite trong bộ nhớ, sống đúng một lần chạy. Runtime ở đây
// dựng riêng, không nhận DB, provider, git hay thư mục nào của app, nên bước giả có sai cũng không chạm tới chúng.
import { randomBytes } from 'node:crypto';
import { MEMORY_DB, openStore } from '@aidev/adapter-store';
import { type StepGateways, type Workflow, WORKFLOW_EDIT_LIMITS, type WorkflowStep } from '@aidev/contracts';
import {
  createEventBus, createEventLog, createProviderRegistry, createRunner, createSession, type KernelRuntime, type KernelServices, requireSessionRow, type SessionRow,
  transition,
} from '@aidev/kernel';
import { createFindingsPort } from '@aidev/service-findings';
import type { DryRunJob, DryRunTrace } from '@aidev/service-workflow-dry-run';

const AGENT = { provider: 'dry-run', model: 'dry-run' };

const OUTPUT_REF = /\{\{\s*steps\.([\w-]+)\.output\.[\w.-]+\s*\}\}/g;
/** Bước giả không có trường output thật: chỉ giữ phần "bước đó có output", nên trỏ tới bước bị bỏ qua vẫn là `template_error`. */
const looseRefs = (text: string): string => text.replace(OUTPUT_REF, '{{steps.$1.output}}');

function looseDeep(v: unknown): unknown {
  if (typeof v === 'string') return looseRefs(v);
  if (Array.isArray(v)) return v.map(looseDeep);
  return v !== null && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, looseDeep(x)])) : v;
}

/** Bản đưa vào runner: không worktree nên không cần project; không budget vì không có lượt agent nào để tính. */
function runnable(w: Workflow): Workflow {
  const { budget: _, ...rest } = w;
  return { ...rest, workspace: 'none', steps: w.steps.map((s) => (s.with === undefined ? s : ({ ...s, with: looseDeep(s.with) } as WorkflowStep))) };
}

function runtimeOf(job: DryRunJob, db: KernelServices['db'], onError: (err: unknown) => void): KernelRuntime {
  return {
    home: MEMORY_DB, executorId: 'dry-run',
    // `built-in`: bản đang soạn không qua cổng tin cậy, vì không có gì của nó được chạy.
    workflows: { byCommit: () => false, get: () => Promise.resolve({ workflow: runnable(job.workflow), source: 'built-in', hash: '' }) },
    projects: { get: () => undefined },
    agents: { resolve: () => Promise.resolve({ ok: true, ref: AGENT, skipped: [], rest: [] }), baseOf: () => Promise.resolve(null) },
    providers: createProviderRegistry(),
    steps: job.steps, review: job.review,
    // Vòng đời finding thật, trên DB trong bộ nhớ: luật dừng khi kẹt (F07 R6) đọc từ đó.
    findings: createFindingsPort({ db, now: Date.now }),
    // Bước giả không gọi cổng nào ngoài `human` (của lõi).
    stepGateways: () => ({}) as StepGateways,
    settings: { maxParallel: () => 1, locale: () => 'vi' },
    snapshotSources: { promptFile: (_scope, file) => Promise.resolve(job.prompts.has(file) ? looseRefs(job.prompts.get(file) ?? '') : null) },
    onClose: () => {}, onError,
  };
}

const RUNS_SQL = 'SELECT id, step_id AS stepId, attempt, state FROM step_runs WHERE session_id = ? ORDER BY rowid LIMIT ?';

/** Session dừng vì kẹt (F07 R6) chỉ ghi `step_failed` (danh sách đóng, 02 §13); lý do `stuck` nằm ở bước cuối. */
function endReason(db: KernelServices['db'], row: SessionRow): string | null {
  const last = db.prepare('SELECT reason FROM step_runs WHERE session_id = ? ORDER BY rowid DESC LIMIT 1').get<{ reason: string | null }>(row.id);
  return last?.reason === 'stuck' ? last.reason : row.stateReason;
}

function traceOf(db: KernelServices['db'], row: SessionRow): DryRunTrace {
  const truncated = row.state === 'running';
  const failed = row.state === 'failed';
  const runs = db.prepare(RUNS_SQL).all<{ id: string; stepId: string; attempt: number; state: string }>(row.id, WORKFLOW_EDIT_LIMITS.runs).flatMap(({ state, ...r }) => {
    if (state === 'passed' || state === 'failed' || state === 'skipped') return [{ ...r, result: state } as const];
    // Bước hội thoại (`loop: input`) giữ step run mở; bị cắt thì dòng mở là bước chưa chạy.
    return truncated ? [] : [{ ...r, result: failed ? 'failed' : 'passed' } as const];
  });
  return { runs, end: { state: truncated ? 'truncated' : failed ? 'failed' : 'succeeded', reason: failed ? endReason(db, row) : null } };
}

/** Như scheduler: `queued → running`, chạy tới khi session dừng; người duyệt giả đã trả lời thì cho chạy tiếp. */
async function drive(services: KernelServices, rt: KernelRuntime, job: DryRunJob, id: string, onError: (err: unknown) => void): Promise<SessionRow> {
  const runner = createRunner({ services, rt, publish: () => {}, onError });
  let finished = 0;
  services.bus.subscribe((events) => {
    finished += events.filter((e) => e.type === 'step_finished').length;
    // Dừng ở ranh giới bước như lúc tắt engine: session còn `running` là dấu bị cắt.
    if (finished >= WORKFLOW_EDIT_LIMITS.runs) runner.abort(id, 'shutdown');
  });
  // Lần chạy tiếp nào cũng xong ít nhất một bước: quá trần là yêu cầu chờ mà người duyệt giả không trả lời được.
  for (let turns = 0; turns <= WORKFLOW_EDIT_LIMITS.runs; turns++) {
    transition(services, id, 'running', { from: ['queued'] });
    runner.start(id);
    await runner.idle();
    const row = requireSessionRow(services.db, id);
    // Bước hội thoại chờ người gõ mãi, không có bước sau: coi như xong.
    const chat = job.workflow.steps.find((s) => s.id === row.currentStepId)?.loop === 'input';
    if (row.state !== 'waiting' || chat) return row;
    transition(services, id, 'queued', { from: ['waiting'] });
  }
  throw new Error('Chạy thử: bước chờ người không có câu trả lời');
}

/** `DryRunPort`: một lần chạy thử. Lỗi của chính bộ máy thì ném, không trả thành kết quả của workflow. */
export async function runDry(job: DryRunJob): Promise<DryRunTrace> {
  const errors: unknown[] = [];
  const onError = (err: unknown) => void errors.push(err);
  const db = openStore(MEMORY_DB);
  try {
    // Lõi tìm output `git.pr` mỗi lần đọc session; hàng trăm step run mà không có chỉ mục này thì mỗi lượt mất vài ms.
    db.exec('CREATE INDEX dry_run_steps ON step_runs(session_id, step_id)');
    const bus = createEventBus(onError);
    const keyring = { activeKeyId: 'dry-run', keys: [{ id: 'dry-run', keyHex: randomBytes(32).toString('hex') }] };
    const services: KernelServices = { db, bus, now: Date.now, events: createEventLog({ db, keyring, bus, now: Date.now, onError }) };
    const rt = runtimeOf(job, db, onError);
    const { id } = await createSession(services, rt, () => {}, { workflowId: job.workflow.id, params: job.params, ...(job.request === null ? {} : { request: job.request }) });
    const row = await drive(services, rt, job, id, onError);
    if (errors.length > 0) throw errors[0];
    return traceOf(db, row);
  } finally {
    db.close();
  }
}
