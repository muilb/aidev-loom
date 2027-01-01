// Step type `agent` (F06, 02 §4) — Phase 1: một lượt agent qua `ctx.agents` (kernel resolve agent, áp budget, guard,
// ghi transcript). Bước `loop: input` (chat): lượt 1 = prompt đã render, lượt sau = tin nhắn người dùng (F04 R3).
import { AgentStepWithSchema, type AgentStep, type JSONSchema, type StepRunReason, stepOutputSchema } from '@aidev/contracts';
import type { AgentTurnRequest, AgentTurnResult, StepContext, StepResult, StepType } from '@aidev/kernel';
import { type StepChanges, stepChanges } from './changes.ts';
import { autoSendField, type NotesAutoSend } from './auto-send.ts';
import { type Summary, summaryBlock } from './summary.ts';
import { compactNote } from './compact.ts';
import { cutOffOf, type LeftFiles, runTurnWithRetry } from './errors.ts';
import { checkFailWhen } from './fail-when.ts';
import { sessionRequest, unfinishedBlock } from './handoff.ts';
import { memoryBlock } from './memory.ts';
import { type OpenFindings, openFindings } from './open-findings.ts';
import { checkOutput, clipIssues, outputValidator, retryRequest } from './output.ts';
import { type FirstMessageParts, systemAppendFor } from './prompt.ts';

export type AgentStepConfig = AgentStep['with'];

/** Output của lượt (F06 R7). `filesChanged`: file đổi trong worktree (chỉ profile `workspace-write`), còn lại rỗng. */
export interface AgentStepOutput {
  /** Chỉ khi bước fail vì lệnh / skill / plugin snapshot của repo (F06 R2b). */
  pluginError?: string;
  finalText: string;
  structured?: unknown;
  sdkSessionId: string;
  filesChanged: string[];
  /** Token context cuối phiên (provider báo): lần chạy sau của bước `continue_session` dùng để quyết định tiếp phiên (F06 R15). */
  contextTokens?: number;
  /** Lõi ghi khi `fail_when` đúng nhưng người đã bỏ qua mọi lỗi (F06 R18). */
  passedBy?: 'dismissed';
  /** Khoảng commit đã đưa vào prompt (`changes`, F06 R19). Không đặt tên `checkedSha`: bước `agent` không phải bước kiểm (INV-06, INV-08). */
  changes?: StepChanges['range'];
  /** Bước có trả ghi nhớ: `ok` = app được tự gửi lên trạm, còn lại là thứ đã vào prompt làm ghi nhớ phải ở lại máy (F15 R37). */
  notesAutoSend?: NotesAutoSend;
  /** Bước có trả ghi nhớ, và prompt có tiêu đề bài học của repo (F06 R21). */
  notesSawLessons?: true;
}

export const AGENT_DEFAULTS = { timeoutMin: 60, resumable: true, writes: false, maxTurns: 50 } as const;

/** Mã lỗi provider → `reason` của step run (02 §13, F06 R5). */
export function failReason(code: Exclude<AgentTurnResult, { ok: true }>['code']): StepRunReason {
  switch (code) {
    case 'auth':
      return 'provider_auth';
    case 'quota':
    case 'rate_limited':
      return 'agent_quota';
    case 'model_unavailable':
      return 'agent_model_unavailable';
    case 'max_turns':
      return 'max_turns';
    case 'budget_exceeded':
      return 'budget_exceeded';
    case 'schema':
      return 'output_invalid';
    case 'internal':
      return 'internal_error';
    default:
      return 'step_failed';
  }
}

