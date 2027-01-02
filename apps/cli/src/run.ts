// `aidev-cli run` (F02 §6, T-04-17 / T-02-04): tạo session qua Engine API như UI — kiểm đầu vào bằng CÙNG
// `validateSessionInput` (AC-02-08), rồi theo dõi tới khi session dừng (`waiting` / `paused` / kết thúc) và in câu trả lời.
// T-06-36: in tiến độ từng bước (stderr) + link PR (stdout); `aidev-cli resume <id>` chạy tiếp session của CLI.
// Không có lệnh duyệt / tin cậy (Q5-F06-5, INV-10): chờ duyệt → mã thoát riêng + hướng dẫn chạy trong app desktop (app không thấy
// session của CLI vì `AIDEV_HOME` riêng). `resume` dùng cho session `paused` / `failed` còn chạy tiếp được.
// T-05-13: `session.create` gửi `expectedWorkflow` = bản `workflow.get` vừa đọc (plan F05 §11.2); workflow của project chưa tin cậy
// hay vừa đổi → dừng kèm hướng dẫn, CLI không tin cậy hộ (§11.8 mục 7).
// Mã thoát: 0 = xong / chờ nhập (chat); 1 = failed / cancelled / paused / lỗi engine; 2 = đầu vào sai; 3 = chờ duyệt.
import {
  ApiFailure, TERMINAL_STATES, validateSessionInput, WORKFLOW_CHANGED, type ApiError, type EngineApi, type SessionDetail, type StepView, type TranscriptEntry,
} from '@aidev/contracts';
import type { DecisionEval } from '@aidev/engine-host';
import { ArgsError, parseCliArgs, type ResumeArgs, type RunArgs } from './args.ts';
import { evalCommand } from './decide-eval.ts';
import { isMemoryEval, memoryEvalCommand } from './memory-eval.ts';
import { plain } from './memory-lint.ts';

export interface RunIo {
  out(line: string): void;
  err(line: string): void;
  sleep?(ms: number): Promise<void>;
  now?(): number;
}

export const EXIT_OK = 0;
export const EXIT_FAILED = 1;
export const EXIT_INPUT = 2;
/** Session dừng ở `waiting(approval)`: CLI không duyệt được, việc cần duyệt chạy trong app desktop (Q5-F06-5). */
export const EXIT_WAITING_APPROVAL = 3;
const POLL_MS = 200;

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Hướng dẫn kèm lỗi mà CLI không tự xử lý được: tin cậy chỉ làm trong app (Q5-F06-5, INV-10, INV-21); workflow đổi giữa lúc đọc và
 * lúc tạo (AC-05-18). Tên file là chữ của repo: in qua `JSON.stringify` để ký tự điều khiển không vào terminal nguyên dạng.
 */
function guidance(e: ApiError): string | null {
  if (e.code === 'conflict' && e.reason === WORKFLOW_CHANGED) {
    return 'workflow vừa đổi ở base giữa lúc đọc và lúc tạo session (ví dụ fetch được bản mới): chưa tạo gì, chạy lại lệnh để dùng bản mới';
  }
  if (e.code !== 'trust_required') return null;
  const wf = e.trust?.workflow;
  const commands = e.trust ? e.trust.added.length + e.trust.changed.length + e.trust.removed.length : 0;
  const lines: string[] = [];
  if (commands > 0 || !wf) lines.push('project cần tin cậy lệnh của .aidev/ trước');
  if (wf) lines.push(`workflow ${JSON.stringify(wf.id)} ${wf.source === 'user' ? 'của bạn khác lần app lưu gần nhất' : `của project chưa được tin cậy đúng nội dung ở commit ${wf.configSha?.slice(0, 12)}`}: ${wf.files.map((f) => `${f.kind} ${JSON.stringify(f.path)} (${f.reason})`).join(', ')}`);
  return `${lines.join('; ')}. CLI không có lệnh tin cậy (INV-10): hãy thêm project và chạy workflow này trong app aidev để xem và tin cậy`;
}

