// Tham số của `aidev-cli run <workflowId> --project <path> --request "…" --param key=value` (F02 §6).
// `--param` lặp cùng key → danh sách (kiểu `list`); kiểu khác do `validateSessionInput` đổi từ chuỗi.

export interface RunArgs {
  workflowId: string;
  project?: string;
  request?: string;
  params: Record<string, string | string[]>;
  /** Dùng provider giả (test / CI chạy từ mã nguồn). */
  fakeAgent: boolean;
  /** Hạn chờ session dừng (ms). */
  timeoutMs: number;
}

export class ArgsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ArgsError';
  }
}

export const DEFAULT_TIMEOUT_MS = 30 * 60_000;

export const USAGE = 'aidev-cli run <workflowId> [--project <path>] [--request "…"] [--param key=value]… [--fake-agent] [--timeout <giây>]';

function addParam(params: RunArgs['params'], raw: string): void {
  const eq = raw.indexOf('=');
  if (eq <= 0) throw new ArgsError(`--param cần dạng key=value: ${raw}`);
  const key = raw.slice(0, eq);
  const value = raw.slice(eq + 1);
  const prev = params[key];
  params[key] = prev === undefined ? value : [...(Array.isArray(prev) ? prev : [prev]), value];
}

/** `argv` không gồm `node` và tên script; phần tử đầu là lệnh (`run`). */
export function parseRunArgs(argv: readonly string[]): RunArgs {
  const [cmd, ...rest] = argv;
  if (cmd !== 'run') throw new ArgsError(`lệnh không hỗ trợ: ${cmd ?? '(trống)'}\n${USAGE}`);
  const out: Partial<RunArgs> & { params: RunArgs['params'] } = { params: {}, fakeAgent: false, timeoutMs: DEFAULT_TIMEOUT_MS };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i] ?? '';
    const value = (): string => {
      const v = rest[++i];
      if (v === undefined) throw new ArgsError(`${a} thiếu giá trị`);
      return v;
    };
    if (a === '--project') out.project = value();
    else if (a === '--request') out.request = value();
    else if (a === '--param') addParam(out.params, value());
    else if (a === '--fake-agent') out.fakeAgent = true;
    else if (a === '--timeout') {
      const s = Number(value());
      if (!Number.isFinite(s) || s <= 0) throw new ArgsError('--timeout phải là số giây > 0');
      out.timeoutMs = s * 1000;
    } else if (a.startsWith('--')) throw new ArgsError(`tham số lạ: ${a}`);
    else if (out.workflowId === undefined) out.workflowId = a;
    else throw new ArgsError(`thừa tham số: ${a}`);
  }
  if (!out.workflowId) throw new ArgsError(`thiếu workflowId\n${USAGE}`);
  return out as RunArgs;
}