export async function runAgentStep(ctx: StepContext<AgentStepConfig>): Promise<StepResult<AgentStepOutput>> {
  const cfg = ctx.config;
  const loop = ctx.step.loop === 'input';
  // Lượt của người dùng = có tin nhắn đang chờ (kể cả khi lượt đầu đã bị Dừng trước khi xong, F04 R5).
  const userTurn = loop && ctx.turn.input !== null;
  // `prompt_file`: lõi render nội dung file trong snapshot vào `prompt` (02 §3.10); còn `prompt_file` = snapshot thiếu file.
  if (!userTurn && cfg.prompt === undefined) return { status: 'failed', reason: 'config_error', findings: [], message: `prompt_file ${cfg.prompt_file ?? ''} không có trong snapshot` };
  const prompt = userTurn ? (ctx.turn.input ?? '') : (cfg.prompt ?? '');
  // Trạng thái worktree trước lượt (bước ghi): so với sau lượt ra `filesChanged` của chính lượt này.
  let before: Baseline | null = null;
  let changes: StepChanges | null = null;
  let summary: Summary | null = null;
  try {
    if (writes(ctx)) before = { files: await fileStates(ctx), unfinished: await unfinishedFiles(ctx) };
    if (!userTurn) [changes, summary] = [await stepChanges(ctx), await summaryBlock(ctx)];
  } catch (err) {
    return workspaceFailed(err);
  }
  const open = openFindings(ctx);
  // Lượt người dùng của chat chỉ gửi tin nhắn (kèm file của đúng tin đó, F18 R13); khối memory / feedback / ghi chú chỉ ở message đầu của bước (AC-06-23).
  const parts: FirstMessageParts | null = userTurn ? null : {
    memoryBlock: await memoryBlock(ctx),
    prompt: ctx.attachments?.prompt ?? prompt,
    ...(ctx.nothingToReview ? { nothingToReview: ctx.nothingToReview } : {}),
    ...(ctx.feedback ? { feedback: ctx.feedback } : {}),
    ...(ctx.humanFeedback ? { humanFeedback: ctx.humanFeedback } : {}),
    ...(ctx.resumeNote ? { resumeNote: ctx.resumeNote } : {}),
    ...(before?.unfinished.length ? { unfinished: unfinishedBlock(before.unfinished) } : {}),
    ...(open ? { open } : {}),
    ...(summary ? { summary: summary.block } : {}),
    ...(changes ? { changes: changes.block } : {}),
  };
  const message = await sessionRequest(ctx, parts, userTurn ? (ctx.attachments?.prompt ?? prompt) : prompt);
  // Lõi chưa lưu `message` của bước fail: lý do vào output để còn xem lại được ở `step_runs.output_json`.
  if ('error' in message) return { status: 'failed', reason: 'config_error', findings: [], message: message.error, output: { pluginError: message.error } };
  const schema = stepOutputSchema(cfg);
  const req: AgentTurnRequest = {
    role: cfg.role,
    profile: cfg.profile,
    ...message,
    systemAppend: systemAppendFor(cfg.role, cfg.profile),
    ...(cfg.effort ? { effort: cfg.effort } : {}),
    maxTurns: cfg.max_turns ?? AGENT_DEFAULTS.maxTurns,
    timeoutMin: ctx.step.timeout ?? AGENT_DEFAULTS.timeoutMin,
    continueSession: loop,
    // Chat không có nhiệm vụ cố định: để SDK tự tóm cả cuộc trò chuyện.
    ...(loop ? { userText: prompt } : { compactNote: compactNote({ task: prompt, findings: [...(ctx.feedback ?? []), ...(open?.shown ?? [])], asked: ctx.humanFeedback?.comment }, ctx.workspace) }),
    ...(ctx.attachments?.images.length ? { attachments: ctx.attachments.images } : {}),
    ...(schema ? { outputSchema: schema } : {}),
  };
  const result = schema ? await runWithSchema(ctx, req, schema, before, open) : await runPlain(ctx, req, before);
  // Chỉ lượt đã xong mới có output, nên lần lỗi giữa chừng không dời mốc của `round`.
  return withOutput(result, { ...(changes ? { changes: changes.range } : {}), ...autoSendField(ctx, parts, summary, message.slashCommand !== undefined) });
}

/** Ghi thêm vào output của lượt đã xong, kể cả lượt bị chấm chưa đạt. */
function withOutput(result: StepResult<AgentStepOutput>, more: Partial<AgentStepOutput>): StepResult<AgentStepOutput> {
  if (result.status === 'passed') return { ...result, output: { ...result.output, ...more } };
  return result.status === 'failed' && result.output ? { ...result, output: { ...result.output, ...more } } : result;
}

