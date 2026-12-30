// Nạp và kiểm file workflow của một nguồn, danh mục built-in (02 §3.8, §3.9, §3.9b; F05 R1). Nhận object đã parse: engine-host
// parse YAML (01 §3.1). Nguồn `project` và gộp nguồn ở `project-source.ts`.
import { createHash } from 'node:crypto';
import {
  AGENT_ROLES, ApiFailure, apiError, checkSchemaVersion, isAgentStep, stepRoleUses, validateWorkflow, WORKFLOW_LIMITS, workflowStepConfig,
  type AgentRole, type StepRoleUse, type Workflow, type WorkflowStep, type WorkflowSkipped, type WorkflowSource,
} from '@aidev/contracts';
import { policyIssues } from '@aidev/kernel';
import { labelNotices, noticeText, roleAgentConflicts, workflowAgentIssues } from './agent-step.ts';

/** Một file workflow đã parse (YAML → object) — engine-host đọc `<resources>/workflows/*.yaml`. */
export interface WorkflowFile {
  file: string;
  data: unknown;
  /** Kích thước file (quy tắc 7); vắng = nguồn đã tự chặn file quá lớn (`too_large` của nguồn project). */
  bytes?: number;
}

export interface WorkflowSourcePort {
  builtIns(): readonly WorkflowFile[];
}

export interface CatalogEntry {
  workflow: Workflow;
  source: WorkflowSource;
  /** SHA-256 hex của JSON chuẩn hoá (khoá sắp xếp). */
  hash: string;
  file: string;
  /** Có dòng cùng `id` ở nguồn khác, đúng cho cả hai dòng (F05 R1; `mergeLayers`). */
  overridden: boolean;
  /** false = bị nguồn nạp sau che. */
  effective: boolean;
  /** Commit đã đọc nguồn `project` để ra dòng này (02 §3.9); `LayeredCatalog.effective` điền cả khi ra dòng built-in. */
  configSha?: string;
}

/** JSON chuẩn hoá: khoá object sắp theo thứ tự, mảng giữ thứ tự — hash không phụ thuộc thứ tự khoá trong YAML. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

export function workflowHash(w: Workflow): string {
  return createHash('sha256').update(canonicalJson(w), 'utf8').digest('hex');
}

export const isBaseRole = (id: string): id is AgentRole => (AGENT_ROLES as readonly string[]).includes(id);

/** Vai trò gốc phải hợp với bước (02 §3.8 quy tắc 8): bước `review`, hoặc profile của bước `agent`; null = hợp. */
export function roleMismatch(step: WorkflowStep, base: AgentRole): 'role_needs_implementer' | 'role_needs_assistant' | 'role_needs_reviewer' | null {
  if (step.uses === 'review') return base === 'reviewer' ? null : 'role_needs_reviewer';
  if (!isAgentStep(step)) return null;
  if (step.with.profile === 'workspace-write' && base !== 'implementer') return 'role_needs_implementer';
  if (step.with.profile === 'chat' && base !== 'assistant') return 'role_needs_assistant';
  return null;
}

/**
 * Quy tắc 8 lúc nạp: vai trò gốc phải hợp profile. Vai trò tuỳ chỉnh chỉ biết đã khai báo hay chưa (và `base` của nó) khi có
 * cài đặt app / project → kiểm ở `workflowRoleIssues` lúc Xem trước và `session.create` (T-12-20).
 */
function roleProblem({ step, role }: StepRoleUse): string | null {
  const bad = isBaseRole(role) ? roleMismatch(step, role) : null;
  return bad ? `bước ${step.id}: ${isAgentStep(step) ? step.with.profile : step.uses} không dùng được vai trò ${role} (${bad})` : null;
}

/** Workflow đúng schema nhưng sai quy tắc khác của 02 §3.8 biết được từ file: `fieldErrors` là đường dẫn → mã; Xem trước / `session.create` chỉ đúng chỗ (AC-14-09). */
export interface RejectedWorkflow {
  id: string;
  fieldErrors: Record<string, string>;
  /** Vài lỗi đầu cho người viết workflow (`đường dẫn: câu`); vắng → chỉ nêu đường dẫn. */
  detail?: string;
}

type Cause<T> = T extends unknown ? Omit<T, 'file' | 'message'> : never;
/** Vì sao một file workflow bị bỏ qua (02 §3.9b): mã của `skipped` trong `workflow.list`, kèm `major` khi `unsupported_major`. */
export type SkipCause = Cause<WorkflowSkipped>;
const INVALID: SkipCause = { reason: 'invalid' };

export interface InvalidFile {
  cause: SkipCause;
  rejected?: RejectedWorkflow;
}

type Checked<T> = T | { message: string; invalid: InvalidFile };

