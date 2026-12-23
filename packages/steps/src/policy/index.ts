// Step type `policy` (F08 §4.2, 02 §8; T-08-08). Lõi tự chèn ngay trước mỗi `git.pr` (INV-08), không khai báo tay.
// R11 (Q-F08-2): HEAD khác `checkedSha` của `check` passed cuối → chỉ cho qua khi mọi commit sau đó là commit memory đã
// duyệt (`memory_commits`), còn lại `failed: unchecked_commit`. R8: quy tắc v1 (`rules.ts`) trên diff `base..checkedSha`
// với policy đã hợp trong snapshot. Có vi phạm → approval `policy_override` qua `ctx.human` (R10, không `goto`); lõi áp
// quyết định: Override → `passed` (`overridden: true`), Từ chối → `failed: policy_violation`. Finding nguồn `policy`.
import {
  DEFAULT_POLICY, PolicyFileSchema, PolicyWithSchema, mergePolicy, type PolicyFile, type PolicyStepOutput, type PolicyViolation,
} from '@aidev/contracts';
import type { StepContext, StepResult, StepType } from '@aidev/kernel';
import type { PolicyCapable, PolicyPort } from './port.ts';
import { evaluatePolicy, needsContent, type PolicyDiffEntry } from './rules.ts';

export type { PolicyCapable, PolicyPort } from './port.ts';
type PolicyWith = Record<string, never>;
type Out = StepResult<PolicyStepOutput>;
type Reason = 'config_error' | 'internal_error' | 'workspace_error' | 'interrupted' | 'unchecked_commit';

const fail = (reason: Reason, message: string): Out => ({ status: 'failed', reason, findings: [], message: message.slice(0, 2000) });
const errMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Policy đã hợp của snapshot; snapshot không có khe → policy mặc định (không bao giờ bỏ quy tắc mặc định). */
function readPolicy(slot: unknown): PolicyFile | null {
  if (slot === undefined || slot === null) return DEFAULT_POLICY;
  const p = PolicyFileSchema.safeParse(slot);
  return p.success ? mergePolicy(DEFAULT_POLICY, p.data) : null;
}

/**
 * R11 / Q-F08-2: commit được kiểm policy. Chưa có `check` passed (workflow chỉ `review`) → HEAD. HEAD khác `checkedSha`
 * của check → HEAD phải chứa commit đó, và chỉ commit memory đã duyệt mới được nằm sau; HEAD lùi về trước / lệch nhánh → chưa qua
 * check.
 */
async function policySha(port: PolicyPort, head: string, signal: AbortSignal): Promise<{ sha: string } | { unchecked: string[] }> {
  const last = port.lastCheckedSha();
  if (last === null || last === head) return { sha: head };
  // HEAD không chứa commit đã kiểm (reset / đổi nhánh): commit nằm giữa có thể là cha của nó, không có trong `last..HEAD`.
  if (!(await port.isAncestor(last, head, signal))) return { unchecked: [head] };
  const approved = port.approvedMemory();
  const after = await port.commits(last, head, signal);
  const unchecked = after.filter((c) => !approved.has(c.sha)).map((c) => c.sha);
  return after.length > 0 && unchecked.length === 0 ? { sha: head } : { unchecked: unchecked.length > 0 ? unchecked : [head] };
}

/** Nạp nội dung trước / sau cho file cần (khoá `runner_config`, heuristic `tests`); không đọc được → `undefined` (fail closed). */
async function withContent(port: PolicyPort, policy: PolicyFile, base: string, sha: string, diff: PolicyDiffEntry[], signal: AbortSignal): Promise<PolicyDiffEntry[]> {
  const needs = needsContent(policy);
  const out: PolicyDiffEntry[] = [];
  for (const e of diff) {
    if (!needs(e)) {
      out.push(e);
      continue;
    }
    const before = e.status === 'A' ? null : ((await port.show(base, e.oldPath ?? e.path, signal)) ?? undefined);
    const after = e.status === 'D' ? null : ((await port.show(sha, e.path, signal)) ?? undefined);
    out.push({ ...e, ...(before !== undefined ? { before } : {}), ...(after !== undefined ? { after } : {}) });
  }
  return out;
}

export async function runPolicyStep(ctx: StepContext<PolicyWith>): Promise<Out> {
  const ws = ctx.workspace;
  if (!ws) return fail('config_error', 'Bước policy cần session có worktree');
  const port = (ctx.checks as PolicyCapable).policy;
  if (!port) return fail('internal_error', 'ctx.checks chưa nối cổng policy (engine-host)');
  const policy = readPolicy(port.snapshotPolicy());
  if (!policy) return fail('config_error', 'Policy trong snapshot sai schema aidev/policy@1');
  let checkedSha: string;
  let violations: PolicyViolation[];
  try {
    const at = await policySha(port, await ws.head(), ctx.signal);
    if ('unchecked' in at) {
      const list = at.unchecked.slice(0, 5).map((s) => s.slice(0, 12)).join(', ');
      return fail('unchecked_commit', `Có commit chưa qua check trước PR (F08 R11): ${list}${at.unchecked.length > 5 ? '…' : ''}`);
    }
    checkedSha = at.sha;
    const diff = await withContent(port, policy, ws.baseSha, checkedSha, await port.diff(ws.baseSha, checkedSha, ctx.signal), ctx.signal);
    try {
      violations = evaluatePolicy({ policy, diff, approvedMemory: port.approvedMemory() });
    } catch (err) {
      return fail('config_error', `Policy: ${errMessage(err)}`);
    }
  } catch (err) {
    return ctx.signal.aborted ? fail('interrupted', 'Bước policy bị huỷ') : fail('workspace_error', `Policy: đọc git lỗi: ${errMessage(err)}`);
  }
  if (ctx.signal.aborted) return fail('interrupted', 'Bước policy bị huỷ');
  if (violations.length === 0) return { status: 'passed', output: { checkedSha, violations, overridden: false }, findings: [], coveredSources: ['policy'] };
  // R10: chờ người (Override có lý do / Từ chối); lõi ghi finding `policy` và áp quyết định (không `goto`).
  return ctx.human.requestApproval({ kind: 'policy_override', title: `Policy: ${violations.length} vi phạm cần duyệt`, payload: { checkedSha, violations } });
}

export const policyStep: StepType<PolicyWith, PolicyStepOutput> = {
  id: 'policy',
  parseConfig: (raw) => PolicyWithSchema.parse(raw ?? {}) as PolicyWith,
  // Chỉ đọc git; chạy lại idempotent → resume được (Từ chối = `policy_violation`, resume từ bước agent nếu cần sửa).
  defaults: { timeoutMin: 10, resumable: true, writes: false },
  run: runPolicyStep,
};
