// Step type `review` (F07, T-07-09): mỗi reviewer một lượt chỉ đọc có schema, gộp finding, so ngưỡng. Đọc git và finding qua `ctx.review`;
// vòng đời finding do lõi ghi cùng kết quả bước (02 §10.3).
import {
  REDACTED, redactSecrets, REVIEW_LIMITS, REVIEWER_REPLY_JSON_SCHEMA, ReviewerReplySchema, ReviewStepWithSchema, reviewerKey,
  type AgentChoice, type JSONSchema, type ReviewerReply, type ReviewStepOutput, type ReviewStepWith, type StepRunReason,
} from '@aidev/contracts';
import type { AgentTurnRequest, AgentTurnResult, StepContext, StepResult, StepType } from '@aidev/kernel';
import { compactNote } from '../agent/compact.ts';
import { cutOffOf, runTurnWithRetry } from '../agent/errors.ts';
import { AGENT_DEFAULTS, failReason } from '../agent/index.ts';
import { checkOutput, clipIssues, retryRequest } from '../agent/output.ts';
import { systemAppendFor } from '../agent/prompt.ts';
import { askAll } from './ask-all.ts';
import { reviewContext } from './context.ts';
import { REVIEW_INSTRUCTIONS, reviewPrompt } from './prompt.ts';
import { stillOpen } from './resolved.ts';
import { samePairs } from './same.ts';

type Ctx = StepContext<ReviewStepWith>;
type Failed = Extract<StepResult<ReviewStepOutput>, { status: 'failed' }>;
type Answer = { reply: ReviewerReply; agent: AgentChoice };

const PROFILE = 'read-only';
const REPLY_SCHEMA = REVIEWER_REPLY_JSON_SCHEMA as unknown as JSONSchema;

const failed = (reason: StepRunReason, message: string): Failed => ({ status: 'failed', reason, findings: [], message });
/** Trần của `file` và `message` trong finding: chữ thay vào có thể dài hơn chữ gốc. */
const FILE_MAX = 1024;
const MESSAGE_MAX = 4000;
const errMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Memory của bước: một khối cho mọi reviewer (cổng giữ nguyên khối theo step run), trần theo model của reviewer đầu. */
async function memoryBlock(ctx: Ctx): Promise<string | null> {
  const model = ctx.project === null ? null : await ctx.agents.model?.(reviewerKey(ctx.step.id, 0));
  const role = ctx.config.reviewers[0]?.role;
  if (!model || role === undefined) return null;
  return (await ctx.memory.select({ stepRunId: ctx.stepRunId, stepId: ctx.step.id, role, profile: PROFILE, model, config: ctx.config.memory })).block;
}

/** Chữ reviewer viết đi vào DB và màn hình: qua cùng bộ che với gói bàn giao (`handoff.ts`), trước khi gộp để hai lần báo vẫn trùng nhau. */
const clean = (findings: ReviewerReply['findings']): ReviewerReply['findings'] =>
  findings.map((f) => ({ ...f, file: f.file === null ? null : redactSecrets(f.file).slice(0, FILE_MAX), message: redactSecrets(f.message).slice(0, MESSAGE_MAX) }));

/**
 * Lõi che khoá trước khi trả kết quả, mà chữ thay vào có thể dài hơn chữ gốc: cắt về trần trước khi kiểm khuôn, để finding vốn vừa trần
 * không làm cả bước sai khuôn. Chữ quá trần mà không có chỗ che thì vẫn để khuôn báo.
 */
function fitReply(raw: unknown): unknown {
  const reply = raw as { findings?: unknown } | null | undefined;
  if (!Array.isArray(reply?.findings)) return raw;
  const fit = (v: unknown, max: number) => (typeof v === 'string' && v.includes(REDACTED) ? v.slice(0, max) : v);
  const findings = reply.findings.map((f: unknown) => (f !== null && typeof f === 'object' && 'message' in f && 'file' in f ? { ...f, file: fit(f.file, FILE_MAX), message: fit(f.message, MESSAGE_MAX) } : f));
  return { ...reply, findings };
}

/** Prompt dùng chung cho mọi reviewer của lần chạy, kèm lời báo cho người xem. Không có gì để review (R1e) → bước trượt, không gọi reviewer. */
async function prepare(ctx: Ctx): Promise<{ checkedSha: string; prompt: string; context: ReviewStepOutput['context']; unseen: ReviewStepOutput['unseen']; notes: readonly string[]; keep: () => Promise<string>; asksLeft: number } | Failed> {
  const { checkedSha, baseSha, changed, round } = await ctx.review.target();
  if (!changed) {
    // Quên commit không phải là không sửa gì: báo riêng để người dùng và bước viết code biết việc phải làm.
    const left = (await ctx.workspace?.changedSince?.(checkedSha)) ?? [];
    return left.length > 0 ? failed('dirty_tree', 'có thay đổi chưa commit nên không có gì để review') : failed('no_changes', 'không có thay đổi nào để review');
  }
  const context = await reviewContext(ctx.review, checkedSha, ctx.config.context, ctx.signal);
  const diff = await ctx.review.diff(baseSha, checkedSha, REVIEW_LIMITS.diff, ctx.signal);
  const roundDiff = round && (await ctx.review.diff(round.from, round.to, REVIEW_LIMITS.roundDiff, ctx.signal));
  const { open, left } = await stillOpen(ctx, ctx.review.open(), roundDiff);
  const { title, request, params } = ctx.session;
  const prompt = reviewPrompt({
    session: { title, request, params }, context: context.blocks, memoryBlock: await memoryBlock(ctx), open, diff, roundDiff,
    ...(ctx.criteria === undefined ? {} : { criteria: ctx.criteria }), ...(ctx.attachments ? { attachments: ctx.attachments.block } : {}),
  });
  const keep = compactNote({ task: [REVIEW_INSTRUCTIONS, title, request ?? ''].join('\n\n'), criteria: ctx.criteria, findings: open }, ctx.workspace);
  return { checkedSha, prompt, context: context.entries, unseen: diff.unseen, notes: context.warnings, keep, asksLeft: left };
}