/** Khoá của `fieldErrors` là tên tham số người dùng gõ, nên cũng phải che. */
const plainFields = (e: Readonly<Record<string, string>>) => Object.fromEntries(Object.entries(e).map(([k, v]) => [plain(k), plain(v)]));

/** Lỗi in ra stderr dạng một dòng JSON `{error, message, fieldErrors?}` (máy đọc được, giống envelope API). */
function printError(io: RunIo, err: unknown): number {
  if (err instanceof ArgsError) {
    io.err(JSON.stringify({ error: 'invalid_args', message: plain(err.message) }));
    return EXIT_INPUT;
  }
  if (err instanceof ApiFailure) {
    const { code, message, fieldErrors } = err.error;
    const hint = guidance(err.error);
    if (hint) io.err(plain(hint));
    io.err(JSON.stringify({ error: code, message: plain(message), ...(fieldErrors ? { fieldErrors: plainFields(fieldErrors) } : {}) }));
    return code === 'invalid_input' || code === 'validation_failed' ? EXIT_INPUT : EXIT_FAILED;
  }
  io.err(JSON.stringify({ error: 'internal', message: plain(err instanceof Error ? err.message : String(err)) }));
  return EXIT_FAILED;
}

async function projectId(api: EngineApi, args: RunArgs): Promise<string | undefined> {
  return args.project === undefined ? undefined : registerProject(api, args.project);
}

/** Project của `--project`: đăng ký lần đầu; đã có trong `AIDEV_HOME` của CLI (`conflict: duplicate`) → dùng lại. */
export async function registerProject(api: EngineApi, path: string): Promise<string> {
  try {
    const { project } = await api.call('project.register', { path });
    return project.id;
  } catch (err) {
    const e = err instanceof ApiFailure ? err.error : null;
    const id = e?.code === 'conflict' && e.reason === 'duplicate' ? e.details?.['projectId'] : undefined;
    if (typeof id === 'string') return id;
    throw err;
  }
}

/** Dòng tiến độ của một bước khi trạng thái / số lần chạy đổi so với lần xem trước. */
function progress(prev: Map<string, string>, steps: readonly StepView[], io: RunIo): void {
  for (const s of steps) {
    const key = `${s.state}#${s.attempts}`;
    if (prev.get(s.stepId) === key) continue;
    prev.set(s.stepId, key);
    if (s.state === 'not_started') continue;
    const loop = s.loop ? ` ↺ ${s.loop.count}/${s.loop.max}` : '';
    io.err(`bước ${s.stepId} (${s.uses}${s.auto ? ', tự chèn' : ''}): ${s.state}, lần ${s.attempts}${loop}`);
  }
}

const stopped = (s: SessionDetail) => s.state === 'waiting' || s.state === 'paused' || TERMINAL_STATES.includes(s.state);

/** Theo dõi tới khi session dừng; in tiến độ bước. */
async function follow(api: EngineApi, id: string, timeoutMs: number, io: RunIo): Promise<SessionDetail> {
  const sleep = io.sleep ?? realSleep;
  const now = io.now ?? Date.now;
  const end = now() + timeoutMs;
  const seen = new Map<string, string>();
  for (;;) {
    const s = await api.call('session.get', { sessionId: id });
    const { items } = await api.call('session.steps', { sessionId: id });
    progress(seen, items, io);
    if (stopped(s)) return s;
    if (now() >= end) throw new Error(`hết hạn chờ session ${id} (${s.state})`);
    await sleep(POLL_MS);
  }
}

/** Câu trả lời của agent: `done.finalText` (hoặc các đoạn text) của trang transcript mới nhất. */
function answers(entries: readonly TranscriptEntry[]): string[] {
  const out: string[] = [];
  for (const e of entries) if (e.item.type === 'done' && 'finalText' in e.item && typeof e.item.finalText === 'string') out.push(e.item.finalText);
  return out;
}

