// Kịch bản `provider-fake` theo bước + attempt (T-06-36: `aidev-cli --fake-script <yaml>`; bản E2E dùng lại được).
// Chỉ cho test / headless chạy từ mã nguồn (provider-fake không có trong bản phát hành, xem `providers.ts`).
//
//   schema: aidev/fake-script@1
//   steps:
//     plan:                       # id bước agent của workflow
//       - text: "Plan: …"         # attempt 1
//     code:
//       - files: { a.ts: "…" }    # ghi (tương đối với cwd của lượt; null = xoá) trước khi trả lời
//         text: "đã sửa"
//       - text: "sửa lần 2"       # attempt 2; attempt vượt danh sách → dùng phần tử cuối
//         reads: [".aidev/memory/x.md"]   # agent mở đọc file (tool `Read`, tương đối với cwd) sau khi ghi `files`
//     review:
//       structured: { verdict: pass }   # một object = mọi attempt
//     chat:
//       partial: ["Phần đầu ", { wait: "C:/tạm/cổng" }, "phần sau."]   # chữ hiện dần (02 §5 "Chữ dở"), rồi bản đầy đủ
//
// `partial`: chuỗi = một mẩu chữ dở; `wait` = đường dẫn tuyệt đối, dừng ở đó tới khi có file này (test tự mở cổng) hoặc lượt
// bị dừng. Vắng `text` → câu trả lời đầy đủ là các mẩu ghép lại.
//
// `record`: đường dẫn tuyệt đối; mỗi lượt nối vào đó một dòng JSON (`FakeTurnRecord`) ghi đúng những gì provider đã nhận.
//
// Bước / attempt lấy từ step run `running` của session có workspace trùng `cwd` (bộ đếm attempt trong DB, nên `resume`
// ở tiến trình khác vẫn khớp). Bước không có trong kịch bản → lượt lỗi `internal` (không đoán câu trả lời).
import fs from 'node:fs';
import path from 'node:path';
import type { AgentEvent, AgentRunInput, Db } from '@aidev/contracts';
import type { FakeStep } from '@aidev/provider-fake';
import { parse } from 'yaml';

export const FAKE_SCRIPT_SCHEMA = 'aidev/fake-script@1';

/** Một mẩu chữ dở, hoặc chỗ chờ file cổng (đường dẫn tuyệt đối). */
export type FakeScriptPartial = string | { wait: string };

export interface FakeScriptTurn {
  text?: string;
  /** Chữ hiện dần trước câu trả lời đầy đủ. */
  partial?: FakeScriptPartial[];
  /** Đường dẫn tương đối với cwd → nội dung UTF-8; `null` = xoá file. */
  files?: Record<string, string | null>;
  /** File agent mở đọc bằng tool `Read` (tương đối với cwd, file phải có); đọc sau khi ghi `files`. */
  reads?: string[];
  /** `done.structured` (bước có `output_schema`). */
  structured?: unknown;
  /** File (đường dẫn tuyệt đối) nhận bản ghi của lượt. */
  record?: string;
}

/** Một dòng của file `record`: đúng prompt và ảnh provider nhận (F18 R15). */
export interface FakeTurnRecord extends FakeStepRef {
  prompt: string;
  /** `data`: nội dung ảnh, base64. */
  images: { mediaType: string; data: string }[];
}

export interface FakeScriptSpec {
  steps: Record<string, FakeScriptTurn[]>;
}

export interface FakeStepRef {
  stepId: string;
  attempt: number;
}

export class FakeScriptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FakeScriptError';
  }
}

const TURN_KEYS = new Set(['text', 'partial', 'files', 'reads', 'structured', 'record']);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function parsePartial(raw: unknown, where: string): FakeScriptPartial[] {
  if (!Array.isArray(raw)) throw new FakeScriptError(`${where}: cần danh sách mẩu chữ hoặc {wait}`);
  return raw.map((p: unknown, i) => {
    if (typeof p === 'string') return p;
    if (isObj(p) && Object.keys(p).join() === 'wait' && typeof p['wait'] === 'string' && path.isAbsolute(p['wait'])) return { wait: p['wait'] };
    throw new FakeScriptError(`${where}[${i}]: cần chuỗi hoặc {wait: <đường dẫn tuyệt đối>}`);
  });
}

