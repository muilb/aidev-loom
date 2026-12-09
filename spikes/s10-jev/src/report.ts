// S10: tổng hợp kết quả eval (không gọi mạng) → results/report.md.
// Chạy: node spikes/s10-jev/src/report.ts
import fs from 'node:fs';
import path from 'node:path';
import { resolveDecision } from '@aidev/contracts';
import type { EvalRow } from './eval.ts';
import { POINTS } from './points.ts';
import type { PointId } from './points.ts';
import { OUT } from './raw.ts';

const THRESHOLDS = [0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95];
const lines: string[] = [];
const out = (s = ''): void => void lines.push(s);

function rows(point: PointId, variant: string): EvalRow[] {
  const f = path.join(OUT, `eval-${point}-${variant}.jsonl`);
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as EvalRow);
}

function pct(n: number, d: number): string {
  return d ? `${((100 * n) / d).toFixed(1)} %` : '—';
}

function quantile(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))] ?? 0;
}

/** Nhãn quyết định ở ngưỡng t (undefined = không chắc), qua đúng resolveDecision của contracts. */
function decide(r: EvalRow, t: number): string | undefined {
  if (!r.answer) return undefined;
  const labels = r.answer.type === 'choice' ? Object.keys(r.answer.probabilities) : undefined;
  const res = resolveDecision(r.answer, { threshold: t, labels });
  return res.outcome === 'accept' ? res.label : undefined;
}

function truth(r: EvalRow): string {
  return typeof r.expected === 'boolean' ? (r.expected ? 'yes' : 'no') : r.expected;
}

function thresholdTable(rs: EvalRow[], action: string): void {
  out(`| Ngưỡng | Coverage (tự quyết) | Độ chính xác khi tự quyết | Precision "${action}" | Recall "${action}" | Sai "${action}" |`);
  out('|---|---|---|---|---|---|');
  for (const t of THRESHOLDS) {
    let decided = 0;
    let correct = 0;
    let actTp = 0;
    let actFp = 0;
    const actual = rs.filter((r) => truth(r) === action || (action === '≠other' && truth(r) !== 'other')).length;
    for (const r of rs) {
      const d = decide(r, t);
      if (d === undefined) continue;
      decided++;
      if (d === truth(r)) correct++;
      const isAct = action === '≠other' ? d !== 'other' : d === action;
      if (isAct && d === truth(r)) actTp++;
      else if (isAct) actFp++;
    }
    out(`| ${t} | ${pct(decided, rs.length)} | ${pct(correct, decided)} | ${pct(actTp, actTp + actFp)} | ${pct(actTp, actual)} | ${actFp} |`);
  }
}

function byLang(rs: EvalRow[], t: number): void {
  out(`| Ngôn ngữ | n | Coverage @${t} | Độ chính xác @${t} | Đúng ở mốc 0.5 / argmax |`);
  out('|---|---|---|---|---|');
  for (const lang of ['en', 'vi', 'ja']) {
    const sub = rs.filter((r) => r.lang === lang);
    let decided = 0;
    let correct = 0;
    let argmax = 0;
    for (const r of sub) {
      const d = decide(r, t);
      if (d !== undefined) {
        decided++;
        if (d === truth(r)) correct++;
      }
      if (r.answer?.type === 'noul' && (r.answer.p >= 0.5 ? 'yes' : 'no') === truth(r)) argmax++;
      if (r.answer?.type === 'choice' && r.answer.choice === truth(r)) argmax++;
    }
    out(`| ${lang} | ${sub.length} | ${pct(decided, sub.length)} | ${pct(correct, decided)} | ${pct(argmax, sub.length)} |`);
  }
}

function errorsList(rs: EvalRow[], t: number): void {
  const wrong = rs.filter((r) => {
    const d = decide(r, t);
    return d !== undefined && d !== truth(r);
  });
  if (wrong.length === 0) return out(`Sai khi tự quyết @${t}: không có.`);
  out(`Sai khi tự quyết @${t}: ${wrong.map((r) => `${r.id}(${r.lang}, kỳ vọng ${truth(r)}, ${r.answer?.type === 'noul' ? `p=${r.answer.p}` : `${r.answer?.type === 'choice' ? r.answer.choice : ''}`})`).join(', ')}`);
}

const ACTION: Record<PointId, string> = {
  'approval.scope_drift': 'yes',
  'review.finding_resolved': 'yes',
  'review.same_finding': 'yes',
  'workflow.route': '≠other',
};
const FOCUS: Record<PointId, number> = { 'approval.scope_drift': 0.7, 'review.finding_resolved': 0.85, 'review.same_finding': 0.85, 'workflow.route': 0.8 };

