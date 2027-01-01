// Snapshot của session (02 §3.10, INV-04): dựng một lần lúc tạo session, băm SHA-256, lưu `workflow_snapshots`; session
// chạy CHỈ theo snapshot, không đọc lại workflow / prompt / guard / vai trò nguồn. Phần do task khác điền (plugin T-06-26,
// policy đã hợp T-08-12, memory T-15-09) đi qua khe `SnapshotSlot`: lõi lưu và băm, bên dùng tự parse. Ràng buộc nhóm đã áp +
// `teamConfigSha` (`SnapshotSources.team`, port `TeamConstraintsPort`) và tập lệnh đã tin cậy (INV-21) là phần lõi (T-08-12).
import { createHash } from 'node:crypto';
import {
  GUARDS_MAX, GuardDefSchema, RoleDefinitionSchema, TeamConstraintsSchema, TrustCommandSchema, WORKFLOW_LIMITS, WorkflowSchema, isInsidePath, stepRoleUses, stepTextFiles, type AgentRef,
  type Db, type RoleAssignment, type RoleDefinition, type TeamConstraints, type TrustCommand,
  type Workflow, type WorkflowSource,
} from '@aidev/contracts';
import type { SnapshotGuard } from '@aidev/guard';
import { canonical } from '@aidev/event-log';
import { withPolicySteps } from './policy-gate.ts';
import type { ReadScopeInfo, ResolveSkip, SnapshotScope, SnapshotSlot, SnapshotSlotKey, SnapshotSources } from '../session/runtime.ts';

export interface ResolvedRole {
  /** Vai trò thật khi khoá không phải tên vai trò: reviewer của bước `review` (`<bước>#<thứ tự>`, T-07-05). */
  role?: string;
  ref: AgentRef;
  skipped: ResolveSkip[];
  rest: AgentRef[];
  /** Agent không ép được phạm vi đọc, chạy nhờ `allowUnscopedProviders` (AC-06-18): UI hiện nhãn cảnh báo. */
  unscoped?: true;
  /** Dự phòng lúc chạy (02 §7.2, F06 R5b); vắng = `fail`. */
  onUnavailable?: 'next';
  /** `diversity` hiệu lực của vai trò base `reviewer`; vắng = `model`. */
  diversity?: RoleAssignment['diversity'];
}

/** Cột lưu của mỗi khe: `workflow` / `policy` → khoá trong JSON của cột đó; `memory_*` → cả cột. */
const SLOT_COLUMN: Record<SnapshotSlotKey, 'workflow' | 'policy' | 'memory_versions_json' | 'memory_config_json'> = {
  plugin: 'workflow',
  decisions: 'workflow',
  pr: 'workflow',
  policy: 'policy',
  memoryVersions: 'memory_versions_json',
  memoryConfig: 'memory_config_json',
};

export interface Snapshot {
  hash: string;
  workflow: Workflow;
  source: WorkflowSource;
  agents: Record<string, ResolvedRole>;
  /** `prompt_file`, `criteria_file` → nội dung (02 §3.10). */
  prompts: Readonly<Record<string, string>>;
  /**
   * Guard đã áp lúc tạo session (02 §7.3). `null` = chưa biết: snapshot Phase 1, hoặc engine-host chưa nối
   * `sources.guards` (trước T-12-17). Luật cho bên dùng (T-06-23, T-12-17): `null` → KHÔNG chạy agent không guard
   * (áp guard cấp app hiện hành hoặc từ chối); `[]` → session này thật sự không có guard.
   */
  guards: readonly SnapshotGuard[] | null;
  roles: readonly RoleDefinition[];
  /** Vai trò → nội dung file hướng dẫn (F12 R6d), nguyên văn; chỉ vai trò có khai. */
  roleInstructions: Readonly<Record<string, string>>;
  /** Ràng buộc nhóm đã áp + `teamConfigSha` (02 §3.9, §3.10); null = session không project hoặc chưa nối nguồn. */
  team: TeamConstraints | null;
  /** Phạm vi đọc hiệu lực lúc tạo session (02 §7.3, T-06-49); null = snapshot cũ. Dùng qua `sessionReadScope`. */
  readScope: ReadScopeInfo | null;
  /**
   * Tập lệnh dev đã tin cậy lúc tạo session (INV-21, T-08-12). `null` = không biết (session không project, snapshot cũ,
   * chưa nối nguồn): bên chạy lệnh `.aidev/` KHÔNG chạy lệnh nào (fail-closed).
   */
  trustedCommands: readonly TrustCommand[] | null;
  /** Khe của task khác, chưa parse (bên dùng parse bằng schema của mình). */
  slots: Readonly<Partial<Record<SnapshotSlotKey, unknown>>>;
}