/** In kết quả cuối: câu trả lời, link PR, hướng dẫn khi chờ duyệt, dòng JSON trạng thái; trả mã thoát. */
async function report(api: EngineApi, done: SessionDetail, io: RunIo): Promise<number> {
  const page = await api.call('session.transcript', { sessionId: done.id, limit: 200 });
  for (const text of answers(page.items)) io.out(text);
  const steps = (await api.call('session.steps', { sessionId: done.id })).items;
  const pr = steps.some((s) => s.uses === 'git.pr' && s.state === 'passed') ? (done.git?.prUrl ?? null) : null;
  if (pr) io.out(`PR: ${pr}`);
  const approval = done.state === 'waiting' && done.waitingFor === 'approval';
  if (approval) {
    io.err(`session ${done.id} chờ duyệt ở bước ${done.currentStepId ?? '?'}: CLI không có lệnh duyệt (INV-10) và app không mở được session của CLI. Workflow cần duyệt thì tạo và chạy trong app aidev.`);
  } else if (done.state === 'paused' || (done.state === 'failed' && done.resumable)) {
    io.err(`session ${done.id} dừng (${done.state}); chạy tiếp: aidev-cli resume ${done.id}`);
  }
  io.err(JSON.stringify({
    session: done.id, state: done.state, stateReason: done.stateReason ?? null, waitingFor: done.waitingFor ?? null,
    currentStepId: done.currentStepId, prUrl: pr,
  }));
  if (approval) return EXIT_WAITING_APPROVAL;
  return done.state === 'failed' || done.state === 'cancelled' || done.state === 'paused' ? EXIT_FAILED : EXIT_OK;
}

async function runCommand(api: EngineApi, args: RunArgs, io: RunIo): Promise<number> {
  const pid = await projectId(api, args);
  const { workflow, source, hash } = await api.call('workflow.get', { id: args.workflowId, ...(pid ? { projectId: pid } : {}) });
  const checked = validateSessionInput(workflow, { request: args.request ?? null, params: args.params });
  if (!checked.ok) {
    io.err(JSON.stringify({ error: checked.code, fieldErrors: plainFields(checked.fieldErrors) }));
    return EXIT_INPUT;
  }
  const { session } = await api.call('session.create', {
    workflowId: args.workflowId, ...(pid ? { projectId: pid } : {}),
    ...(checked.value.request !== null ? { request: checked.value.request } : {}), params: checked.value.params,
    expectedWorkflow: { source, hash },
  });
  io.err(`session ${session.id}: ${args.workflowId}`);
  return report(api, await follow(api, session.id, args.timeoutMs, io), io);
}

/**
 * `resume <id>`: session của CLI (cùng `AIDEV_HOME`). Còn chờ duyệt → in lại hướng dẫn, mã 3 (không có đường duyệt ở
 * đây). `paused` / `failed` chạy tiếp được → `session.resume`. Đang chạy / xếp hàng (recover khi khởi động) → theo dõi.
 */
async function resumeCommand(api: EngineApi, args: ResumeArgs, io: RunIo): Promise<number> {
  const s = await api.call('session.get', { sessionId: args.sessionId });
  if (s.state === 'paused' || (s.state === 'failed' && s.resumable)) await api.call('session.resume', { sessionId: s.id });
  else if (stopped(s)) return report(api, s, io);
  return report(api, await follow(api, s.id, args.timeoutMs, io), io);
}

/** `evaluator`: chỉ lệnh `decide eval` cần. */
export async function runCli(argv: readonly string[], api: EngineApi, io: RunIo, evaluator?: DecisionEval): Promise<number> {
  try {
    if (isMemoryEval(argv)) return await memoryEvalCommand(api, argv, (p) => registerProject(api, p), io);
    const args = parseCliArgs(argv);
    if (args.command === 'decide-eval') {
      if (!evaluator) throw new Error('chưa nối decide eval');
      return await evalCommand(evaluator, args, io);
    }
    return args.command === 'resume' ? await resumeCommand(api, args, io) : await runCommand(api, args, io);
  } catch (err) {
    return printError(io, err);
  }
}
