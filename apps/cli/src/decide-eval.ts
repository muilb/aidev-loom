// `aidev-cli decide eval <dataset.jsonl> --point <id> [--yes]` (F14 R20, AC-14-15). Mỗi ví dụ là một request tốn tiền gửi dữ liệu ra
// ngoài, nên không có `--yes` thì chỉ báo số request rồi dừng. Báo cáo Markdown ra stdout để đính kèm PR; không in nội dung dataset.
import fs from 'node:fs';
import { type DecisionEval, EvalInputError, type EvalReport, type PreparedEval } from '@aidev/engine-host';
import { ArgsError, type EvalArgs } from './args.ts';
import { plain } from './memory-lint.ts';

const EXIT = { ok: 0, failed: 1, input: 2 } as const;
const pct = (n: number, of: number): string => (of === 0 ? '—' : `${((n / of) * 100).toFixed(1)} %`);
const ms = (v: number | null): string => (v === null ? '—' : `${v} ms`);
const row = (...cells: (string | number)[]): string => `| ${cells.join(' | ')} |`;

/** Nói rõ sẽ gửi gì, đi đâu, bao nhiêu. */
function plan(p: PreparedEval, point: string): string {
  if (p.hosts.length === 0) return `${point}: ${p.questions} câu hỏi qua provider ${p.provider} (giả, không gửi request nào ra mạng)`;
  return `${point}: sẽ gửi ${p.questions} request (tối đa ${p.maxRequests} nếu phải thử lại) kèm nội dung dataset tới ${p.hosts.join(', ')}, model ${p.model}`;
}

export function renderEval(r: EvalReport): string[] {
  const wrong = r.thresholds.find((t) => t.threshold === r.current.threshold)?.wrongLines;
  return [
    `# Eval ${r.point}`, '',
    `- Model: ${r.models.join(', ') || '—'}`,
    `- Ngưỡng hiện tại: ${r.current.threshold ?? 'chưa đặt'} (${r.current.mode})`,
    `- Ví dụ: ${r.total}, có câu trả lời: ${r.answered}, lỗi: ${r.errors.length}, chưa gửi: ${r.skipped}, state bị cắt: ${r.truncated}`,
    `- Độ trễ: p50 ${ms(r.latency.p50)}, p95 ${ms(r.latency.p95)}`,
    `- Token: vào ${r.usage.inputTokens}, ra ${r.usage.outputTokens}`,
    '', '## Theo ngưỡng', '',
    row('Ngưỡng', 'Tự quyết', 'Coverage', 'Đúng', 'Độ chính xác khi tự quyết'), row('---', '---', '---', '---', '---'),
    ...r.thresholds.map((t) => row(t.threshold, t.decided, pct(t.decided, r.answered), t.correct, pct(t.correct, t.decided))),
    '', '## Phân bố xác suất của nhãn cao nhất', '',
    row('Xác suất', 'Số câu', 'Nhãn đúng'), row('---', '---', '---'),
    ...r.histogram.map((b) => row(`${b.from.toFixed(1)}–${(b.from + 0.1).toFixed(1)}`, b.n, b.correct)),
    ...(wrong ? ['', `Tự quyết sai ở ngưỡng hiện tại: ${wrong.length === 0 ? 'không có' : `dòng ${wrong.join(', ')}`}`] : []),
    ...(r.errors.length > 0
      ? ['', '## Lỗi', '', `Báo cáo chưa đủ: chỉ tính ${r.answered}/${r.total} ví dụ.`, '', ...r.errors.map((e) => `- dòng ${e.line}: ${e.code}${e.status === null ? '' : ` (HTTP ${e.status})`}`)]
      : []),
  ];
}

export async function evalCommand(evaluator: DecisionEval, args: EvalArgs, io: { out(line: string): void; err(line: string): void }): Promise<number> {
  let text: string;
  try {
    text = fs.readFileSync(args.dataset, 'utf8');
  } catch (err) {
    throw new ArgsError(`không đọc được dataset (${(err as NodeJS.ErrnoException).code ?? 'lỗi đọc file'})`);
  }
  let prepared: PreparedEval;
  try {
    prepared = evaluator.prepare(args.point, text);
  } catch (err) {
    if (!(err instanceof EvalInputError)) throw err;
    io.err(JSON.stringify({ error: 'invalid_dataset', message: plain(err.message) }));
    return EXIT.input;
  }
  io.err(plan(prepared, args.point));
  if (!args.yes && prepared.hosts.length > 0) {
    io.err('Chưa gửi gì. Thêm --yes để chạy.');
    return EXIT.input;
  }
  const report = await prepared.run(new AbortController().signal);
  for (const l of renderEval(report)) io.out(l);
  return report.errors.length > 0 ? EXIT.failed : EXIT.ok;
}