async function runPlain(ctx: StepContext<AgentStepConfig>, req: AgentTurnRequest, before: Baseline | null): Promise<StepResult<AgentStepOutput>> {
  const res = await runTurnWithRetry(ctx, req, leftFiles(ctx, before));
  if (!res.ok) return { status: 'failed', reason: failReason(res.code), findings: [], message: res.message };
  return passed(ctx, before, res, res.structured, null);
}

type FileStates = Readonly<Record<string, string | null>>;
/** Worktree trước lượt: trạng thái file, và việc dở của lần chạy trước (rỗng = không chạy tiếp hay không còn gì). */
interface Baseline { files: FileStates; unfinished: readonly string[] }

/** Bước ghi trên worktree (F06 R7): chỉ profile `workspace-write` khi session có worktree. */
const writes = (ctx: StepContext<AgentStepConfig>): boolean => ctx.config.profile === 'workspace-write' && ctx.workspace !== undefined;

/** Trạng thái các file đổi so với base (đường dẫn → băm nội dung); port không có băm → chỉ đường dẫn. */
async function fileStates(ctx: StepContext<AgentStepConfig>): Promise<FileStates> {
  const ws = ctx.workspace;
  if (!ws) return {};
  if (ws.fileStates) return ws.fileStates();
  return Object.fromEntries((await ws.changedFiles()).map((f) => [f, '']));
}

/**
 * File các lần chạy trước của bước này để lại khi chưa xong (F06 R7, T-06-56); lõi đã bỏ file của bước ghi khác (T-06-59).
 * Chỉ step run mở để chạy tiếp (`resume`, `retry_transient`): `goto` và lần đầu vẫn phải tự đổi file, để vòng sửa không qua
 * nhờ thay đổi của vòng trước.
 */
async function unfinishedFiles(ctx: StepContext<AgentStepConfig>): Promise<readonly string[]> {
  if (ctx.cause !== 'resume' && ctx.cause !== 'retry_transient') return [];
  return (await ctx.workspace?.pendingFiles?.()) ?? [];
}

/** File đổi TRONG lượt: có ở một phía mà không ở phía kia, hoặc băm nội dung khác (thứ tự theo đường dẫn). */
export function changedDuringTurn(before: FileStates, after: FileStates): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter((k) => !(k in before) || !(k in after) || before[k] !== after[k]).sort();
}

/** File đã đổi từ đầu bước, cho agent dự phòng rà lại (F06 R5b). Không đọc được → rỗng: `passed` đọc lại sau lượt và báo lỗi. */
const leftFiles = (ctx: StepContext<AgentStepConfig>, before: Baseline | null): LeftFiles | undefined =>
  before === null ? undefined : async () => {
    try {
      return changedDuringTurn(before.files, await fileStates(ctx));
    } catch {
      return [];
    }
  };

const workspaceFailed = (err: unknown): StepResult<AgentStepOutput> => ({
  status: 'failed', reason: 'workspace_error', findings: [],
  message: `không đọc được file đổi trong worktree: ${err instanceof Error ? err.message : String(err)}`,
});

/**
 * Lượt xong (F06 R7): profile `workspace-write` trên worktree → `filesChanged` = file đổi TRONG lượt agent của bước này
 * (so trạng thái worktree trước / sau lượt: đường dẫn + băm nội dung của file đổi so với base đã chốt), KHÔNG cộng dồn
 * so với `baseSha` — `GitGateway.commit` (T-10-09) dựng trailer `AI-Agent` từ `filesChanged` khác rỗng. Rỗng →
 * `failed: no_changes` (AC-06-09, để `on_fail.goto` xử lý), output vẫn giữ. Không đọc được worktree → `workspace_error`.
 * Chạy tiếp lần chạy dở: tính cả file lần đó để lại mà nay vẫn chưa commit, nên agent rà lại thấy đủ thì bước qua (AC-06-38).
 * Profile khác / không có worktree → `filesChanged` rỗng.
 */
