// Đọc kết quả hiển thị của một check (02 §6.2, F08 R3b): dòng JSON cuối của stdout `{summary, findings}`, hoặc 200 dòng
// cuối thành một finding. Chỉ để hiển thị / feedback: trạng thái luôn theo exit code (AC-08-08). Mọi chuỗi trả về đã
// qua bộ che secret (INV-12).
import { CHECK_FINDING_LIMITS, type CheckFinding, FINDING_SEVERITIES, type FindingSeverity, redactSecrets } from '@aidev/contracts';

/** Số dòng cuối thành finding khi không có JSON (02 §6.2). */
export const TAIL_LINES = 200;
/** `summary` của `CheckRunResult` ≤ 2000 ký tự (contracts). */
export const SUMMARY_MAX_CHARS = 2000;
const FILE_MAX_CHARS = 1000;

export interface ParsedCheckOutput {
  summary: string | null;
  findings: CheckFinding[];
}

/** Cắt chuỗi giữ phần **đầu**, không quá `maxBytes` byte UTF-8 (không cắt giữa ký tự). */
export function truncateUtf8(s: string, maxBytes: number): string {
  if (Buffer.byteLength(s, 'utf8') <= maxBytes) return s;
  let out = '';
  let n = 0;
  for (const ch of s) {
    const b = Buffer.byteLength(ch, 'utf8');
    if (n + b > maxBytes) break;
    out += ch;
    n += b;
  }
  return out;
}

/** Cắt chuỗi giữ phần **cuối**, không quá `maxBytes` byte UTF-8. */
export function tailUtf8(s: string, maxBytes: number): string {
  if (Buffer.byteLength(s, 'utf8') <= maxBytes) return s;
  const chars = Array.from(s);
  let n = 0;
  let i = chars.length;
  while (i > 0) {
    const b = Buffer.byteLength(chars[i - 1] ?? '', 'utf8');
    if (n + b > maxBytes) break;
    n += b;
    i -= 1;
  }
  return chars.slice(i).join('');
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Dòng không rỗng cuối cùng của stdout, parse được thành object JSON; không có → `null`. */
function lastJsonLine(stdout: string): Record<string, unknown> | null {
  const lines = stdout.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = (lines[i] ?? '').trim();
    if (line === '') continue;
    if (!line.startsWith('{')) return null;
    try {
      const v: unknown = JSON.parse(line);
      return isRecord(v) ? v : null;
    } catch {
      return null;
    }
  }
  return null;
}

const severityOf = (v: unknown): FindingSeverity =>
  typeof v === 'string' && (FINDING_SEVERITIES as readonly string[]).includes(v) ? (v as FindingSeverity) : 'major';

/** Một finding của tool → `CheckFinding` hợp schema; thiếu `message` → bỏ. */
function toFinding(v: unknown): CheckFinding | null {
  if (!isRecord(v) || typeof v['message'] !== 'string') return null;
  const message = truncateUtf8(redactSecrets(v['message']).trim(), CHECK_FINDING_LIMITS.maxMessageBytes);
  if (message === '') return null;
  const file = typeof v['file'] === 'string' && v['file'] !== '' ? redactSecrets(v['file']).slice(0, FILE_MAX_CHARS) : null;
  const line = typeof v['line'] === 'number' && Number.isInteger(v['line']) && v['line'] > 0 ? v['line'] : null;
  return { file, line, severity: severityOf(v['severity']), message };
}

/** 200 dòng cuối (stdout rồi stderr) thành một finding, ≤ 20 KB giữ phần cuối. */
export function tailFinding(stdout: string, stderr: string): CheckFinding | null {
  const text = [stdout, stderr].filter((s) => s.trim() !== '').join('\n');
  const lines = redactSecrets(text).replace(/\s+$/, '').split(/\r?\n/);
  const message = tailUtf8(lines.slice(-TAIL_LINES).join('\n'), CHECK_FINDING_LIMITS.maxMessageBytes).trim();
  return message === '' ? null : { file: null, line: null, severity: 'major', message };
}

/**
 * Kết quả hiển thị của một lần chạy. Có JSON ở dòng cuối stdout → `summary` + `findings` (≤ 200); không có JSON và check
 * không pass → 200 dòng cuối thành một finding (check pass không có JSON thì không có finding).
 */
export function parseCheckOutput(stdout: string, stderr: string, passed: boolean): ParsedCheckOutput {
  const json = lastJsonLine(stdout);
  if (json) {
    const raw = json['summary'];
    const summary = typeof raw === 'string' && raw.trim() !== '' ? redactSecrets(raw.trim()).slice(0, SUMMARY_MAX_CHARS) : null;
    const list = Array.isArray(json['findings']) ? json['findings'] : [];
    const findings: CheckFinding[] = [];
    for (const f of list) {
      if (findings.length >= CHECK_FINDING_LIMITS.maxFindings) break;
      const c = toFinding(f);
      if (c) findings.push(c);
    }
    return { summary, findings };
  }
  if (passed) return { summary: null, findings: [] };
  const tail = tailFinding(stdout, stderr);
  return { summary: null, findings: tail ? [tail] : [] };
}
