// Kiểm verdict của Approver — 03 §11.3: verdict có cấu trúc; thiếu bằng chứng cho một AC → không được approve.
// File này là mức 2 (cấu hình Approver).

export type Verdict = 'approve' | 'request_changes' | 'escalate';

export interface ApproverVerdict {
  verdict: Verdict;
  acEvidence: { ac: string; test: string; location: string }[];
  concerns: { severity: 'major' | 'minor' | 'nit'; message: string; location?: string }[];
}

export interface CheckedVerdict {
  /** Verdict sau khi áp quy tắc (có thể bị hạ từ approve). */
  effective: Verdict;
  raw: ApproverVerdict;
  problems: string[];
}

const VERDICTS = new Set(['approve', 'request_changes', 'escalate']);
const SEVERITIES = new Set(['major', 'minor', 'nit']);
const ID = /^(AC-\d{2}-\d{2}|INV-\d{2})$/;

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Lấy JSON cuối cùng trong stdout (dòng cuối là object, hoặc cả stdout là một object). */
export function extractJson(stdout: string): unknown {
  const trimmed = stdout.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const lines = trimmed.split('\n').reverse();
    for (const l of lines) {
      const s = l.trim();
      if (s.startsWith('{') && s.endsWith('}')) {
        try {
          return JSON.parse(s);
        } catch {
          /* thử dòng trước */
        }
      }
    }
  }
  throw new Error('Không tìm thấy JSON verdict trong output của Approver');
}

export function parseVerdict(value: unknown): ApproverVerdict {
  if (!isObj(value)) throw new Error('verdict không phải object');
  const { verdict, acEvidence, concerns } = value;
  if (typeof verdict !== 'string' || !VERDICTS.has(verdict)) throw new Error(`verdict không hợp lệ: ${String(verdict)}`);
  if (!Array.isArray(acEvidence) || !Array.isArray(concerns)) throw new Error('acEvidence / concerns phải là mảng');
  for (const e of acEvidence) {
    if (!isObj(e) || typeof e.ac !== 'string' || !ID.test(e.ac) || typeof e.test !== 'string' || typeof e.location !== 'string') {
      throw new Error('acEvidence sai định dạng');
    }
  }
  for (const c of concerns) {
    if (!isObj(c) || typeof c.severity !== 'string' || !SEVERITIES.has(c.severity) || typeof c.message !== 'string') {
      throw new Error('concerns sai định dạng');
    }
  }
  return value as unknown as ApproverVerdict;
}

/** Áp rào chắn 03 §11.3 lên verdict thô. */
export function checkVerdict(raw: ApproverVerdict, requiredAcs: string[]): CheckedVerdict {
  const problems: string[] = [];
  const withEvidence = new Set(raw.acEvidence.filter((e) => e.test.trim() && e.location.trim()).map((e) => e.ac));
  const missing = requiredAcs.filter((a) => !withEvidence.has(a));
  let effective = raw.verdict;
  if (raw.verdict === 'approve' && requiredAcs.length === 0) {
    problems.push('Không xác định được AC của task → không được approve');
    effective = 'escalate';
  }
  if (raw.verdict === 'approve' && missing.length) {
    problems.push(`Thiếu bằng chứng cho ${missing.join(', ')} → không được approve`);
    effective = 'request_changes';
  }
  if (raw.verdict === 'approve' && raw.concerns.some((c) => c.severity === 'major')) {
    problems.push('Có concern mức major → nâng lên escalate');
    effective = 'escalate';
  }
  return { effective, raw, problems };
}