/** Lượt không cho ra kết quả: lý do bên ngoài → chạy lại được chính bước review (R3b); `internal` khác = không khởi động được hoặc vendor từ chối schema. */
function noReply(role: string, res: Extract<AgentTurnResult, { ok: false }>): Failed {
  const message = `${role}: ${res.message}`;
  const cutOff = cutOffOf(res);
  if (cutOff) return { ...failed('step_failed', message), cutOff };
  return failed(res.code === 'internal' ? 'config_error' : failReason(res.code), message);
}

/**
 * Lượt của một reviewer (R3): kết quả sai khuôn → thử lại một lần, tiếp phiên vừa xong khi biết; vẫn sai → `review_invalid`. `internal` ở
 * lượt có schema = vendor từ chối schema → `config_error`, không thử lại.
 */
async function askReviewer(ctx: Ctx, req: AgentTurnRequest): Promise<Answer | Failed> {
  let attempt = req;
  for (let i = 0; ; i++) {
    const res = await runTurnWithRetry(ctx, attempt, undefined, true);
    if (!res.ok && res.code !== 'schema') return noReply(req.role, res);
    const check = res.ok ? checkOutput(ReviewerReplySchema, { ...res, structured: fitReply(res.structured) }) : { ok: false as const, issues: [`(gốc): ${res.message}`] };
    if (res.ok && check.ok) return { reply: check.structured as ReviewerReply, agent: res.agent };
    const issues = check.ok ? [] : check.issues;
    if (i >= 1 || ctx.signal.aborted) return failed('review_invalid', `${req.role}: kết quả review sai khuôn: ${clipIssues(issues).join('; ')}`);
    attempt = retryRequest(req, issues, res.ok ? res.sdkSessionId : (attempt.resumeSessionId ?? null));
  }
}

export async function runReviewStep(ctx: Ctx): Promise<StepResult<ReviewStepOutput>> {
  const { reviewers, threshold, criteria_file: file } = ctx.config;
  if (!ctx.workspace || ctx.project === null) return failed('config_error', 'Bước review cần project có worktree');
  if (file !== undefined && ctx.criteria === undefined) return failed('config_error', `criteria_file ${file} không có trong snapshot`);
  let input: Awaited<ReturnType<typeof prepare>>;
  try {
    input = await prepare(ctx);
  } catch (err) {
    return failed('workspace_error', `không đọc được thay đổi cần review: ${errMessage(err)}`);
  }
  if ('status' in input) return input;
  const { checkedSha, prompt, context, unseen, notes, keep, asksLeft } = input;
  const requests = reviewers.map(({ role }, i): AgentTurnRequest => ({
    role: reviewerKey(ctx.step.id, i), profile: PROFILE, prompt, systemAppend: systemAppendFor(role, PROFILE), maxTurns: AGENT_DEFAULTS.maxTurns,
    timeoutMin: ctx.step.timeout ?? AGENT_DEFAULTS.timeoutMin, continueSession: false, outputSchema: REPLY_SCHEMA, compactNote: keep, ...(i === 0 && notes.length ? { notes: [...notes] } : {}),
    // Lõi đọc quy tắc từ snapshot của session, không từ worktree: PR đang được review không đổi được quy tắc (R1d).
    ...(ctx.config.project_instructions ? { projectInstructions: true } : {}),
    // Mọi reviewer đều nhận đính kèm của yêu cầu (F18 R12).
    ...(ctx.attachments?.images.length ? { attachments: ctx.attachments.images } : {}),
  }));
  const answers = await askAll<Ctx, Answer, Failed>(ctx, requests, ctx.config.parallel, askReviewer);
  // Một reviewer không xong thì cả bước không có kết quả: finding cũ giữ nguyên trạng thái (02 §10.3).
  if ('status' in answers) return answers;
  const reports = answers.map(({ reply }, i) => ({ reporter: reviewerKey(ctx.step.id, i), verdict: reply.verdict, findings: clean(reply.findings) }));
  const reviews = answers.map(({ reply, agent }, i) => ({ reporter: reviewerKey(ctx.step.id, i), provider: agent.provider, model: agent.model, verdict: reply.verdict }));
  let merged = ctx.review.merge(reports, threshold);
  const same = await samePairs(ctx, merged, asksLeft, (reporter) => reviews.find((r) => r.reporter === reporter)?.provider);
  if (same.length > 0) merged = ctx.review.merge(reports, threshold, same);
  const { findings, verdict } = merged;
  const output: ReviewStepOutput = { checkedSha, verdict, reviews, context, ...(unseen && { unseen }) };
  return verdict === 'pass' ? { status: 'passed', output, findings: [...findings] } : { status: 'failed', reason: 'step_failed', findings: [...findings], output, message: 'review chưa đạt ngưỡng' };
}

export const reviewStep: StepType<ReviewStepWith, ReviewStepOutput> = {
  id: 'review',
  parseConfig: (raw) => ReviewStepWithSchema.parse(raw ?? {}),
  // Chỉ đọc nên chạy lại từ đầu được sau khi app tắt giữa chừng.
  defaults: { timeoutMin: AGENT_DEFAULTS.timeoutMin, resumable: true, writes: false },
  run: runReviewStep,
};