function perfSection(all: EvalRow[]): void {
  const ok = all.filter((r) => r.latencyMs !== undefined);
  const lat = ok.map((r) => r.latencyMs as number);
  const inT = ok.map((r) => r.inputTokens ?? 0);
  const outT = ok.map((r) => r.outputTokens ?? 0);
  const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / Math.max(xs.length, 1);
  out('## Độ trễ và token (một câu hỏi / request, profile typesafe, `jev-1.14.0`)');
  out(`n = ${ok.length} request thành công, ${all.length - ok.length} lỗi.`);
  out(`- Độ trễ: p50 ${quantile(lat, 0.5)} ms, p95 ${quantile(lat, 0.95)} ms, max ${Math.max(...lat)} ms.`);
  out(`- Input token: trung bình ${mean(inT).toFixed(0)}, p50 ${quantile(inT, 0.5)}, p95 ${quantile(inT, 0.95)}, max ${Math.max(...inT)}.`);
  out(`- Output token: trung bình ${mean(outT).toFixed(1)}, max ${Math.max(...outT)}.`);
  out(`- Tổng token eval: input ${inT.reduce((a, b) => a + b, 0)}, output ${outT.reduce((a, b) => a + b, 0)}.`);
  for (const p of POINTS) {
    const s = ok.filter((r) => all.indexOf(r) >= 0 && (r as EvalRow & { point?: string }).point === p);
    if (s.length) out(`  - ${p}: p50 ${quantile(s.map((r) => r.latencyMs as number), 0.5)} ms, input trung bình ${mean(s.map((r) => r.inputTokens ?? 0)).toFixed(0)}`);
  }
}

function orderBias(): void {
  out('## Thiên lệch theo thứ tự phương án');
  const base = rows('workflow.route', 'base');
  const rev = new Map(rows('workflow.route', 'reversed').map((r) => [r.id, r]));
  let same = 0;
  let firstPos = 0;
  let lastPos = 0;
  const deltas: number[] = [];
  for (const b of base) {
    const r = rev.get(b.id);
    if (b.answer?.type !== 'choice' || r?.answer?.type !== 'choice') continue;
    if (b.answer.choice === r.answer.choice) same++;
    deltas.push(Math.abs((b.answer.probabilities[b.answer.choice] ?? 0) - (r.answer.probabilities[b.answer.choice] ?? 0)));
    for (const x of [b, r]) {
      const ch = x.answer?.type === 'choice' ? x.answer.choice : '';
      if (x.order?.[0] === ch) firstPos++;
      if (x.order?.at(-1) === ch) lastPos++;
    }
  }
  const n = deltas.length;
  out(`- \`workflow.route\` (choice, 6 phương án, thứ tự xáo theo seed rồi đảo ngược): cùng nhãn ${same}/${n}; |Δp(nhãn chọn)| trung bình ${(deltas.reduce((a, b) => a + b, 0) / n).toFixed(3)}, max ${Math.max(...deltas).toFixed(2)}; nhãn được chọn ở vị trí đầu ${firstPos}/${2 * n}, vị trí cuối ${lastPos}/${2 * n} (ngẫu nhiên ≈ ${((2 * n) / 6).toFixed(0)}).`);
  const sb = rows('review.same_finding', 'base');
  const sw = new Map(rows('review.same_finding', 'swapped').map((r) => [r.id, r]));
  const d2: number[] = [];
  let flips = 0;
  for (const b of sb) {
    const s = sw.get(b.id);
    if (b.answer?.type !== 'noul' || s?.answer?.type !== 'noul') continue;
    d2.push(Math.abs(b.answer.p - s.answer.p));
    if (decide(b, 0.85) !== decide(s, 0.85)) flips++;
  }
  out(`- \`review.same_finding\` (noul, đổi chỗ finding A/B): |Δp| trung bình ${(d2.reduce((a, b) => a + b, 0) / d2.length).toFixed(3)}, max ${Math.max(...d2).toFixed(2)}; quyết định @0.85 khác nhau ở ${flips}/${d2.length} cặp.`);
}

function main(): void {
  const all: (EvalRow & { point: string })[] = [];
  out('# S10 — báo cáo eval (sinh bởi spikes/s10-jev/src/report.ts)');
  for (const p of POINTS) {
    const rs = rows(p, 'base');
    all.push(...rs.map((r) => ({ ...r, point: p })));
    out(`\n## ${p} (n = ${rs.length}, lỗi ${rs.filter((r) => r.error).length})`);
    thresholdTable(rs, ACTION[p]);
    out();
    byLang(rs, FOCUS[p]);
    out();
    errorsList(rs, FOCUS[p]);
  }
  out();
  perfSection(all);
  out();
  orderBias();
  const calls = fs.readFileSync(path.join(OUT, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { in: number; out: number; status: number });
  out(`\n## Sổ gọi\nTổng lần gọi Jev thật: ${calls.length}; input token ${calls.reduce((a, c) => a + c.in, 0)}, output token ${calls.reduce((a, c) => a + c.out, 0)}; theo status: ${JSON.stringify(calls.reduce<Record<number, number>>((m, c) => ({ ...m, [c.status]: (m[c.status] ?? 0) + 1 }), {}))}`);
  fs.writeFileSync(path.join(OUT, 'report.md'), lines.join('\n') + '\n');
  console.log(lines.join('\n'));
}

main();
