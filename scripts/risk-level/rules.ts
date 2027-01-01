// Quy tắc mức rủi ro của PR — 03 §11.2. Tính TỪ DIFF (đường dẫn + chỉ số), không từ mô tả PR.
// File này là mức 2 (sửa nó = sửa quy tắc uỷ quyền, 03 §11.3).

export type Level = 0 | 1 | 2;

export interface FileChange {
  path: string;
  status: 'A' | 'M' | 'D' | 'R' | 'C' | 'T';
  oldPath?: string;
  added: number;
  deleted: number;
  /** Mode mới là file thực thi (100755) hoặc là loại file chạy được trên Windows. */
  executable?: boolean;
  /** Các dòng thêm vào (không gồm tiền tố `+`). */
  addedLines?: string[];
  /** Các dòng bị xoá (không gồm tiền tố `-`). */
  deletedLines?: string[];
}

export interface RiskInput {
  files: FileChange[];
  title?: string;
  /** Nhánh đích của PR (`main`, `int/p2-2a`…), không có tiền tố `origin/`. */
  target?: string;
  coverageDropped?: boolean;
  majorFinding?: boolean;
}

export interface Reason {
  level: Level;
  rule: string;
  path?: string;
}

export interface RiskResult {
  level: Level;
  reasons: Reason[];
  stats: { files: number; added: number; deleted: number };
}

const SPEC_CORE = /^docs\/v2\/(README\.md|0[123]-[^/]+\.md)$/;
const TEST = /(^|\/)(test|tests|e2e)\/|\.test\.tsx?$/;