async function passed(
  ctx: StepContext<AgentStepConfig>, before: Baseline | null, res: Extract<AgentTurnResult, { ok: true }>, structured: unknown, open: OpenFindings | null,
): Promise<StepResult<AgentStepOutput>> {
  let filesChanged: string[] = [];
  if (before !== null) {
    try {
      const during = changedDuringTurn(before.files, await fileStates(ctx));
      const left = before.unfinished.length ? await unfinishedFiles(ctx) : [];
      filesChanged = [...new Set([...during, ...left])].sort();
    } catch (err) {
      return workspaceFailed(err);
    }
  }
  const output: AgentStepOutput = {
    finalText: res.finalText, sdkSessionId: res.sdkSessionId, filesChanged, ...(structured !== undefined ? { structured } : {}),
    ...(res.contextTokens !== undefined ? { contextTokens: res.contextTokens } : {}),
  };
  if (before !== null && filesChanged.length === 0) {
    return { status: 'failed', reason: 'no_changes', findings: [], output, message: 'agent không đổi file nào trong worktree ở lượt này' };
  }
  const { fail_when: failWhen } = ctx.step;
  if (failWhen === undefined || !ctx.config.output_schema) return { status: 'passed', output };
  const { failed, findings } = checkFailWhen(failWhen, ctx.step.id, ctx.config.output_schema, structured, open?.refs);
  const said = { findings, output, ...(open?.unseen.length ? { unseenFindings: open.unseen } : {}) };
  return failed ? { status: 'failed', reason: 'step_failed', ...said, message: 'bước tự báo chưa đạt (fail_when)' } : { status: 'passed', ...said };
}

/**
 * Bước có `output_schema` (F06 R7): lượt lỗi `internal` = vendor từ chối schema (02 §5) → `config_error`; `schema` hoặc
 * `structured` sai / thiếu → thử lại 1 lần (resume phiên vừa xong khi biết), vẫn lỗi → `output_invalid`.
 */
async function runWithSchema(
  ctx: StepContext<AgentStepConfig>, req: AgentTurnRequest, schema: JSONSchema, before: Baseline | null, open: OpenFindings | null,
): Promise<StepResult<AgentStepOutput>> {
  const validator = outputValidator(schema);
  if (!validator) return { status: 'failed', reason: 'config_error', findings: [], message: 'output_schema ngoài tập con strict (ADR-003)' };
  let attempt = req;
  for (let i = 0; ; i++) {
    const res = await runTurnWithRetry(ctx, attempt, leftFiles(ctx, before));
    if (!res.ok && res.code !== 'schema') {
      // Bước tự chấm (`fail_when`, F06 R18) mà chưa chấm xong vì lý do bên ngoài → chạy lại chính nó, như bước `review` (F07 R3b).
      const cutOff = ctx.step.fail_when === undefined ? undefined : cutOffOf(res);
      if (cutOff) return { status: 'failed', reason: 'step_failed', findings: [], message: res.message, cutOff };
      const reason = res.code === 'internal' ? 'config_error' : failReason(res.code);
      return { status: 'failed', reason, findings: [], message: res.message };
    }
    const check = res.ok ? checkOutput(validator, res) : { ok: false as const, issues: [`(gốc): ${res.message}`] };
    if (check.ok && res.ok) return passed(ctx, before, res, check.structured, open);
    const issues = check.ok ? [] : check.issues;
    if (i >= 1 || ctx.signal.aborted) {
      return { status: 'failed', reason: 'output_invalid', findings: [], message: `structured output không khớp output_schema: ${clipIssues(issues).join('; ')}` };
    }
    attempt = retryRequest(req, issues, res.ok ? res.sdkSessionId : (attempt.resumeSessionId ?? null));
  }
}

export const agentStep: StepType<AgentStepConfig, AgentStepOutput> = {
  id: 'agent',
  parseConfig: (raw) => AgentStepWithSchema.parse(raw),
  // `recordHead` (T-10-10): agent có thể tự `git commit` trong lượt → lõi ghi `head_after`, resume so HEAD với commit đó (02 §2.5).
  defaults: { timeoutMin: AGENT_DEFAULTS.timeoutMin, resumable: AGENT_DEFAULTS.resumable, writes: AGENT_DEFAULTS.writes, recordHead: true },
  run: runAgentStep,
};
