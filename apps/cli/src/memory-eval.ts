// `aidev-cli memory eval --strategy score@1,navigate@1 [--level lean,standard,deep] [--project <path>]` (F15 R13, R51; AC-15-31;
// T-15-15). Gọi command `memory.eval.run` của engine trong process (dataset `.aidev/evals/memory/*.jsonl` của project ở commit cấu
// hình, cộng file chỉ có trên máy); không gọi mạng, không gọi Jev. Báo cáo Markdown ra stdout; không in nội dung dataset.
import type { ApiInput, ApiOutput, EngineApi } from '@aidev/contracts';
import { ArgsError, USAGE } from './args.ts';
import { plain } from './memory-lint.ts';

export interface MemoryEvalArgs {
  project: string;
  strategies: string[];
  levels?: string[];
}

export const isMemoryEval = (argv: readonly string[]): boolean => argv[0] === 'memory' && argv[1] === 'eval';

const list = (flag: string, v: string): string[] => {
  const items = v.split(',').map((s) => s.trim());
  if (items.some((s) => s === '')) throw new ArgsError(`${flag} cần danh sách cách nhau bởi dấu phẩy, không có mục trống: ${v}`);
  return items;
};

/** `argv` gồm cả `memory eval`. */
export function parseMemoryEvalArgs(argv: readonly string[]): MemoryEvalArgs {
  const out: Partial<MemoryEvalArgs> & { project: string } = { project: '.' };
  const rest = argv.slice(2);
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i] ?? '';
    if (a !== '--project' && a !== '--strategy' && a !== '--level') throw new ArgsError(`${a.startsWith('--') ? 'tham số lạ' : 'thừa tham số'}: ${a}\n${USAGE}`);
    const v = rest[++i];
    if (v === undefined || v === '') throw new ArgsError(`${a} thiếu giá trị`);
    if (a === '--project') out.project = v;
    else if (a === '--strategy') out.strategies = list(a, v);
    else out.levels = list(a, v);
  }
  if (!out.strategies) throw new ArgsError(`thiếu --strategy\n${USAGE}`);
  return { project: out.project, strategies: out.strategies, ...(out.levels ? { levels: out.levels } : {}) };
}

const pct = (v: number): string => `${(v * 100).toFixed(1)} %`;
const row = (...cells: (string | number)[]): string => `| ${cells.join(' | ')} |`;

export function renderMemoryEval(r: ApiOutput<'memory.eval.run'>): string[] {
  return [
    '# Eval memory', '',
    `- Dataset: ${r.rows} dòng, mã ${r.datasetHash.slice(0, 12)}`,
    `- Lần chạy: ${r.runId} (đã ghi memory_eval_runs)`,
    '', row('Chiến lược', 'Mức', 'Dòng', 'Recall', 'Precision', 'Chọn trúng stale', 'Token ước lượng / khối'), row('---', '---', '---', '---', '---', '---', '---'),
    ...r.metrics.map((m) => row(plain(m.strategy), m.level, m.rows, pct(m.recall), pct(m.precision), pct(m.staleRate), Math.round(m.tokensEst))),
  ];
}

/** `project`: id project của `--project` (đăng ký nếu chưa có). Lỗi API để `runCli` in. */
export async function memoryEvalCommand(api: EngineApi, argv: readonly string[], project: (path: string) => Promise<string>, io: { out(line: string): void; err(line: string): void }): Promise<number> {
  const args = parseMemoryEvalArgs(argv);
  const projectId = await project(args.project);
  io.err(`eval memory: ${args.strategies.join(', ')} trên dataset của project (không gọi mạng)`);
  // Chiến lược / mức sai: router của engine kiểm theo contract, trả `invalid_input` kèm trường lỗi.
  const input = { projectId, strategies: args.strategies, ...(args.levels ? { levels: args.levels } : {}) } as ApiInput<'memory.eval.run'>;
  const report = await api.call('memory.eval.run', input);
  for (const l of renderMemoryEval(report)) io.out(l);
  return 0;
}