/** Dữ liệu ghi `workflow_snapshots` (mỗi cột là JSON chuẩn hoá hoặc null). */
export interface SnapshotRecord {
  hash: string;
  workflowJson: string;
  policyJson: string | null;
  agentsJson: string;
  memoryVersionsJson: string | null;
  memoryConfigJson: string | null;
}

export type PromptFileError = 'invalid_path' | 'not_found' | 'too_large';

/** Trần nội dung `prompt_file`: mỗi file như file workflow (02 §3.8 quy tắc 7), tổng các file khác nhau của một workflow. */
export const PROMPT_FILE_MAX_BYTES = WORKFLOW_LIMITS.maxFileBytes;
export const PROMPT_FILES_TOTAL_MAX_BYTES = 4 * WORKFLOW_LIMITS.maxFileBytes;
/** Trần guard của snapshot: danh sách đã hợp = guard cấp app + `.aidev/guards.yaml`, mỗi danh sách ≤ `GUARDS_MAX`. */
export const SNAPSHOT_GUARDS_MAX = 2 * GUARDS_MAX;

async function readPrompts(sources: SnapshotSources | undefined, scope: SnapshotScope): Promise<{ prompts: Record<string, string>; errors: Record<string, PromptFileError> }> {
  // Map, không phải object: tên như `toString` / `constructor` / `__proto__` không được coi là đã đọc.
  const prompts = new Map<string, string>();
  const errors: Record<string, PromptFileError> = {};
  let total = 0;
  for (const { stepId, field: key, path: p } of stepTextFiles(scope.entry.workflow)) {
    if (prompts.has(p)) continue;
    const field = `steps.${stepId}.with.${key}`;
    if (!isInsidePath(p)) {
      errors[field] = 'invalid_path';
      continue;
    }
    const text = sources?.promptFile ? await sources.promptFile(scope, p) : null;
    if (text === null) {
      errors[field] = 'not_found';
      continue;
    }
    const bytes = Buffer.byteLength(text, 'utf8');
    total += bytes;
    if (bytes > PROMPT_FILE_MAX_BYTES || total > PROMPT_FILES_TOTAL_MAX_BYTES) errors[field] = 'too_large';
    else prompts.set(p, text);
  }
  return { prompts: Object.fromEntries(prompts), errors };
}

/** Chữ hướng dẫn của các vai trò có khai; thiếu một file thì lỗi ở mọi chỗ workflow dùng vai trò đó. */
async function readRoleInstructions(sources: SnapshotSources | undefined, scope: SnapshotScope, roles: readonly RoleDefinition[]): Promise<{ texts: Record<string, string>; errors: Record<string, PromptFileError> }> {
  const texts = new Map<string, string>();
  const errors: Record<string, PromptFileError> = {};
  for (const { id, instructions } of roles) {
    if (instructions === undefined) continue;
    const text = (await sources?.roleInstructions?.(scope, id)) ?? null;
    if (text === null) for (const u of stepRoleUses(scope.entry.workflow)) if (u.role === id) errors[u.at] = 'not_found';
    if (text !== null) texts.set(id, text);
  }
  return { texts: Object.fromEntries(texts), errors };
}

/** Guard của snapshot: giữ file khai nó và dấu `source: 'app'`; giá trị khác bị bỏ = guard `.aidev/`, phải được tin cậy (INV-21). */
function parseGuards(raw: readonly unknown[]): SnapshotGuard[] {
  return raw.map((g) => {
    const { source, file, ...def } = g as { source?: unknown; file?: unknown };
    return { ...GuardDefSchema.parse(def), ...(source === 'app' ? { source } : {}), ...(typeof file === 'string' ? { file } : {}) };
  });
}

export function snapshotHash(content: unknown): string {
  return createHash('sha256').update(canonical(content)).digest('hex');
}

