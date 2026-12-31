// `fail_when` của bước `agent` (02 §3.6b, F06 R18): xét điều kiện trên output đã đúng khuôn, tách `findings` thành từng finding. Hàm
// thuần: vòng đời finding, người bỏ qua và luật kẹt do lõi và `service-findings` lo trong transaction kết quả bước.
import {
  evalWhen, type Finding, FINDING_SEVERITIES, type FindingSeverity, type FindingSource, findingsShape, type JSONSchema, parseWhen, redactSecrets,
} from '@aidev/contracts';

/** Trần của finding (`FindingSchema`) và số finding một lần chạy. */
const LIMITS = { file: 1024, message: 4000, findings: 100 } as const;

interface Item { message: string; file?: string | null; line?: number | null; severity?: FindingSeverity; ref?: string | null }

const rank = (f: Finding): number => FINDING_SEVERITIES.indexOf(f.severity);
/** Che khoá trước khi cắt: khoá nằm vắt qua chỗ cắt thì vẫn che được. */
const clean = (text: string, max: number): string => redactSecrets(text).slice(0, max);

/** Một `ref` chỉ nối cho mục đầu tiên dùng nó: hai mục cùng `ref` mà cùng nối thì mục sau đè mục trước, mất một lỗi (F06 R20). */
function toFindings(items: readonly Item[], source: FindingSource, refs: ReadonlySet<string>): Finding[] {
  const free = new Set(refs);
  return items.filter((i) => i.message.trim() !== '').map((i): Finding => ({
    file: i.file ? clean(i.file, LIMITS.file) : null, line: i.line && i.line > 0 ? i.line : null,
    severity: i.severity ?? 'major', message: clean(i.message, LIMITS.message), source,
    ...(i.ref && free.delete(i.ref) ? { id: i.ref } : {}),
  })).sort((a, b) => rank(a) - rank(b)).slice(0, LIMITS.findings);
}

export interface FailWhenResult { failed: boolean; findings: Finding[] }

/** `structured` đã qua `schema`. `refs`: id đã đưa cho agent (F06 R20); `ref` khác thì coi như không có. `fail_when` đúng mà không có finding nào đọc được → một finding dự phòng chứa cả câu trả lời. */
export function checkFailWhen(failWhen: string, stepId: string, schema: JSONSchema, structured: unknown, refs: ReadonlySet<string> = new Set()): FailWhenResult {
  const source: FindingSource = `agent:${stepId}`;
  const list = findingsShape(schema) === 'usable' ? (structured as { findings: Item[] }).findings : [];
  const findings = toFindings(list, source, refs);
  const expr = parseWhen(failWhen);
  const failed = expr !== null && evalWhen(expr, { output: { structured } });
  if (failed && findings.length === 0) {
    return { failed, findings: [{ file: null, line: null, severity: 'major', message: clean(JSON.stringify(structured), LIMITS.message), source, fallback: true }] };
  }
  return { failed, findings };
}
