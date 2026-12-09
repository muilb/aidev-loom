// Ghi vết + đo tỉ lệ trùng với Owner — 03 §11.4, §11.5.
import type { Level } from '../risk-level/rules.ts';
import type { Verdict } from './verdict.ts';

export interface LogRow {
  date: string;
  pr: string;
  level: Level;
  model: string;
  promptHash: string;
  verdict: Verdict;
  evidence: number;
  concerns: number;
  owner: 'approve' | 'block' | '';
}

const esc = (s: string): string => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function formatRow(r: LogRow): string {
  const agree = r.owner ? (agrees(r) ? 'có' : 'không') : '';
  return `| ${r.date} | ${esc(r.pr)} | ${r.level} | ${esc(r.model)} | ${r.promptHash.slice(0, 12)} | ${r.verdict} | ${r.evidence} | ${r.concerns} | ${r.owner} | ${agree} |`;
}

export function parseRows(markdown: string): LogRow[] {
  const rows: LogRow[] = [];
  for (const line of markdown.split('\n')) {
    const cells = line.split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim());
    if (cells.length < 9 || !/^\d{4}-\d{2}-\d{2}$/.test(cells[0] ?? '')) continue;
    const [date, pr, level, model, promptHash, verdict, evidence, concerns, owner] = cells as [
      string, string, string, string, string, string, string, string, string,
    ];
    rows.push({
      date, pr, model, promptHash,
      level: Number(level) as Level,
      verdict: verdict as Verdict,
      evidence: Number(evidence),
      concerns: Number(concerns),
      owner: owner === 'approve' || owner === 'block' ? owner : '',
    });
  }
  return rows;
}

/** Approver "trùng" Owner: approve ↔ approve; request_changes/escalate ↔ block. */
export function agrees(r: LogRow): boolean {
  return (r.verdict === 'approve') === (r.owner === 'approve');
}

export interface Graduation {
  level: Level;
  consecutiveAgree: number;
  required: number;
  approvedOwnerBlocked: number;
  eligible: boolean;
}

/** Điều kiện uỷ quyền mức 0 / 1 (03 §11.4): N PR liên tiếp (mới nhất về trước) trùng Owner, không có ca approve cái Owner chặn. */
export function graduation(rows: LogRow[], level: Level, required: number): Graduation {
  const decided = rows.filter((r) => r.level === level && r.owner !== '');
  let consecutiveAgree = 0;
  for (let i = decided.length - 1; i >= 0; i--) {
    if (!agrees(decided[i] as LogRow)) break;
    consecutiveAgree++;
  }
  const approvedOwnerBlocked = decided.filter((r) => r.verdict === 'approve' && r.owner === 'block').length;
  return {
    level,
    consecutiveAgree,
    required,
    approvedOwnerBlocked,
    eligible: consecutiveAgree >= required && approvedOwnerBlocked === 0,
  };
}