export interface BuildSnapshotInput {
  scope: SnapshotScope;
  agents: Record<string, unknown>;
  readScope?: ReadScopeInfo;
  sources?: SnapshotSources;
  slots?: readonly SnapshotSlot[];
}

export type BuildSnapshotResult = { ok: true; record: SnapshotRecord } | { ok: false; fieldErrors: Record<string, PromptFileError> };

async function fillSlots(slots: readonly SnapshotSlot[], scope: SnapshotScope): Promise<Partial<Record<SnapshotSlotKey, unknown>>> {
  const filled: Partial<Record<SnapshotSlotKey, unknown>> = {};
  for (const slot of slots) {
    const v = await slot.build(scope);
    if (v !== null && v !== undefined) filled[slot.key] = v;
  }
  return filled;
}

/** Dựng snapshot lúc tạo session (02 §3.10): đọc nguồn qua port, băm SHA-256 toàn bộ nội dung sẽ lưu. */
export async function buildSnapshot(input: BuildSnapshotInput): Promise<BuildSnapshotResult> {
  const { scope, sources } = input;
  const { workflow, source } = scope.entry;
  const { prompts, errors } = await readPrompts(sources, scope);
  if (Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };
  const roleIds = [...new Set(stepRoleUses(workflow).map((r) => r.role))];
  const guards = sources?.guards ? parseGuards(await sources.guards(scope)) : null;
  if (guards && guards.length > SNAPSHOT_GUARDS_MAX) throw new Error(`kernel: quá ${SNAPSHOT_GUARDS_MAX} guard`);
  const roles = sources?.customRoles ? RoleDefinitionSchema.array().parse(await sources.customRoles(scope, roleIds)) : [];
  const { texts: roleInstructions, errors: roleErrors } = await readRoleInstructions(sources, scope, roles);
  if (Object.keys(roleErrors).length > 0) return { ok: false, fieldErrors: roleErrors };
  const pid = scope.projectId;
  const team = pid !== null && sources?.team ? TeamConstraintsSchema.parse(await sources.team.constraints(pid, scope.configAt)) : null;
  const trusted = pid !== null && sources?.trustedCommands ? TrustCommandSchema.array().max(500).parse(await sources.trustedCommands(pid)) : null;
  const filled = await fillSlots(input.slots ?? [], scope);
  const inColumn = (col: 'workflow' | 'policy') =>
    Object.fromEntries(Object.entries(filled).filter(([k]) => SLOT_COLUMN[k as SnapshotSlotKey] === col));
  // Khoá `roleInstructions` chỉ có khi có vai trò khai file hướng dẫn (AC-12-53). Khoá `trustedCommands` / `team` chỉ có khi đã nối nguồn: snapshot không có chúng giữ nguyên hash như trước T-08-12.
  // Bước `policy` lõi chèn trước mỗi `git.pr` nằm trong snapshot (02 §3.8 quy tắc 6, INV-08; T-08-08).
  const wfDoc = { workflow: withPolicySteps(workflow), source, isolationLevel: 'A', prompts, roles, ...(Object.keys(roleInstructions).length > 0 ? { roleInstructions } : {}), slots: inColumn('workflow'), ...(trusted !== null ? { trustedCommands: trusted } : {}) };
  const policySlots = inColumn('policy');
  // Đã nối nguồn guard → luôn ghi `guards` (kể cả rỗng); chưa nối → không có khoá `guards` (đọc lại là `null`).
  const policyBase =
    guards !== null ? { guards, slots: policySlots } : Object.keys(policySlots).length > 0 ? { slots: policySlots } : null;
  const { readScope } = input;
  const extra = { ...(team !== null ? { team } : {}), ...(readScope ? { readScope } : {}) };
  const policyDoc = Object.keys(extra).length > 0 ? { ...(policyBase ?? { slots: policySlots }), ...extra } : policyBase;
  const memoryVersions = filled.memoryVersions ?? null;
  const memoryConfig = filled.memoryConfig ?? null;
  const hash = snapshotHash({ workflow: wfDoc, policy: policyDoc, agents: input.agents, memoryVersions, memoryConfig });
  return {
    ok: true,
    record: {
      hash,
      workflowJson: canonical(wfDoc),
      policyJson: policyDoc ? canonical(policyDoc) : null,
      agentsJson: canonical(input.agents),
      memoryVersionsJson: memoryVersions === null ? null : canonical(memoryVersions),
      memoryConfigJson: memoryConfig === null ? null : canonical(memoryConfig),
    },
  };
}

