// Khung validate workflow dùng chung (02 §3.8 quy tắc 1–4, 6 (phần `policy` khai báo tay), 7) và phiên bản schema `.aidev/*` (02 §3.9b) + kiểm riêng của `approval` (F09: `on_changes`, `when`) — hàm thuần.
// Editor, lúc lưu và lúc tạo session gọi cùng hàm này. Quy tắc 5, 6, 8, 9 và kiểm riêng của từng feature (F06, F08,
// F09…) do service-workflow-catalog / task của feature chủ thêm sau khung này.
import type { ZodType } from 'zod';
import { patternOk } from './json-schema-strict.ts';
import { deepStrings, parseWhen, templatePaths } from './workflow-expr.ts';
import { workflowFault, type WorkflowFault } from './workflow-fault.ts';
import { stepTextFiles } from './workflow-refs.ts';
import { WORKFLOW_LIMITS, WorkflowSchema, type Workflow, type WorkflowStep } from './workflow.ts';

/** Loại file `.aidev/*` (02 §3.9, §3.9b): chức năng → bỏ qua file khi không hỗ trợ; ràng buộc → không tạo session. */
export const AIDEV_FILE_KINDS = {
  workflow: 'functional',
  checks: 'functional',
  roles: 'functional',
  memory: 'functional',
  policy: 'constraint',
  guards: 'constraint',
  project: 'constraint',
} as const;
export type AidevFileKind = keyof typeof AIDEV_FILE_KINDS;
/** Major app hỗ trợ cho từng loại. */
export const SUPPORTED_SCHEMA_MAJORS: Record<AidevFileKind, readonly number[]> = {
  workflow: [1], checks: [1], roles: [1], memory: [1], policy: [1], guards: [1], project: [1],
};

export type SchemaVersionCheck =
  | { ok: true; major: number }
  | { ok: false; reason: 'missing' | 'wrong_kind'; effect: 'invalid' | 'block_project' }
  | { ok: false; reason: 'unsupported_major'; major: number; effect: 'skip_file' | 'block_project' };

/**
 * Đọc `schema: aidev/<loại>@<major>` của một file đã parse YAML. Major lạ → `skip_file` (chức năng) / `block_project`
 * (ràng buộc). Thiếu / sai dòng `schema`: file chức năng `invalid`, file ràng buộc `block_project` (không âm thầm bỏ ràng buộc).
 */
export function checkSchemaVersion(raw: unknown, kind: AidevFileKind): SchemaVersionCheck {
  const tag = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>)['schema'] : undefined;
  const m = typeof tag === 'string' ? /^aidev\/([a-z]+)@(\d{1,4})$/.exec(tag) : null;
  const bad = AIDEV_FILE_KINDS[kind] === 'constraint' ? 'block_project' : 'invalid';
  if (!m) return { ok: false, reason: 'missing', effect: bad };
  if (m[1] !== kind) return { ok: false, reason: 'wrong_kind', effect: bad };
  const major = Number(m[2]);
  if (SUPPORTED_SCHEMA_MAJORS[kind].includes(major)) return { ok: true, major };
  return { ok: false, reason: 'unsupported_major', major, effect: AIDEV_FILE_KINDS[kind] === 'constraint' ? 'block_project' : 'skip_file' };
}

export type WorkflowRule = 1 | 2 | 3 | 4 | 6 | 7 | 12;
export interface WorkflowIssue {
  rule: WorkflowRule;
  code: string;
  path: (string | number)[];
  message: string;
  /** Chỉ có ở `schema` và `invalid_with`. */
  fault?: WorkflowFault | undefined;
}

export interface ValidateWorkflowOptions {
  /** `configSchema` của step type đã đăng ký; không có `uses` → quy tắc 2. */
  stepConfig: (uses: string) => ZodType | undefined;
  /** Kích thước file nguồn (byte), nếu có — quy tắc 7. */
  fileBytes?: number;
  /** Workflow được gọi trong `fanout.workflow`: có gốc `item` / `index`, không được chứa bước `fanout` (quy tắc 7). */
  inFanout?: boolean;
}

const SESSION_KEYS = new Set(['request', 'title', 'seq', 'id', 'iteration']);