/** Mức 2 theo đường dẫn — thứ tự quan trọng: khớp đầu tiên thắng. */
const LEVEL2: [RegExp, string][] = [
  [/^packages\/contracts\//, 'contracts'],
  [/^packages\/kernel\//, 'kernel'],
  [/^packages\/event-log\//, 'event-log (tách từ kernel, ADR-038)'],
  [/^packages\/guard\//, 'guard (tách từ kernel, ADR-038)'],
  [/^packages\/services\/(?!(?:session-)?views\/)/, 'services/* (trừ views và session-views, ADR-013 §5, ADR-035)'],
  [/^packages\/services\/session-views\/src\/git-config-failure\.ts$/, 'session-views: chọn trường được che (ADR-035)'],
  [/^packages\/services\/session-views\/src\/summary\.ts$/, 'session-views: dữ liệu vào prompt của bước agent (F06 R21)'],
  [/^apps\/station\//, 'apps/station (ADR-019 §2)'],
  [/^packages\/station-board\//, 'station-board (ADR-025)'],
  [/^packages\/adapters\/(isolation|process)\//, 'adapters/isolation|process'],
  [/^packages\/providers\//, 'providers/*'],
  [/(^|\/)[^/]*guard[^/]*(\/|$)/i, 'guard'],
  // Mã / cấu hình policy thật; tài liệu dưới `docs/` (ví dụ `docs/v2/features/F08-checks-policy/`) không tính (Owner 2026-12-17).
  [/^(?!docs\/)(.*\/)?[^/]*polic(y|ies)[^/]*(\/|$)/i, 'policy'],
  [/(^|\/)migrations?\//, 'migration DB'],
  [SPEC_CORE, 'README / 01 / 02 / 03 (gồm INV, NFR)'],
  [/^docs\/adr\//, 'ADR'],
  [/^\.github\//, 'cấu hình CI'],
  [/^scripts\/risk-level(\/|\.|$)/, 'scripts/risk-level'],
  [/(^|\/)CODEOWNERS$/, 'CODEOWNERS'],
  [/^\.approver\/|^scripts\/approver\//, 'cấu hình Approver'],
];

const LEVEL0: [RegExp, string][] = [
  [/^docs\//, 'docs'],
  [/^apps\/ui\/src\/locales\/[^/]+\/[^/]+\.json$/, 'chuỗi i18n (locales/<lang>/<ns>.json, T-12-11)'],
];

const LEVEL1: [RegExp, string][] = [
  [/^packages\/services\/views\//, 'services/views (read model, ADR-013 §5)'],
  [/^packages\/services\/session-views\//, 'services/session-views (read model, ADR-035)'],
  [/^packages\/steps\//, 'steps'],
  [/^apps\/ui\//, 'ui'],
  [/^packages\/adapters\//, 'adapters (ngoài danh sách mức 2)'],
  [/^workflows\//, 'workflows built-in'],
];

export function classifyPath(path: string, status: FileChange['status']): Reason {
  for (const [re, rule] of LEVEL2) if (re.test(path)) return { level: 2, rule, path };
  for (const [re, rule] of LEVEL0) if (re.test(path)) return { level: 0, rule, path };
  if (TEST.test(path) && status === 'A') return { level: 0, rule: 'chỉ thêm test', path };
  for (const [re, rule] of LEVEL1) if (re.test(path)) return { level: 1, rule, path };
  if (TEST.test(path)) return { level: 1, rule: 'sửa test', path };
  // Đường dẫn chưa phân loại (engine-host, apps/desktop, apps/cli, cấu hình gốc, cổng lint…) → an toàn: mức 2.
  return { level: 2, rule: 'đường dẫn chưa phân loại (mặc định an toàn)', path };
}

const SKIP_ADDED = /\b(it|test|describe)\.(skip|todo)\b|\b(xit|xdescribe|xtest)\s*\(|\.only\s*\(|\{\s*skip\s*:\s*true/;
const TEST_CASE = /^\s*(it|test)(\.each\([^)]*\))?\s*\(/;
const EXECUTABLE_EXT = /\.(exe|cmd|bat|ps1|psm1|sh|com|scr|msi|dll)$/i;

export function escalations(input: RiskInput): Reason[] {
  const out: Reason[] = [];
  const total = input.files.reduce((s, f) => s + f.added + f.deleted, 0);
  if (total > 400) out.push({ level: 2, rule: `diff ${total} dòng > 400` });
  for (const f of input.files) {
    const isTest = TEST.test(f.path) || (f.oldPath !== undefined && TEST.test(f.oldPath));
    if (isTest && f.status === 'D') out.push({ level: 2, rule: 'xoá file test', path: f.path });
    if (isTest && (f.addedLines ?? []).some((l) => SKIP_ADDED.test(l))) {
      out.push({ level: 2, rule: 'thêm skip / only vào test', path: f.path });
    }
    if (isTest && f.status !== 'D') {
      const removedCases = (f.deletedLines ?? []).filter((l) => TEST_CASE.test(l)).length;
      const addedCases = (f.addedLines ?? []).filter((l) => TEST_CASE.test(l)).length;
      if (removedCases > addedCases) out.push({ level: 2, rule: 'xoá test case', path: f.path });
    }
    if (f.status !== 'D' && (f.executable || EXECUTABLE_EXT.test(f.path))) {
      out.push({ level: 2, rule: 'thêm/sửa file thực thi', path: f.path });
    }
  }
  if (input.coverageDropped) out.push({ level: 2, rule: 'coverage kernel giảm' });
  if (input.majorFinding) out.push({ level: 2, rule: 'Approver/reviewer báo finding mức major' });
  if (input.title !== undefined && !TASK_ID.test(input.title) && !plansOnlyOffMain(input)) {
    out.push({ level: 2, rule: 'PR không gắn được với task T-xx-yy' });
  }
  return out;
}

/** Mã task: hai hoặc ba chữ số cuối (T-17-99, T-17-100). */
const TASK_ID = /\bT-\d{2}-\d{2,3}\b/;
const PLANS = /^docs\/plans\/.+\.md$/;

/**
 * PR chỉ đổi file kế hoạch hoặc biên bản (`.md`) dưới `docs/plans/` và không nhắm `main` thì không cần mã task
 * (Owner 2026-12-28, biên bản Phase 2 §6 mục 7). Đặc tả (`docs/v2/`) và PR vào `main` giữ quy tắc cũ.
 */
function plansOnlyOffMain(input: RiskInput): boolean {
  if (input.target === undefined || input.target === 'main' || input.files.length === 0) return false;
  return input.files.every((f) => PLANS.test(f.path) && (f.oldPath === undefined || PLANS.test(f.oldPath)));
}

export function riskLevel(input: RiskInput): RiskResult {
  const reasons: Reason[] = [];
  for (const f of input.files) {
    reasons.push(classifyPath(f.path, f.status));
    if (f.oldPath && f.oldPath !== f.path) reasons.push(classifyPath(f.oldPath, 'D'));
  }
  reasons.push(...escalations(input));
  const level = reasons.reduce<Level>((m, r) => (r.level > m ? r.level : m), 0);
  return {
    level,
    reasons,
    stats: {
      files: input.files.length,
      added: input.files.reduce((s, f) => s + f.added, 0),
      deleted: input.files.reduce((s, f) => s + f.deleted, 0),
    },
  };
}
