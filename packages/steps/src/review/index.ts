// Step type `review` (F07, T-07-09): từng reviewer một lượt chỉ đọc có schema, gộp finding, so ngưỡng. Đọc git và finding qua `ctx.review`;
// vòng đời finding do lõi ghi cùng kết quả bước (02 §10.3).
import {
  REVIEW_LIMITS, REVIEWER_REPLY_JSON_SCHEMA, ReviewerReplySchema, ReviewStepWithSchema, reviewerKey, TURN_NOTES,
  type AgentChoice, type JSONSchema, type ReviewerReply, type ReviewStepOutput, type ReviewStepWith, type StepRunReason,
} from '@aidev/contracts';
import type { AgentTurnRequest, StepContext, StepResult, StepType } from '@aidev/kernel';
import { runTurnWithRetry } from '../agent/errors.ts';
import { AGENT_DEFAULTS, failReason } from '../agent/index.ts';
import { checkOutput, clipIssues, retryRequest } from '../agent/output.ts';
import { systemAppendFor } from '../agent/prompt.ts';
import { reviewContext } from './context.ts';
import { reviewPrompt } from './prompt.ts';

type Ctx = StepContext<ReviewStepWith>;
type Failed = Extract<StepResult<ReviewStepOutput>, { status: 'failed' }>;

const PROFILE = 'read-only';
const REPLY_SCHEMA = REVIEWER_REPLY_JSON_SCHEMA as unknown as JSONSchema;

const failed = (reason: StepRunReason, message: string): Failed => ({ status: 'failed', reason, findings: [], message });
const errMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Quá số dòng cho phép thì dòng cuối ghi còn bao nhiêu. */
const clipNotes = (all: readonly string[]): string[] =>
  all.length <= TURN_NOTES.count ? [...all] : [...all.slice(0, TURN_NOTES.count - 1), `… và ${all.length - TURN_NOTES.count + 1} cảnh báo khác`];

/** Memory của bước: một khối cho mọi reviewer (cổng giữ nguyên khối theo step run), trần theo model của reviewer đầu. */
async function memoryBlock(ctx: Ctx): Promise<string | null> {
  const model = ctx.project === null ? null : await ctx.agents.model?.(reviewerKey(ctx.step.id, 0));
  const role = ctx.config.reviewers[0]?.role;
  if (!model || role === undefined) return null;
  return (await ctx.memory.select({ stepRunId: ctx.stepRunId, stepId: ctx.step.id, role, profile: PROFILE, model, config: ctx.config.memory })).block;
}

/** Prompt dùng chung cho mọi reviewer của lần chạy, kèm lời báo cho người xem. */
async function prepare(ctx: Ctx): Promise<{ checkedSha: string; prompt: string; context: ReviewStepOutput['context']; notes: string[] }> {
  const { checkedSha, baseSha, round } = await ctx.review.target();
  const context = await reviewContext(ctx.review, checkedSha, ctx.config.context, ctx.signal);
  const diff = await ctx.review.diff(baseSha, checkedSha, REVIEW_LIMITS.diff, ctx.signal);
  const roundDiff = round && (await ctx.review.diff(round.from, round.to, REVIEW_LIMITS.roundDiff, ctx.signal));
  const { title, request, params } = ctx.session;
  const prompt = reviewPrompt({
    session: { title, request, params }, context: context.blocks, memoryBlock: await memoryBlock(ctx), open: ctx.review.open(), diff, roundDiff,
    ...(ctx.criteria === undefined ? {} : { criteria: ctx.criteria }),
  });
  return { checkedSha, prompt, context: context.entries, notes: clipNotes(context.warnings) };
}

/**
 * Lượt của một reviewer (R3): kết quả sai khuôn → thử lại một lần, tiếp phiên vừa xong khi biết; vẫn sai → `review_invalid`. `internal` ở
 * lượt có schema = vendor từ chối schema → `config_error`, không thử lại.
 */
async function askReviewer(ctx: Ctx, req: AgentTurnRequest): Promise<{ reply: ReviewerReply; agent: AgentChoice } | Failed> {
  let attempt = req;
  for (let i = 0; ; i++) {
    const res = await runTurnWithRetry(ctx, attempt, undefined, true);
    if (!res.ok && res.code !== 'schema') return failed(res.code === 'internal' ? 'config_error' : failReason(res.code), `${req.role}: ${res.message}`);
    const check = res.ok ? checkOutput(ReviewerReplySchema, res) : { ok: false as const, issues: [`(gốc): ${res.message}`] };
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
  const { checkedSha, prompt, context, notes } = input;
  const reports: Parameters<Ctx['review']['merge']>[0][number][] = [];
  const reviews: ReviewStepOutput['reviews'] = [];
  for (const [i, { role }] of reviewers.entries()) {
    const reporter = reviewerKey(ctx.step.id, i);
    const r = await askReviewer(ctx, {
      role: reporter, profile: PROFILE, prompt, systemAppend: systemAppendFor(role, PROFILE), maxTurns: AGENT_DEFAULTS.maxTurns,
      timeoutMin: ctx.step.timeout ?? AGENT_DEFAULTS.timeoutMin, continueSession: false, outputSchema: REPLY_SCHEMA, ...(i === 0 && notes.length ? { notes } : {}),
    });
    // Một reviewer không xong thì cả bước không có kết quả: finding cũ giữ nguyên trạng thái (02 §10.3).
    if ('status' in r) return r;
    reports.push({ reporter, ...r.reply });
    reviews.push({ reporter, provider: r.agent.provider, model: r.agent.model, verdict: r.reply.verdict });
  }
  const { findings, verdict } = ctx.review.merge(reports, threshold);
  const output: ReviewStepOutput = { checkedSha, verdict, reviews, context };
  return verdict === 'pass' ? { status: 'passed', output, findings: [...findings] } : { status: 'failed', reason: 'step_failed', findings: [...findings], output, message: 'review chưa đạt ngưỡng' };
}

export const reviewStep: StepType<ReviewStepWith, ReviewStepOutput> = {
  id: 'review',
  parseConfig: (raw) => ReviewStepWithSchema.parse(raw ?? {}),
  // Chỉ đọc nên chạy lại từ đầu được sau khi app tắt giữa chừng.
  defaults: { timeoutMin: AGENT_DEFAULTS.timeoutMin, resumable: true, writes: false },
  run: runReviewStep,
};