function parseTurn(raw: unknown, where: string): FakeScriptTurn {
  if (!isObj(raw)) throw new FakeScriptError(`${where}: cần object {text?, partial?, files?, reads?, structured?, record?}`);
  for (const k of Object.keys(raw)) if (!TURN_KEYS.has(k)) throw new FakeScriptError(`${where}: khoá lạ "${k}"`);
  const turn: FakeScriptTurn = {};
  if (raw['text'] !== undefined) {
    if (typeof raw['text'] !== 'string') throw new FakeScriptError(`${where}.text: cần chuỗi`);
    turn.text = raw['text'];
  }
  if (raw['partial'] !== undefined) turn.partial = parsePartial(raw['partial'], `${where}.partial`);
  if (raw['files'] !== undefined) {
    const files = raw['files'];
    if (!isObj(files)) throw new FakeScriptError(`${where}.files: cần object đường dẫn → nội dung`);
    for (const [p, c] of Object.entries(files)) {
      if (!safeRelative(p)) throw new FakeScriptError(`${where}.files: đường dẫn không hợp lệ "${p}"`);
      if (typeof c !== 'string' && c !== null) throw new FakeScriptError(`${where}.files["${p}"]: cần chuỗi hoặc null`);
    }
    turn.files = files as Record<string, string | null>;
  }
  if (raw['reads'] !== undefined) {
    const reads = raw['reads'];
    if (!Array.isArray(reads)) throw new FakeScriptError(`${where}.reads: cần danh sách đường dẫn`);
    for (const p of reads) if (typeof p !== 'string' || !safeRelative(p)) throw new FakeScriptError(`${where}.reads: đường dẫn không hợp lệ "${String(p)}"`);
    turn.reads = reads as string[];
  }
  if (raw['structured'] !== undefined) turn.structured = raw['structured'];
  if (raw['record'] !== undefined) {
    if (typeof raw['record'] !== 'string' || !path.isAbsolute(raw['record'])) throw new FakeScriptError(`${where}.record: cần đường dẫn tuyệt đối`);
    turn.record = raw['record'];
  }
  return turn;
}

/** Tương đối, không `..`, không trong `.git`. */
function safeRelative(p: string): boolean {
  if (p === '' || path.isAbsolute(p) || /^[a-z]:/i.test(p) || p.includes('\u0000')) return false;
  const segs = p.split(/[\\/]/);
  return !segs.some((s) => s === '..' || s === '') && segs[0]?.toLowerCase() !== '.git';
}

