// `aidev-cli run` (F02 §6, T-04-17 / T-02-04): tạo session qua Engine API như UI — kiểm đầu vào bằng CÙNG
// `validateSessionInput` (AC-02-08), rồi chờ session dừng (`waiting` / kết thúc) và in câu trả lời của agent.
// Mã thoát: 0 = xong / chờ người dùng; 1 = session failed / cancelled / lỗi engine; 2 = đầu vào sai.
import {
  ApiFailure, TERMINAL_STATES, validateSessionInput, type EngineApi, type SessionDetail, type TranscriptEntry,
} from '@aidev/contracts';
import { ArgsError, parseRunArgs, type RunArgs } from './args.ts';

export interface RunIo {
  out(line: string): void;
  err(line: string): void;
  sleep?(ms: number): Promise<void>;
  now?(): number;
}

export const EXIT_OK = 0;
export const EXIT_FAILED = 1;
export const EXIT_INPUT = 2;
const POLL_MS = 200;

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Lỗi in ra stderr dạng một dòng JSON `{error, message, fieldErrors?}` (máy đọc được, giống envelope API). */
function printError(io: RunIo, err: unknown): number {
  if (err instanceof ArgsError) {
    io.err(JSON.stringify({ error: 'invalid_args', message: err.message }));
    return EXIT_INPUT;
  }
  if (err instanceof ApiFailure) {
    const { code, message, fieldErrors } = err.error;
    io.err(JSON.stringify({ error: code, message, ...(fieldErrors ? { fieldErrors } : {}) }));
    return code === 'invalid_input' || code === 'validation_failed' ? EXIT_INPUT : EXIT_FAILED;
  }
  io.err(JSON.stringify({ error: 'internal', message: err instanceof Error ? err.message : String(err) }));
  return EXIT_FAILED;
}

async function projectId(api: EngineApi, args: RunArgs): Promise<string | undefined> {
  if (args.project === undefined) return undefined;
  const { project } = await api.call('project.register', { path: args.project });
  return project.id;
}

async function waitSettled(api: EngineApi, id: string, args: RunArgs, io: RunIo): Promise<SessionDetail> {
  const sleep = io.sleep ?? realSleep;
  const now = io.now ?? Date.now;
  const end = now() + args.timeoutMs;
  for (;;) {
    const s = await api.call('session.get', { sessionId: id });
    if (s.state === 'waiting' || TERMINAL_STATES.includes(s.state)) return s;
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

export async function runCli(argv: readonly string[], api: EngineApi, io: RunIo): Promise<number> {
  try {
    const args = parseRunArgs(argv);
    const pid = await projectId(api, args);
    const { workflow } = await api.call('workflow.get', { id: args.workflowId, ...(pid ? { projectId: pid } : {}) });
    const checked = validateSessionInput(workflow, { request: args.request ?? null, params: args.params });
    if (!checked.ok) {
      io.err(JSON.stringify({ error: checked.code, fieldErrors: checked.fieldErrors }));
      return EXIT_INPUT;
    }
    const { session } = await api.call('session.create', {
      workflowId: args.workflowId, ...(pid ? { projectId: pid } : {}),
      ...(checked.value.request !== null ? { request: checked.value.request } : {}), params: checked.value.params,
    });
    const done = await waitSettled(api, session.id, args, io);
    const page = await api.call('session.transcript', { sessionId: session.id, limit: 200 });
    for (const text of answers(page.items)) io.out(text);
    io.err(JSON.stringify({ session: done.id, state: done.state, stateReason: done.stateReason ?? null, waitingFor: done.waitingFor ?? null }));
    return done.state === 'failed' || done.state === 'cancelled' ? EXIT_FAILED : EXIT_OK;
  } catch (err) {
    return printError(io, err);
  }
}