/** Chữ của repo đưa ra ngoài: bỏ ký tự điều khiển, cắt ở `max`. */
export function clean(s: string, max: number): string {
  const text = s.slice(0, max + 1).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

interface Problem {
  at: string;
  code: string;
  /** Câu cho người viết workflow; vắng → mã. */
  text?: string | undefined;
}
/** Mỗi lỗi chỉ trích ngắn (zod và `validateWorkflow` chép tên khoá, đường dẫn template của file vào câu). */
const PROBLEM_LIMITS = { count: 20, text: 160 } as const;

/** `id` null = chưa qua schema, không biết là workflow nào. */
function invalidFile(id: string | null, problems: readonly Problem[]): { message: string; invalid: InvalidFile } {
  const shown = problems.slice(0, PROBLEM_LIMITS.count).map((p) => ({ code: p.code, at: clean(p.at, PROBLEM_LIMITS.text), text: clean(p.text ?? p.code, PROBLEM_LIMITS.text) }));
  const lines = shown.map((p) => (p.at ? `${p.at}: ${p.text}` : p.text));
  const message = lines.join('; ');
  if (id === null) return { message, invalid: { cause: INVALID } };
  const fieldErrors: Record<string, string> = {};
  for (const p of shown) fieldErrors[p.at || 'file'] ??= p.code;
  return { message, invalid: { cause: INVALID, rejected: { id, fieldErrors, detail: lines.slice(0, 5).join('; ') } } };
}

const PROBLEM_TEXT: Readonly<Record<string, string>> = {
  reserved_id: 'id "chat" dành riêng cho chat của app, hãy đặt id khác',
  policy_unsupported: 'chưa hỗ trợ policy cấp workflow, hãy bỏ trường này',
  sensitive_path: 'không đưa file nhạy cảm vào ngữ cảnh review',
  pr_without_check: 'git.pr cần ít nhất một bước check hoặc review đứng trước',
};

/**
 * Luật riêng của file project (plan F05 §11.4 S5, S6): `chat` luôn là built-in vì luồng, budget và giao diện chat nhận theo
 * `id` này; `policy:` chưa có chỗ áp nên từ chối thay vì bỏ qua im lặng.
 */
function projectIssues(w: Workflow): Record<string, string> {
  return { ...(w.id === 'chat' ? { id: 'reserved_id' } : {}), ...(w.policy !== undefined ? { policy: 'policy_unsupported' } : {}) };
}

/** Trần nội dung sau khi mở alias YAML: vài KB alias mở ra hàng triệu chuỗi, kiểm template từng chuỗi sẽ treo engine. */
const MAX_EXPANDED = 4 * WORKFLOW_LIMITS.maxFileBytes;

/** Phần còn lại của `left` sau khi trừ chuỗi, khoá và nút của `v`; âm = quá trần (dừng sớm). */
function budgetLeft(v: unknown, left: number): number {
  if (typeof v === 'string') return left - v.length;
  let n = left - 1;
  if (v !== null && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (n >= 0) n = budgetLeft(x, n - k.length);
  return n;
}

/**
 * Chỉ kiểu của JSON. Tag YAML (`!!set`, ngày của YAML 1.1) và `.inf` cho giá trị mà `canonicalJson` không phân biệt được: hai nội
 * dung khác nhau sẽ cùng `hash`, trong khi tin cậy theo nội dung dựa vào `hash` (INV-21).
 */
function jsonOnly(v: unknown): boolean {
  if (typeof v === 'number') return Number.isFinite(v);
  if (typeof v !== 'object' || v === null) return typeof v !== 'bigint';
  return (Array.isArray(v) || Object.prototype.toString.call(v) === '[object Object]') && Object.values(v).every(jsonOnly);
}

/** Kiểm một file: workflow dùng được, hoặc lý do bỏ qua. Quy tắc 1–4, 6, 7 ở `validateWorkflow`; 5, 9 và phần còn lại của 6, 8 ở đây. */
function checkFile(f: WorkflowFile, source: WorkflowSource): Checked<{ workflow: Workflow }> {
  if (budgetLeft(f.data, MAX_EXPANDED) < 0) return invalidFile(null, [{ at: '', code: 'too_big', text: 'nội dung quá lớn sau khi mở alias YAML' }]);
  if (!jsonOnly(f.data)) return invalidFile(null, [{ at: '', code: 'not_json', text: 'có giá trị không phải kiểu JSON (tag YAML, ngày, .inf)' }]);
  const version = checkSchemaVersion(f.data, 'workflow');
  if (!version.ok && version.reason === 'unsupported_major') return { message: `Cần aidev hỗ trợ workflow@${version.major}`, invalid: { cause: { reason: 'unsupported_major', major: version.major } } };
  const r = validateWorkflow(f.data, { stepConfig: workflowStepConfig, ...(f.bytes === undefined ? {} : { fileBytes: f.bytes }) });
  if (!r.ok) {
    const parsed = r.issues.every((i) => i.code !== 'schema' && i.code !== 'limit');
    return invalidFile(parsed ? (f.data as Workflow).id : null, r.issues.map((i) => ({ at: i.path.join('.'), code: i.code, text: i.message })));
  }
  const w = r.workflow;
  const role = stepRoleUses(w).map(roleProblem).find((p) => p !== null);
  if (role) return { message: role, invalid: { cause: INVALID } };
  const issues = Object.entries({ ...(source === 'project' ? projectIssues(w) : {}), ...policyIssues(w), ...workflowAgentIssues(w) });
  const problems: Problem[] = [...issues.map(([at, code]) => ({ at, code, text: PROBLEM_TEXT[code] })), ...roleAgentConflicts(w)];
  return problems.length > 0 ? invalidFile(w.id, problems) : { workflow: w };
}

/** Như `checkFile` kèm hash; YAML alias vòng / lồng quá sâu làm tràn stack → bỏ file đó, không hỏng cả danh mục. */
function checkedFile(f: WorkflowFile, source: WorkflowSource): Checked<{ workflow: Workflow; hash: string }> {
  try {
    const r = checkFile(f, source);
    return 'invalid' in r ? r : { workflow: r.workflow, hash: workflowHash(r.workflow) };
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
    return { message: 'cấu trúc lồng quá sâu hoặc lặp vòng', invalid: { cause: INVALID } };
  }
}

/** Nạp và kiểm các file của một nguồn; file hỏng / trùng id bị bỏ qua (không làm hỏng cả danh mục). */
export function loadCatalog(
  files: readonly WorkflowFile[], onInvalid: (file: string, reason: string, invalid: InvalidFile) => void = () => {},
  onWarning: (file: string, message: string) => void = () => {}, source: WorkflowSource = 'built-in',
): Map<string, CatalogEntry> {
  const out = new Map<string, CatalogEntry>();
  for (const f of files) {
    const r = checkedFile(f, source);
    if ('invalid' in r) {
      onInvalid(f.file, r.message, r.invalid);
      continue;
    }
    const w = r.workflow;
    if (out.has(w.id)) {
      onInvalid(f.file, `trùng id ${w.id}`, { cause: { reason: 'duplicate_id' } });
      continue;
    }
    for (const n of labelNotices(w)) onWarning(f.file, noticeText(n));
    out.set(w.id, { workflow: w, source, hash: r.hash, file: f.file, overridden: false, effective: true });
  }
  return out;
}

const notConfigured = () => new ApiFailure(apiError('unsupported', 'Engine chưa nối nguồn workflow', { reason: 'not_configured' }));
export const notFound = (id: string) => new ApiFailure(apiError('not_found', `Không có workflow ${id}`, { reason: 'workflow_not_found' }));

export const invalidWorkflow = ({ id, fieldErrors, detail }: RejectedWorkflow) =>
  new ApiFailure(apiError('validation_failed', `Workflow ${id} không hợp lệ (02 §3.8): ${detail ?? Object.keys(fieldErrors).slice(0, 5).join(', ')}`, { reason: 'workflow_invalid', fieldErrors }));

export interface BuiltInCatalogDeps {
  /** Vắng = engine chưa nối nguồn workflow → `workflow.*` trả `unsupported` reason `not_configured`. */
  source?: WorkflowSourcePort;
  /** File bị bỏ qua (schema sai, trùng id) — để log; không ném. */
  onInvalid?: (file: string, reason: string) => void;
  /** File vẫn dùng được nhưng có chỗ đáng ngờ (nhãn `decide` viết sai trong `when`, F14 R17) — để log. */
  onWarning?: (file: string, message: string) => void;
}

export interface WorkflowCatalog {
  list(): CatalogEntry[];
  /** Không có → `not_found`; có file đúng `id` mà sai quy tắc → `validation_failed` / `workflow_invalid` kèm `fieldErrors`. */
  get(id: string): CatalogEntry;
}

/** Danh mục built-in, nạp một lần lúc khởi động (built-in không đổi trong lúc chạy). */
export function createWorkflowCatalog(deps: BuiltInCatalogDeps = {}): WorkflowCatalog {
  let cache: Map<string, CatalogEntry> | null = null;
  const rejected = new Map<string, RejectedWorkflow>();
  const entries = () => {
    if (!deps.source) throw notConfigured();
    cache ??= loadCatalog(deps.source.builtIns(), (file, reason, { rejected: bad }) => {
      if (bad) rejected.set(bad.id, bad);
      deps.onInvalid?.(file, reason);
    }, deps.onWarning);
    return cache;
  };
  return {
    list: () => [...entries().values()],
    get(id) {
      const e = entries().get(id);
      if (e) return e;
      const bad = rejected.get(id);
      throw bad ? invalidWorkflow(bad) : notFound(id);
    },
  };
}

