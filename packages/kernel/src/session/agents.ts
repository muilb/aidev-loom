// Chọn agent cho mọi vai trò của workflow lúc tạo session (02 §7.2). Bước `review` (F07 R5, T-07-05): mỗi reviewer một agent riêng, lưu
// snapshot theo khoá `<bước>#<thứ tự>` để dự phòng lúc chạy, lượt và lần báo finding cùng dùng một khoá.
import {
  ApiFailure, ReviewStepWithSchema, agentSteps, apiError, optionalAgents, reviewerKey, type AgentRef, type AgentStep, type Params, type ReviewerSpec, type Workflow,
} from '@aidev/contracts';
import type { ResolvedRole } from '../runner/snapshot.ts';
import type { AgentResolution, KernelRuntime, ResolveSkip } from './runtime.ts';

interface At {
  projectId: string | null;
  configAt?: string;
  /** Session bắt đầu từ một PR (F10 R20). */
  fromPr?: boolean;
  /** Tham số đã điền mặc định. */
  params: Params;
}

interface StepReviewers {
  stepId: string;
  /** Mức ghi trong bước; vắng = mức của vai trò. Đọc từ `with` chưa điền mặc định nên phân biệt được hai trường hợp. */
  diversity?: ResolvedRole['diversity'];
  reviewers: ReviewerSpec[];
}

/** Reviewer của các bước `review`, theo thứ tự khai báo. `with` đã qua `validateWorkflow` nên sai kiểu ở đây là lỗi của app. */
export function reviewSteps(w: Workflow): StepReviewers[] {
  return w.steps.filter((s) => s.uses === 'review').map((s) => {
    const raw = s.with ?? {};
    const { reviewers, diversity } = ReviewStepWithSchema.shape;
    return {
      stepId: s.id, reviewers: reviewers.parse(raw['reviewers']),
      ...(raw['diversity'] === undefined ? {} : { diversity: diversity.parse(raw['diversity']) }),
    };
  });
}

/**
 * Resolve agent cho mọi vai trò: vai trò base `implementer` trước, từ vai trò của bước ghi file đầu tiên, để các vai trò sau so
 * `diversity` với mọi agent đó; rồi từng reviewer của bước `review`, khác cả các reviewer đứng trước trong cùng bước. Không mục nào
 * dùng được → `validation_failed` + `agentErrors` theo vai trò hoặc khoá reviewer; riêng vai trò chỉ dùng ở bước bỏ qua được thì vắng
 * trong kết quả và session vẫn tạo được.
 */
export async function resolveAgents(rt: KernelRuntime, workflow: Workflow, { params, ...at }: At): Promise<Record<string, ResolvedRole>> {
  const out: Record<string, ResolvedRole> = {};
  const errors: Record<string, ResolveSkip[]> = {};
  const optional = optionalAgents(workflow, params);
  // Vai trò dùng ở nhiều bước lấy `agent` của bước đầu tiên có vai trò đó.
  const specs = new Map<string, AgentStep['with']['agent']>();
  for (const { with: w } of agentSteps(workflow)) if (!specs.has(w.role)) specs.set(w.role, w.agent);
  const writers = agentSteps(workflow).filter((s) => s.with.profile === 'workspace-write').map((s) => s.with.role);
  const impl = new Set<string>();
  for (const role of specs.keys()) if ((await rt.agents.baseOf(role, at)) === 'implementer') impl.add(role);
  const implementers: AgentRef[] = [];
  const got = new Map<string, AgentResolution>();
  for (const role of new Set([...writers, ...impl, ...specs.keys()])) {
    const spec = specs.get(role);
    const r = await rt.agents.resolve(role, { ...at, implementers: [...implementers], ...(spec !== undefined ? { spec } : {}) });
    if (r.ok && impl.has(role)) implementers.push(r.ref);
    got.set(role, r);
  }
  // Kết quả và lỗi giữ thứ tự bước.
  for (const role of specs.keys()) {
    const r = got.get(role) as AgentResolution;
    if (r.ok) out[role] = r;
    else if (!optional.has(role)) errors[role] = r.skipped;
  }
  for (const { stepId, reviewers, diversity } of reviewSteps(workflow)) {
    const peers: AgentRef[] = [];
    for (const [i, { role, agent }] of reviewers.entries()) {
      const r = await rt.agents.resolve(role, {
        ...at, implementers: [...implementers], peers: [...peers], ...(agent ? { spec: agent } : {}), ...(diversity ? { diversity } : {}),
      });
      if (r.ok) {
        peers.push(r.ref);
        out[reviewerKey(stepId, i)] = { ...r, role };
      } else if (!optional.has(reviewerKey(stepId, i))) errors[reviewerKey(stepId, i)] = r.skipped;
    }
  }
  if (Object.keys(errors).length) {
    throw new ApiFailure(apiError('validation_failed', 'Không có agent dùng được cho vai trò', { reason: 'agent_unavailable', agentErrors: errors }));
  }
  return out;
}