/** Quy tắc 4: gốc template / `when` hợp lệ và chỉ trỏ tham số có khai báo hoặc bước đứng trước. */
function refProblem(path: string, params: ReadonlySet<string>, before: ReadonlySet<string>, inFanout: boolean): string | null {
  const [root, a, b] = path.split('.');
  switch (root) {
    case 'params':
      return a !== undefined && params.has(a) ? null : 'unknown_param';
    case 'steps':
      if (a === undefined || !before.has(a)) return 'step_not_before';
      return b === 'output' || (b === 'status' && path.split('.').length === 3) ? null : 'bad_step_ref';
    case 'session':
      return a !== undefined && SESSION_KEYS.has(a) && path.split('.').length === 2 ? null : 'bad_root';
    case 'project':
      return path === 'project.name' ? null : 'bad_root';
    case 'app':
      return path === 'app.locale' ? null : 'bad_root';
    case 'item':
    case 'index':
      return inFanout && (root === 'item' || path === 'index') ? null : 'bad_root';
    default:
      return 'bad_root';
  }
}

/**
 * F09: `on_changes` của `approval` trỏ bước đứng trước (quy tắc 3); `when` của `approval` chỉ tham chiếu `params.*` (R5 —
 * giá trị lúc tạo session, agent không đổi được; quy tắc 4).
 */
function approvalIssues(s: WorkflowStep, at: (string | number)[], before: ReadonlySet<string>): WorkflowIssue[] {
  const out: WorkflowIssue[] = [];
  const onChanges = (s.with as { on_changes?: unknown } | undefined)?.on_changes;
  if (typeof onChanges === 'string' && !before.has(onChanges)) {
    out.push({ rule: 3, code: 'on_changes_not_before', path: [...at, 'with', 'on_changes'], message: `bước ${s.id}: on_changes "${onChanges}" không phải bước đứng trước` });
  }
  const when = s.when === undefined ? null : parseWhen(s.when);
  if (when && !when.path.startsWith('params.')) {
    out.push({ rule: 4, code: 'approval_when_not_params', path: [...at, 'when'], message: `bước ${s.id}: when của approval chỉ được tham chiếu params.*` });
  }
  return out;
}

function stepIssues(s: WorkflowStep, i: number, w: Workflow, before: ReadonlySet<string>, o: ValidateWorkflowOptions): WorkflowIssue[] {
  const out: WorkflowIssue[] = [];
  const at = ['steps', i];
  const add = (rule: WorkflowRule, code: string, path: (string | number)[], message: string) => out.push({ rule, code, path, message });
  const schema = o.stepConfig(s.uses);
  if (!schema) add(2, 'unknown_step_type', [...at, 'uses'], `bước ${s.id}: step type "${s.uses}" chưa đăng ký`);
  else {
    const config = s.with ?? {};
    const r = schema.safeParse(config);
    for (const e of r.success ? [] : r.error.issues) {
      out.push({ rule: 2, code: 'invalid_with', path: [...at, 'with', ...e.path.map((p) => (typeof p === 'symbol' ? String(p) : p))], message: `bước ${s.id}: ${e.message}`, fault: workflowFault(e, config) });
    }
  }
  if (s.uses === 'policy') add(6, 'policy_manual', [...at, 'uses'], `bước ${s.id}: bước policy do kernel tự chèn trước git.pr, không khai báo tay`);
  if (s.uses === 'fanout' && o.inFanout) add(7, 'nested_fanout', [...at, 'uses'], `bước ${s.id}: workflow trong fanout không chứa fanout`);
  if (typeof s.on_fail === 'object' && !before.has(s.on_fail.goto)) {
    add(3, 'goto_not_before', [...at, 'on_fail', 'goto'], `bước ${s.id}: goto "${s.on_fail.goto}" không phải bước đứng trước`);
  }
  const params = new Set(Object.keys(w.params ?? {}));
  const check = (path: string, where: (string | number)[]) => {
    const p = refProblem(path, params, before, o.inFanout === true);
    if (p) add(4, p, where, `bước ${s.id}: tham chiếu "${path}" không hợp lệ`);
  };
  const when = s.when === undefined ? null : parseWhen(s.when);
  if (when) check(when.path, [...at, 'when']);
  if (s.uses === 'approval') out.push(...approvalIssues(s, at, before));
  for (const { at: k, text } of deepStrings(s.with ?? {})) {
    const { paths, bad } = templatePaths(text);
    for (const b of bad) add(4, 'template_syntax', [...at, 'with', ...k], `bước ${s.id}: "{{${b}}}" không phải đường dẫn`);
    for (const p of paths) check(p, [...at, 'with', ...k]);
  }
  return out;
}

