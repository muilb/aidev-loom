// Nạp và kiểm file workflow của một nguồn, danh mục built-in (02 §3.8, §3.9, §3.9b; F05 R1). Nhận object đã parse: engine-host
// parse YAML (01 §3.1). Nguồn `project` và gộp nguồn ở `project-source.ts`.
import { createHash } from 'node:crypto';
import {
  AGENT_ROLES, ApiFailure, agentSteps, apiError, checkSchemaVersion, decideLabelWarnings, WorkflowSchema,
  type AgentRole, type AgentStep, type Workflow, type WorkflowSkipped, type WorkflowSource,
} from '@aidev/contracts';
import { workflowAgentIssues } from './agent-step.ts';
import { labelWarningText, workflowDecideIssues } from './decide.ts';

/** Một file workflow đã parse (YAML → object) — engine-host đọc `<resources>/workflows/*.yaml`. */
export interface WorkflowFile {
  file: string;
  data: unknown;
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
  /** Commit cấu hình đã đọc file (nguồn `project`, 02 §3.9). */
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

/** Vai trò gốc phải hợp với profile của bước (02 §3.8 quy tắc 8); null = hợp. */
export function profileMismatch(step: AgentStep, base: AgentRole): 'role_needs_implementer' | 'role_needs_assistant' | null {
  if (step.with.profile === 'workspace-write' && base !== 'implementer') return 'role_needs_implementer';
  if (step.with.profile === 'chat' && base !== 'assistant') return 'role_needs_assistant';
  return null;
}

/**
 * Quy tắc 8 lúc nạp: vai trò gốc phải hợp profile. Vai trò tuỳ chỉnh chỉ biết đã khai báo hay chưa (và `base` của nó) khi có
 * cài đặt app / project → kiểm ở `workflowRoleIssues` lúc Xem trước và `session.create` (T-12-20).
 */
function roleProblem(step: AgentStep): string | null {
  const role = step.with.role;
  const bad = isBaseRole(role) ? profileMismatch(step, role) : null;
  return bad ? `bước ${step.id}: ${step.with.profile} không dùng được vai trò ${role} (${bad})` : null;
}

/** Workflow đọc được `id` nhưng sai quy tắc biết được từ file (bước `decide`, bước `agent`): Xem trước / `session.create` chỉ đúng chỗ (AC-14-09). */
export interface RejectedWorkflow {
  id: string;
  fieldErrors: Record<string, string>;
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

/** Kiểm một file: workflow dùng được, hoặc lý do bỏ qua. */
function checkFile(f: WorkflowFile): Checked<{ workflow: Workflow }> {
  const version = checkSchemaVersion(f.data, 'workflow');
  if (!version.ok && version.reason === 'unsupported_major') return { message: `Cần aidev hỗ trợ workflow@${version.major}`, invalid: { cause: { reason: 'unsupported_major', major: version.major } } };
  const parsed = WorkflowSchema.safeParse(f.data);
  if (!parsed.success) {
    return { message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ').slice(0, 500), invalid: { cause: INVALID } };
  }
  const w = parsed.data;
  const problem = agentSteps(w).map(roleProblem).find((p) => p !== null);
  if (problem) return { message: problem, invalid: { cause: INVALID } };
  const fieldErrors = { ...workflowDecideIssues(w), ...workflowAgentIssues(w) };
  if (Object.keys(fieldErrors).length > 0) {
    const message = Object.entries(fieldErrors).map(([at, m]) => `${at}: ${m}`).join('; ').slice(0, 500);
    return { message, invalid: { cause: INVALID, rejected: { id: w.id, fieldErrors } } };
  }
  return { workflow: w };
}

/** Như `checkFile` kèm hash; YAML alias vòng / lồng quá sâu làm tràn stack → bỏ file đó, không hỏng cả danh mục. */
function checkedFile(f: WorkflowFile): Checked<{ workflow: Workflow; hash: string }> {
  try {
    const r = checkFile(f);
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
    const r = checkedFile(f);
    if ('invalid' in r) {
      onInvalid(f.file, r.message, r.invalid);
      continue;
    }
    const w = r.workflow;
    if (out.has(w.id)) {
      onInvalid(f.file, `trùng id ${w.id}`, { cause: { reason: 'duplicate_id' } });
      continue;
    }
    for (const x of decideLabelWarnings(w.steps)) onWarning(f.file, labelWarningText(x));
    out.set(w.id, { workflow: w, source, hash: r.hash, file: f.file, overridden: false, effective: true });
  }
  return out;
}

const notConfigured = () => new ApiFailure(apiError('unsupported', 'Engine chưa nối nguồn workflow', { reason: 'not_configured' }));
export const notFound = (id: string) => new ApiFailure(apiError('not_found', `Không có workflow ${id}`, { reason: 'workflow_not_found' }));

export const invalidWorkflow = ({ id, fieldErrors }: RejectedWorkflow) =>
  new ApiFailure(apiError('validation_failed', `Workflow ${id} không hợp lệ (02 §3.8): ${Object.keys(fieldErrors).slice(0, 5).join(', ')}`, { reason: 'workflow_invalid', fieldErrors }));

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
  /** Không có → `not_found`; có file mà bước `decide` / `agent` sai → `validation_failed` / `workflow_invalid` kèm `fieldErrors`. */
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