/** Parse + kiểm YAML kịch bản; sai → `FakeScriptError` có vị trí. */
export function parseFakeScript(text: string): FakeScriptSpec {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (err) {
    throw new FakeScriptError(`YAML lỗi: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!isObj(raw)) throw new FakeScriptError('cần object có schema + steps');
  if (raw['schema'] !== FAKE_SCRIPT_SCHEMA) throw new FakeScriptError(`schema phải là ${FAKE_SCRIPT_SCHEMA}`);
  for (const k of Object.keys(raw)) if (k !== 'schema' && k !== 'steps') throw new FakeScriptError(`khoá lạ "${k}"`);
  const steps = raw['steps'];
  if (!isObj(steps) || Object.keys(steps).length === 0) throw new FakeScriptError('steps: cần ít nhất một bước');
  const out: Record<string, FakeScriptTurn[]> = {};
  for (const [id, v] of Object.entries(steps)) {
    const list = Array.isArray(v) ? v : [v];
    if (list.length === 0) throw new FakeScriptError(`steps.${id}: danh sách rỗng`);
    out[id] = list.map((t, i) => parseTurn(t, `steps.${id}[${i}]`));
  }
  return { steps: out };
}

const samePath = (a: string, b: string) => {
  const n = (p: string) => path.resolve(p).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b);
};

/**
 * Bước agent đang chạy ứng với `cwd`: step run `running` của session có `workspace_json.path` (hoặc thư mục project)
 * trùng `cwd`; không khớp mà chỉ có đúng một step run đang chạy → lấy nó. Không xác định được → `null`.
 */
export function runningAgentStep(db: Db, cwd: string): FakeStepRef | null {
  const rows = db.prepare(
    `SELECT sr.step_id AS stepId, sr.attempt AS attempt, s.workspace_json AS ws, p.path AS projectPath
       FROM step_runs sr JOIN sessions s ON s.id = sr.session_id LEFT JOIN projects p ON p.id = s.project_id
      WHERE sr.state = 'running' ORDER BY sr.rowid`,
  ).all<{ stepId: string; attempt: number; ws: string | null; projectPath: string | null }>();
  const wsPath = (ws: string | null): string | null => {
    try {
      const v = ws ? (JSON.parse(ws) as { path?: unknown }).path : null;
      return typeof v === 'string' ? v : null;
    } catch {
      return null;
    }
  };
  const hit = rows.filter((r) => {
    const dir = wsPath(r.ws) ?? r.projectPath;
    return dir !== null && samePath(dir, cwd);
  });
  const one = hit.length === 1 ? hit[0] : rows.length === 1 ? rows[0] : undefined;
  return one ? { stepId: one.stepId, attempt: one.attempt } : null;
}

function insideCwd(cwd: string, key: 'files' | 'reads', rel: string): string {
  const file = path.resolve(cwd, rel);
  const back = path.relative(path.resolve(cwd), file);
  if (back.startsWith('..') || path.isAbsolute(back)) throw new FakeScriptError(`${key}: "${rel}" ra ngoài cwd`);
  return file;
}

function applyFiles(cwd: string, files: Record<string, string | null>): void {
  for (const [rel, content] of Object.entries(files)) {
    const file = insideCwd(cwd, 'files', rel);
    if (content === null) fs.rmSync(file, { force: true });
    else {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content, 'utf8');
    }
  }
}

const ev = (event: AgentEvent) => ({ kind: 'event' as const, event });

/** Độ dài đoạn đầu kết quả tool mà event của provider thật mang theo. */
const SUMMARY_CHARS = 300;

/** Cặp `tool_call` + `tool_result` của tool `Read`, cùng dạng event của provider thật (đường dẫn tuyệt đối, đoạn đầu nội dung). */
function readEvents(cwd: string, reads: readonly string[]) {
  return reads.flatMap((rel, i) => {
    const file = insideCwd(cwd, 'reads', rel);
    const id = `fake-read-${i + 1}`;
    const summary = fs.readFileSync(file, 'utf8').slice(0, SUMMARY_CHARS);
    return [ev({ type: 'tool_call', id, name: 'Read', input: { file_path: file } }), ev({ type: 'tool_result', id, ok: true, summary })];
  });
}

/** Các bước chữ dở của lượt; provider không có ai nghe thì tự bỏ qua mẩu chữ. */
function partialSteps(partial: readonly FakeScriptPartial[]): FakeStep[] {
  return partial.map((p) => (typeof p === 'string' ? { kind: 'partial', partial: { type: 'delta', text: p } } : { kind: 'until', ready: () => fs.existsSync(p.wait) }));
}

/** Câu trả lời đầy đủ: `text`, không có thì các mẩu chữ dở ghép lại, không có nữa thì câu mặc định theo bước. */
function answerOf(turn: FakeScriptTurn, at: FakeStepRef): string {
  return turn.text ?? turn.partial?.filter((p) => typeof p === 'string').join('') ?? `fake: ${at.stepId} #${at.attempt}`;
}

function recordTurn(file: string, at: FakeStepRef, input: AgentRunInput): void {
  const images = (input.attachments ?? []).map((a) => ({ mediaType: a.mediaType, data: fs.readFileSync(a.path).toString('base64') }));
  const line: FakeTurnRecord = { ...at, prompt: input.prompt, images };
  fs.appendFileSync(file, `${JSON.stringify(line)}\n`);
}

/** Hàm kịch bản cho `createProviders({fakeScript})`; `locate` thường là `runningAgentStep` trên DB của engine. */
export function fakeScriptRunner(spec: FakeScriptSpec, locate: (cwd: string) => FakeStepRef | null) {
  return (input: AgentRunInput): FakeStep[] => {
    const at = locate(input.cwd);
    const turns = at ? spec.steps[at.stepId] : undefined;
    if (!at || !turns) {
      const what = at ? `bước ${at.stepId}` : `cwd ${input.cwd}`;
      return [ev({ type: 'error', code: 'internal', message: `fake-script: không có lượt cho ${what}`, retryable: false })];
    }
    const turn = turns[Math.min(at.attempt, turns.length) - 1] ?? {};
    let tools: ReturnType<typeof readEvents>;
    try {
      if (turn.record) recordTurn(turn.record, at, input);
      if (turn.files) applyFiles(input.cwd, turn.files);
      tools = readEvents(input.cwd, turn.reads ?? []);
    } catch (err) {
      return [ev({ type: 'error', code: 'internal', message: `fake-script: ${err instanceof Error ? err.message : String(err)}`, retryable: false })];
    }
    const text = answerOf(turn, at);
    return [
      ...tools,
      ...partialSteps(turn.partial ?? []),
      ev({ type: 'text', text }),
      ev({ type: 'usage', scope: 'call', input: 10, output: 5, cacheRead: 0, cacheWrite: 0 }),
      ev({ type: 'usage', scope: 'session_total', input: 10, output: 5, cacheRead: 0, cacheWrite: 0 }),
      ev({ type: 'done', sdkSessionId: input.resumeSessionId ?? 'fake-session', finalText: text, ...(turn.structured !== undefined ? { structured: turn.structured } : {}) }),
    ];
  };
}