/** `pattern` sai cú pháp thì mọi giá trị đều bị từ chối, nên báo ngay ở workflow (F05 R12, AC-05-35). */
const patternIssues = (w: Workflow): WorkflowIssue[] => Object.entries(w.params ?? {}).flatMap(([name, d]) => (d.type !== 'string' || d.pattern === undefined || patternOk(d.pattern)
  ? [] : [{ rule: 1, code: 'bad_pattern', path: ['params', name, 'pattern'], message: `tham số ${name}: pattern "${d.pattern}" không phải biểu thức hợp lệ` }]));

/**
 * Quy tắc 12: bước `on_fail: ignore` có thể không có kết quả, nên bước sau không được lấy `output` của nó. `status` thì được. `textOf` trả nội dung
 * `prompt_file`, `criteria_file`; vắng, hay trả undefined (chưa đọc được) → chỉ xét chữ trong YAML.
 */
export function ignoredOutputIssues(w: Workflow, textOf: (file: string) => string | undefined = () => undefined): WorkflowIssue[] {
  const files = stepTextFiles(w);
  const reads = (s: WorkflowStep): string[] => [
    ...(s.when === undefined ? [] : [parseWhen(s.when)?.path ?? '']),
    ...[...deepStrings(s.with ?? {}).map((t) => t.text), ...files.flatMap((f) => (f.stepId === s.id ? [textOf(f.path) ?? ''] : []))].flatMap((text) => templatePaths(text).paths),
  ];
  return w.steps.flatMap((s, i) => {
    if (s.on_fail !== 'ignore') return [];
    const user = w.steps.slice(i + 1).find((later) => reads(later).some((p) => p === `steps.${s.id}.output` || p.startsWith(`steps.${s.id}.output.`)));
    return user ? [{ rule: 12 as const, code: 'ignore_output_used', path: ['steps', i, 'on_fail'], message: `bước ${s.id} có on_fail ignore nhưng bước sau lấy output của nó: ${user.id}` }] : [];
  });
}

/** 02 §3.8 quy tắc 1–4, 6 (một phần), 7, 12. `ok` → `workflow` đã parse (chưa render template). */
export function validateWorkflow(raw: unknown, o: ValidateWorkflowOptions): { ok: true; workflow: Workflow } | { ok: false; issues: WorkflowIssue[] } {
  const issues: WorkflowIssue[] = [];
  if (o.fileBytes !== undefined && o.fileBytes > WORKFLOW_LIMITS.maxFileBytes) {
    issues.push({ rule: 7, code: 'file_too_large', path: [], message: `file > ${WORKFLOW_LIMITS.maxFileBytes} byte` });
  }
  const parsed = WorkflowSchema.safeParse(raw);
  if (!parsed.success) {
    for (const e of parsed.error.issues) {
      const limit = e.message === 'too_many_params' || (e.path[0] === 'steps' && e.path.length === 1 && e.code === 'too_big');
      issues.push({ rule: limit ? 7 : 1, code: limit ? 'limit' : 'schema', path: e.path.map((p) => (typeof p === 'symbol' ? String(p) : p)), message: e.message, ...(limit ? {} : { fault: workflowFault(e, raw) }) });
    }
    return { ok: false, issues };
  }
  const w = parsed.data;
  issues.push(...patternIssues(w));
  const before = new Set<string>();
  w.steps.forEach((s, i) => {
    issues.push(...stepIssues(s, i, w, before, o));
    before.add(s.id);
  });
  issues.push(...ignoredOutputIssues(w));
  return issues.length ? { ok: false, issues } : { ok: true, workflow: w };
}