/** Ghi snapshot (trong transaction của `session.create`); hash trùng = cùng nội dung → bỏ qua. */
export function insertSnapshot(db: Db, r: SnapshotRecord, now: number): void {
  db.prepare(
    `INSERT OR IGNORE INTO workflow_snapshots (hash, workflow_json, policy_json, agents_json, memory_versions_json, memory_config_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(r.hash, r.workflowJson, r.policyJson, r.agentsJson, r.memoryVersionsJson, r.memoryConfigJson, now);
}

const cache = new Map<string, Snapshot>();

interface SnapshotRowJson {
  w: string;
  p: string | null;
  a: string | null;
  mv: string | null;
  mc: string | null;
}

interface WorkflowDoc {
  workflow: unknown;
  source: WorkflowSource;
  prompts?: Record<string, string>;
  roles?: unknown[];
  roleInstructions?: Record<string, string>;
  slots?: Record<string, unknown>;
  trustedCommands?: unknown[];
}

/** Workflow lưu trong snapshot bỏ các bước `policy` lõi đã chèn (chèn lại khi đọc). */
const declaredOnly = (w: { steps?: unknown }): unknown =>
  Array.isArray(w.steps) ? { ...w, steps: w.steps.filter((s) => (s as { uses?: unknown } | null)?.uses !== 'policy') } : w;

export function readSnapshot(db: Db, hash: string): Snapshot {
  const hit = cache.get(hash);
  if (hit) return hit;
  const row = db
    .prepare('SELECT workflow_json AS w, policy_json AS p, agents_json AS a, memory_versions_json AS mv, memory_config_json AS mc FROM workflow_snapshots WHERE hash = ?')
    .get<SnapshotRowJson>(hash);
  if (!row) throw new Error(`kernel: thiếu snapshot ${hash}`);
  // Snapshot Phase 1 (và snapshot dựng khi engine-host chưa nối nguồn) không có `prompts` / `roles` → rỗng; không có
  // khoá `guards` trong `policy_json` → `guards: null` (chưa biết, xem `Snapshot.guards`).
  const w = JSON.parse(row.w) as WorkflowDoc;
  const policy = row.p ? (JSON.parse(row.p) as { guards?: unknown[]; team?: unknown; readScope?: ReadScopeInfo; slots?: Record<string, unknown> }) : {};
  const slots: Partial<Record<SnapshotSlotKey, unknown>> = { ...w.slots, ...policy.slots };
  if (row.mv) slots.memoryVersions = JSON.parse(row.mv);
  if (row.mc) slots.memoryConfig = JSON.parse(row.mc);
  const snap: Snapshot = {
    hash,
    // Kiểm phần khai báo (≤ 30 bước) rồi chèn lại `policy`: snapshot cũ chưa có bước này cũng không bỏ được policy (INV-08).
    workflow: withPolicySteps(WorkflowSchema.parse(declaredOnly(w.workflow as { steps?: unknown }))),
    source: w.source,
    agents: row.a ? (JSON.parse(row.a) as Record<string, ResolvedRole>) : {},
    // Object không prototype: tra `prompts['toString']` của snapshot không có file đó → undefined.
    prompts: Object.assign(Object.create(null) as Record<string, string>, w.prompts),
    guards: Array.isArray(policy.guards) ? parseGuards(policy.guards) : null,
    roles: RoleDefinitionSchema.array().parse(w.roles ?? []),
    roleInstructions: Object.assign(Object.create(null) as Record<string, string>, w.roleInstructions),
    team: policy.team === undefined ? null : TeamConstraintsSchema.parse(policy.team),
    readScope: policy.readScope ?? null,
    trustedCommands: Array.isArray(w.trustedCommands) ? TrustCommandSchema.array().parse(w.trustedCommands) : null,
    slots,
  };
  // Snapshot bất biến theo hash (INV-04) nên cache an toàn; giới hạn kích thước để không giữ mãi.
  if (cache.size > 200) cache.clear();
  cache.set(hash, snap);
  return snap;
}
