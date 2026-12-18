// Tham số của `aidev-cli run <workflowId> --project <path> --request "…" --param key=value` (F02 §6) và
// `aidev-cli resume <sessionId>` (T-06-36, Q5-F06-5). `--param` lặp cùng key → danh sách (kiểu `list`); kiểu khác do
// `validateSessionInput` đổi từ chuỗi. Không có lệnh duyệt / tin cậy (Q5-F06-5: agent có shell gọi được, trái INV-10).

export interface RunArgs {
  workflowId: string;
  project?: string;
  request?: string;
  params: Record<string, string | string[]>;
  /** Dùng provider giả (test / CI chạy từ mã nguồn). */
  fakeAgent: boolean;
  /** Kịch bản YAML của provider giả theo bước + attempt (kéo theo `fakeAgent`). */
  fakeScript?: string;
  /** Hạn chờ session dừng (ms). */
  timeoutMs: number;
}

export interface ResumeArgs {
  sessionId: string;
  fakeAgent: boolean;
  fakeScript?: string;
  timeoutMs: number;
}

export type CliArgs = ({ command: 'run' } & RunArgs) | ({ command: 'resume' } & ResumeArgs);

export class ArgsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ArgsError';
  }
}

export const DEFAULT_TIMEOUT_MS = 30 * 60_000;

export const USAGE = [
  'aidev-cli run <workflowId> [--project <path>] [--request "…"] [--param key=value]… [--fake-agent | --fake-script <yaml>] [--timeout <giây>]',
  'aidev-cli resume <sessionId> [--fake-agent | --fake-script <yaml>] [--timeout <giây>]',
].join('\n');

function addParam(params: RunArgs['params'], raw: string): void {
  const eq = raw.indexOf('=');
  if (eq <= 0) throw new ArgsError(`--param cần dạng key=value: ${raw}`);
  const key = raw.slice(0, eq);
  const value = raw.slice(eq + 1);
  const prev = params[key];
  params[key] = prev === undefined ? value : [...(Array.isArray(prev) ? prev : [prev]), value];
}

/** Phần chung của hai lệnh; `extra` xử lý tham số riêng (trả `false` = không phải của nó). */
function scan(
  rest: readonly string[],
  extra: (flag: string, value: () => string) => boolean,
  positional: (a: string) => void,
): { fakeAgent: boolean; fakeScript?: string; timeoutMs: number } {
  const out: { fakeAgent: boolean; fakeScript?: string; timeoutMs: number } = { fakeAgent: false, timeoutMs: DEFAULT_TIMEOUT_MS };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i] ?? '';
    const value = (): string => {
      const v = rest[++i];
      if (v === undefined) throw new ArgsError(`${a} thiếu giá trị`);
      return v;
    };
    if (a === '--fake-agent') out.fakeAgent = true;
    else if (a === '--fake-script') {
      out.fakeScript = value();
      out.fakeAgent = true;
    } else if (a === '--timeout') {
      const s = Number(value());
      if (!Number.isFinite(s) || s <= 0) throw new ArgsError('--timeout phải là số giây > 0');
      out.timeoutMs = s * 1000;
    } else if (extra(a, value)) continue;
    else if (a.startsWith('--')) throw new ArgsError(`tham số lạ: ${a}`);
    else positional(a);
  }
  return out;
}

/** `argv` không gồm `node` và tên script; phần tử đầu là lệnh (`run`). */
export function parseRunArgs(argv: readonly string[]): RunArgs {
  const [cmd, ...rest] = argv;
  if (cmd !== 'run') throw new ArgsError(`lệnh không hỗ trợ: ${cmd ?? '(trống)'}\n${USAGE}`);
  const run: Partial<RunArgs> & { params: RunArgs['params'] } = { params: {} };
  const common = scan(
    rest,
    (a, value) => {
      if (a === '--project') run.project = value();
      else if (a === '--request') run.request = value();
      else if (a === '--param') addParam(run.params, value());
      else return false;
      return true;
    },
    (a) => {
      if (run.workflowId !== undefined) throw new ArgsError(`thừa tham số: ${a}`);
      run.workflowId = a;
    },
  );
  if (!run.workflowId) throw new ArgsError(`thiếu workflowId\n${USAGE}`);
  return { ...run, ...common } as RunArgs;
}

export function parseResumeArgs(argv: readonly string[]): ResumeArgs {
  const [cmd, ...rest] = argv;
  if (cmd !== 'resume') throw new ArgsError(`lệnh không hỗ trợ: ${cmd ?? '(trống)'}\n${USAGE}`);
  let sessionId: string | undefined;
  const common = scan(rest, () => false, (a) => {
    if (sessionId !== undefined) throw new ArgsError(`thừa tham số: ${a}`);
    sessionId = a;
  });
  if (!sessionId) throw new ArgsError(`thiếu sessionId\n${USAGE}`);
  return { sessionId, ...common };
}

export function parseCliArgs(argv: readonly string[]): CliArgs {
  if (argv[0] === 'resume') return { command: 'resume', ...parseResumeArgs(argv) };
  return { command: 'run', ...parseRunArgs(argv) };
}
