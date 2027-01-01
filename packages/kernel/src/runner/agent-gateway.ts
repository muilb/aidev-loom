// AgentGateway (F06 §6): một lượt agent — chọn agent theo snapshot (hoặc `chat.setAgent`), đổi profile `chat`
// (F06 R9b), tiếp tục phiên SDK của chat (F04 R3), ghi transcript (INV-12) + `agent_turns` + usage của session
// (02 §5: trừ mốc phiên) trong một transaction, phát event miền của lượt.
import fs from 'node:fs';
import path from 'node:path';
import {
  TURN_NOTES, UsageAccountingError, type AttachmentRef, providerProfile, turnUsage, type AgentChoice, type AgentEvent, type AgentProvider,
  type AgentRunInput, type TranscriptEntry, type TurnUsage, type UsageBaseline, type DomainEventPayloads, redactSecrets,
} from '@aidev/contracts';
import { breachMessage } from '../budget/index.ts';
import { createDenyRules, type SessionGuards } from '@aidev/guard';
import type { KernelServices } from '../services.ts';
import { pinOf, prSourceRefusal } from '../session/pr-start.ts';
import { type Publish, requireSessionRow } from '../session/repo.ts';
import type { KernelRuntime, ProjectInfo, ReadScopeInfo } from '../session/runtime.ts';
import type { Snapshot } from './snapshot.ts';
import { type ChatState, chatState, readStepRun, writeChatState, type StepRunRow } from './step-runs.ts';
import type { AgentGateway, AgentTurnRequest, AgentTurnResult } from './step-type.ts';
import { previousRun, stepModel } from './previous.ts';
import type { ListedAttachment } from './attachment-port.ts';
import { sentItems } from './attachments.ts';
import { buildExcerpt, chatTurns, type ContextResetReason, unseenFiles, withoutUnanswered } from './excerpt.ts';
import { toolReporter } from './tool-report.ts';
import { openTranscript, redactEvent, type TranscriptWriter } from './transcript.ts';
import { partialTextStream, type PartialTextEvent, type PartialTextStream } from './partial.ts';
import { liveTurn } from './live.ts';
import { sessionPlugin, type TurnPlugin, turnPlugin, withRoleInstructions } from './turn-plugin.ts';
import { type OpenTurn, type OpenTurns, openTurns } from './open-turns.ts';
import { openedSession, recordTurn } from './turn-record.ts';
import { callUsage, sessionBaseline } from './turn-usage.ts';
import { runsUnscoped, scopeRefusal, TOOL_GUARD_MARGIN_SEC, turnGuard, turnScope } from './turn-guard.ts';
import { withTurn } from './turn-queue.ts';
import { oneSwitchAtATime, turnAgent } from './agent-fallback.ts';

export interface GatewayDeps {
  services: KernelServices;
  rt: KernelRuntime;
  publish: Publish;
  snapshot: Snapshot;
  project: ProjectInfo | null;
  sessionId: string;
  stepRun: StepRunRow;
  signal: AbortSignal;
  /** Guard script của session (02 §7.3 bước 4, T-06-23); null = session không project. */
  guards: SessionGuards | null;
  plugin?: TurnPlugin;
  /** Đính kèm nằm trong prompt đầy đủ của bước (F18 R12, R13); vắng = không có. */
  attachments?: readonly ListedAttachment[];
}

type Failed = Extract<AgentTurnResult, { ok: false }>;

function failed(code: Failed['code'], message: string, agent: AgentChoice | null, retryAfterMs?: number): Failed {
  return { ok: false, code, message, agent, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) };
}

/** Thư mục trống riêng của engine: cwd cho agent không có project (profile `none`, F06 R9b). */
export function emptyDir(home: string): string {
  const dir = path.join(home, 'empty');
  fs.mkdirSync(dir, { recursive: true });
  return realCwd(dir);
}

/**
 * cwd thật của agent (F06 R17): `realpath.native` — tên 8.3 / junction làm SDK không tìm lại được phiên khi resume.
 * Không tồn tại / không đọc được → giữ nguyên (provider báo lỗi cwd).
 */
export function realCwd(p: string): string {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
}

/** Một lượt đang chạy. */
interface TurnRun {
  req: AgentTurnRequest;
  agent: AgentChoice;
  provider: AgentProvider;
  scope: ReadScopeInfo;
  chat: ChatState | null;
  resume: ChatState['sdk'];
  /** Prompt gửi provider: prompt của bước, kèm trích đoạn khi mở phiên SDK mới giữa chat (F04 R3). */
  prompt: string;
  /** Số thứ tự, lúc mở, token và vượt trần của lượt; nằm trong sổ các lượt đang chạy tới khi lượt được ghi. */
  open: OpenTurn;
  writer: TranscriptWriter;
  /** Chữ dở của lượt (F03 R4c): chỉ đẩy lên UI, không ghi ở đâu. */
  partial: PartialTextStream;
  /** Đẩy mục transcript; `lead` = event chữ dở đi trước trong cùng đợt push. */
  push(entries: TranscriptEntry[], lead?: PartialTextEvent[]): void;
}

/**
 * Phiên SDK cho lượt chat (F04 R3, R6): tiếp tục phiên cùng provider; không có phiên dùng được mà chat đã có lượt
 * trước → phiên mới + trích đoạn 20 lượt + event `chat_context_reset {reason}`. `lostBefore` = phiên vừa mất ở lượt đó.
 */
function chatContext(
  d: GatewayDeps, req: AgentTurnRequest, chat: ChatState | null, agent: AgentChoice, turn: number, lostBefore: number | null,
): { resume: ChatState['sdk']; prompt: string; unseen?: AttachmentRef[] } {
  const resume = lostBefore === null && chat?.sdk && chat.sdk.provider === agent.provider ? chat.sdk : null;
  if (!chat || resume) return { resume, prompt: req.prompt };
  const turns = withoutUnanswered(chatTurns(d.rt.home, d.sessionId, d.stepRun.id, lostBefore ?? turn), req.userText ?? req.prompt, d.attachments?.map((a) => a.ref));
  const excerpt = buildExcerpt(turns);
  if (!excerpt) return { resume: null, prompt: req.prompt };
  const reason: ContextResetReason = lostBefore !== null ? 'sdk_session_lost' : chat.sdk ? 'provider_changed' : 'no_sdk_session';
  d.services.events.transact((emit) =>
    emit({ type: 'chat_context_reset', actor: 'system', sessionId: d.sessionId, payload: { stepRunId: d.stepRun.id, reason } }),
  );
  return { resume: null, prompt: `${excerpt}\n\n${req.prompt}`, unseen: unseenFiles(turns) };
}

/** Phiên SDK resume được (kèm mốc usage): các lượt trước của step run (F06 R7), phiên của lần chạy trước cùng bước (R15). */
type KnownSessions = Map<string, NonNullable<ChatState['sdk']>>;

function openTurn(d: GatewayDeps, turns: OpenTurns, req: AgentTurnRequest, known: KnownSessions, scope: ReadScopeInfo, lostBefore: number | null): TurnRun | Failed {
  const agent = turnAgent(d, req.role, req.continueSession);
  if (!agent) return failed('internal', `snapshot không có agent cho vai trò ${req.role}`, null);
  const provider = d.rt.providers.get(agent.provider);
  if (!provider) return failed('model_unavailable', `provider ${agent.provider} chưa đăng ký`, agent);
  const db = d.services.db;
  const row = requireSessionRow(db, d.sessionId);
  const refused = scopeRefusal(scope, provider.manifest) ?? (pinOf(row)?.fromPr ? prSourceRefusal(provider.manifest) : null);
  if (refused) return failed('model_unavailable', refused, agent);
  const spent = turns.spent();
  if (spent) return failed('budget_exceeded', breachMessage(spent), agent);
  const chat = req.continueSession ? chatState(readStepRun(db, d.stepRun.id)) : null;
  const turn = turns.next();
  const ctx = chatContext(d, req, chat, agent, turn, lostBefore);
  // Thử lại trong step run (F06 R7), tiếp phiên của lần chạy trước (R15): resume phiên đã biết cùng provider; phiên vừa mất (`lostBefore`) thì không. Không
  // resume được → phiên mới với `freshPrompt` (đủ đề bài).
  const wantsPrior = !req.continueSession && req.resumeSessionId !== undefined;
  const prior = wantsPrior && lostBefore === null && req.resumeSessionId !== undefined ? known.get(req.resumeSessionId) : undefined;
  const resume = ctx.resume ?? (prior?.provider === agent.provider ? prior : null);
  const prompt = wantsPrior && !resume ? (req.freshPrompt ?? ctx.prompt) : ctx.prompt;
  const startedAt = d.services.now();
  const writer = openTranscript(d.rt.home, d.sessionId, d.stepRun.id, turn);
  const topic = `session:${d.sessionId}` as const;
  const push = (entries: TranscriptEntry[], lead: PartialTextEvent[] = []) => d.publish(topic, [...lead, { type: 'transcript', entries }]);
  const partial = partialTextStream({ stepRunId: d.stepRun.id, turn, publish: (events) => d.publish(topic, events), onError: (err) => d.rt.onError?.(err) });
  const notes = (req.notes ?? []).slice(0, TURN_NOTES.count).map((n) => n.slice(0, TURN_NOTES.chars));
  const unscoped = runsUnscoped(scope, provider.manifest) ? { unscoped: true as const } : {};
  const opening = [writer.append({ type: 'turn', agent, ...unscoped, ...(notes.length ? { notes } : {}), ...(ctx.unseen?.length ? { unseen: ctx.unseen } : {}) }, startedAt)];
  const attached = d.attachments?.length ? { attachments: d.attachments.map((a) => a.ref) } : {};
  if (req.userText !== undefined) opening.push(writer.append({ type: 'user', text: req.userText, ...attached }, startedAt));
  push(opening);
  return { req, agent, provider, scope, chat, resume, prompt, open: turns.open(startedAt), writer, partial, push };
}

/** Lượt này có gửi đính kèm: tiếp phiên cũ của bước thì hãng đã có (F18 R16). Chat thì đính kèm là của đúng tin đang gửi. */
const sendsAttachments = (t: TurnRun): boolean => !t.resume || t.req.continueSession;

function runInput(d: GatewayDeps, t: TurnRun, signal: AbortSignal): AgentRunInput {
  const { req } = t;
  const profile = providerProfile(req.profile, d.project !== null);
  const toolGuard = turnGuard(d, t.scope, { id: t.agent.provider, readScope: t.provider.manifest.capabilities.readScope }, profile, req.outputSchema !== undefined);
  const scriptSec = toolGuard ? (d.guards?.timeoutSec() ?? 0) : 0;
  const cwd = d.project ? realCwd(d.project.path) : emptyDir(d.rt.home);
  // T-06-28: lớp rule deny của provider, cùng nguồn danh sách nhạy cảm với `toolGuard` — luôn truyền.
  const worktree = d.project?.path ?? cwd;
  const warn = (m: string): void => d.rt.onError?.(new Error(`kernel: ${m}`));
  const denyRules = createDenyRules({ worktree, aidevHome: d.rt.home, pluginDir: d.plugin?.dir, warn, ...(d.rt.guardHost ? { host: d.rt.guardHost } : {}) });
  return {
    cwd,
    prompt: t.prompt,
    ...(req.attachments?.length && sendsAttachments(t) ? { attachments: req.attachments } : {}),
    ...(req.systemAppend ? { systemAppend: req.systemAppend } : {}),
    model: t.agent.model,
    ...(req.effort ? { effort: req.effort } : {}),
    profile,
    ...(toolGuard ? { toolGuard } : {}),
    ...(scriptSec > 0 ? { toolGuardTimeoutSec: scriptSec + TOOL_GUARD_MARGIN_SEC } : {}),
    ...(t.resume ? { resumeSessionId: t.resume.sessionId } : {}),
    ...(req.outputSchema ? { outputSchema: req.outputSchema } : {}),
    persistSession: req.continueSession || req.outputSchema !== undefined || req.persistSession === true,
    limits: { maxTurns: req.maxTurns, timeoutMin: req.timeoutMin },
    denyRules, signal, onPartialText: t.partial.onPartialText,
    ...(req.compactNote ? { compactNote: req.compactNote } : {}),
    ...d.plugin?.input,
  };
}

/** Engine không chờ provider quá lâu sau khi Dừng (F06 R8, AC-04-04: lượt dừng ≤ 5 s). */
export const ABORT_GRACE_MS = 4000;

const GAVE_UP = Symbol('gave-up');

/** Promise thành `GAVE_UP` khi `signal` đã abort quá `graceMs`; `dispose` gỡ timer + listener. */
function abortDeadline(signal: AbortSignal, graceMs: number): { promise: Promise<typeof GAVE_UP>; dispose(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort = (): void => {};
  const promise = new Promise<typeof GAVE_UP>((resolve) => {
    onAbort = () => {
      timer = setTimeout(() => resolve(GAVE_UP), graceMs);
    };
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
  return {
    promise,
    dispose() {
      if (timer) clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    },
  };
}

type EmitDomain = <T extends 'tool_blocked' | 'agent_compacted'>(type: T, p: DomainEventPayloads[T]) => void;

function onEvent(d: GatewayDeps, t: TurnRun, e: AgentEvent, emitEvent: EmitDomain): void {
  t.push([t.writer.append(e, d.services.now())], t.partial.closeFor(e));
  if (e.type === 'tool_blocked') emitEvent('tool_blocked', { stepRunId: d.stepRun.id, tool: e.name, rule: e.rule, reason: redactSecrets(e.reason), ...(e.guard ? { guard: e.guard } : {}) });
  if (e.type === 'compacted') {
    emitEvent('agent_compacted', { stepRunId: d.stepRun.id, trigger: e.trigger, preTokens: e.preTokens, postTokens: e.postTokens ?? null, durationMs: e.durationMs ?? null });
  }
}

/**
 * Chạy provider, ghi transcript từng event, phát event miền `tool_blocked` / `agent_compacted`. Sau khi Dừng, provider
 * có `abortGraceMs` để kết thúc (interrupt → close → kill cây tiến trình là việc của adapter); quá hạn → engine bỏ
 * iterator, lượt kết thúc `aborted` để step dừng đúng hạn.
 */
async function stream(d: GatewayDeps, turns: OpenTurns, t: TurnRun, emitEvent: EmitDomain): Promise<AgentEvent[]> {
  const ac = new AbortController();
  const onAbort = () => ac.abort(d.signal.reason);
  if (d.signal.aborted) ac.abort(d.signal.reason);
  else d.signal.addEventListener('abort', onAbort, { once: true });
  const deadline = abortDeadline(ac.signal, d.rt.abortGraceMs ?? ABORT_GRACE_MS);
  const events: AgentEvent[] = [];
  const report = toolReporter(d);
  const it = t.provider.run(runInput(d, t, ac.signal))[Symbol.asyncIterator]();
  try {
    for (;;) {
      const r = await Promise.race([it.next(), deadline.promise]);
      if (r === GAVE_UP) {
        void it.return?.(undefined).catch(() => undefined);
        const e: AgentEvent = { type: 'error', code: 'aborted', message: 'provider không dừng kịp sau khi huỷ — engine bỏ lượt', retryable: false };
        events.push(e);
        t.push([t.writer.append(e, d.services.now())], t.partial.closeFor(e));
        break;
      }
      if (r.done) break;
      // Cửa duy nhất nhận chữ của agent: từ đây DB, event, transcript và prompt của bước sau đều nhận bản đã che (INV-12).
      const e = redactEvent(r.value);
      events.push(e);
      onEvent(d, t, e, emitEvent);
      // Chỉ để đo, không lưu: cần đường dẫn thật mà công cụ đã dùng.
      report(r.value);
      if (turns.spend(t.open, e)) ac.abort('budget');
      if (e.type === 'done' || e.type === 'error') {
        await it.return?.(undefined);
        break;
      }
    }
  } catch (err) {
    events.push(redactEvent({ type: 'error', code: 'internal', message: err instanceof Error ? err.message : String(err), retryable: false }));
  } finally {
    t.partial.finish();
    deadline.dispose();
    d.signal.removeEventListener('abort', onAbort);
  }
  return events;
}

/** Kết quả + usage của lượt (02 §5). `session_total` nhỏ hơn mốc → lỗi `internal`, giữ tổng các `call`. */
function conclude(events: AgentEvent[], baseline: UsageBaseline | undefined, agent: AgentChoice): { result: AgentTurnResult; usage: TurnUsage } {
  try {
    const usage = turnUsage(events, baseline);
    const last = events.findLast((e) => e.type === 'done' || e.type === 'error');
    if (last?.type === 'done') {
      return { usage, result: { ok: true, finalText: last.finalText, sdkSessionId: last.sdkSessionId, agent,
        ...(last.structured !== undefined ? { structured: last.structured } : {}), ...(last.contextTokens !== undefined ? { contextTokens: last.contextTokens } : {}) } };
    }
    if (last?.type === 'error') return { usage, result: { ...failed(last.code, last.message, agent, last.retryAfterMs), ...(last.died ? { died: true } : {}) } };
    return { usage, result: failed('internal', 'lượt kết thúc mà không có done / error', agent) };
  } catch (err) {
    if (!(err instanceof UsageAccountingError)) throw err;
    return { usage: callUsage(events), result: failed('internal', err.message, agent) };
  }
}

/** Ghi lượt (`turn-record.ts`) cùng mốc phiên SDK của chat trong một transaction (INV-03). */
function record(d: GatewayDeps, t: TurnRun, result: AgentTurnResult, usage: TurnUsage, events: readonly AgentEvent[]): void {
  const { services, stepRun } = d;
  services.events.transact((emit) => {
    recordTurn(services, emit, {
      sessionId: d.sessionId, stepRunId: stepRun.id, turn: t.open.turn, role: d.snapshot.agents[t.req.role]?.role ?? t.req.role, agent: t.agent, usage,
      compactions: events.filter((e) => e.type === 'compacted').length,
      sdkSessionId: result.ok ? result.sdkSessionId : (openedSession(events) ?? t.resume?.sessionId ?? null),
      transcriptPath: path.relative(d.rt.home, t.writer.file),
      startedAt: t.open.startedAt, endedAt: services.now(), errorCode: result.ok ? null : result.code,
    });
    if (t.req.continueSession && result.ok) {
      const cur = chatState(readStepRun(services.db, stepRun.id));
      writeChatState(services.db, stepRun.id, { ...cur, sdk: { provider: t.agent.provider, sessionId: result.sdkSessionId, baseline: usage.nextBaseline } });
    }
  });
}

/**
 * Phiên resume không còn (F04 R3, 02 §5): `session_not_found` (provider chỉ trả mã này khi SDK báo rõ), hoặc provider trả phiên khác. Chat: ghi `chat_context_reset` rồi dùng
 * kết quả. Bước không phải chat (thử lại `output_invalid`): lượt vừa chạy thiếu ngữ cảnh nên không dùng, chạy lại ở
 * phiên mới với `freshPrompt`.
 */
function sessionLost(d: GatewayDeps, t: TurnRun, result: AgentTurnResult): boolean {
  if (!t.resume) return false;
  if (result.ok) {
    if (!t.req.continueSession) return result.sdkSessionId !== t.resume.sessionId;
    if (result.sdkSessionId !== t.resume.sessionId) {
      d.services.events.transact((emit) =>
        emit({ type: 'chat_context_reset', actor: 'system', sessionId: d.sessionId, payload: { stepRunId: d.stepRun.id, reason: 'sdk_session_lost' } }),
      );
    }
    return false;
  }
  return result.code === 'session_not_found';
}

/** `session_not_found` không được mở phiên mới (đã mở một lần, lượt không resume, bị dừng) → như `internal` (02 §5). */
function notFoundAsInternal(r: AgentTurnResult): AgentTurnResult {
  return !r.ok && r.code === 'session_not_found' ? failed('internal', r.message, r.agent) : r;
}

export function createAgentGateway(d: GatewayDeps): AgentGateway {
  const emitEvent = <T extends 'tool_blocked' | 'agent_compacted' | 'agent_rate_limited' | 'agent_handoff' | 'attachments_sent'>(type: T, payload: DomainEventPayloads[T]) =>
    d.services.events.transact((emit) => emit({ type, actor: 'system', sessionId: d.sessionId, payload } as Parameters<typeof emit>[0]));
  const known: KnownSessions = new Map();
  let carried: string | null = null;
  const turns = openTurns(d.services, d.sessionId, d.stepRun.id);
  /** Chạy và ghi lượt đã mở; lượt rời sổ ngay khi đã ghi. */
  const finish = async (own: GatewayDeps, t: TurnRun): Promise<AgentTurnResult> => {
    const { req } = t;
    try {
      if (req.handoff) emitEvent('agent_handoff', { stepRunId: d.stepRun.id, ...req.handoff });
      if (d.attachments?.length && sendsAttachments(t)) emitEvent('attachments_sent', { stepRunId: d.stepRun.id, provider: t.agent.provider, model: t.agent.model, items: sentItems(d.attachments) });
      // Chữ dở và tin vừa mở lượt vào sổ `live` (F03 R4d): client mở lại session đọc được qua `session.transcript`.
      const events = await liveTurn(d.rt, d.sessionId, t.partial, req.userText !== undefined ? d.stepRun.id : null, () => stream(own, turns, t, emitEvent));
      const { usage, ...concluded } = conclude(events, t.resume?.baseline, t.agent);
      const { breach } = t.open;
      const result = breach && !concluded.result.ok ? failed('budget_exceeded', breachMessage(breach), t.agent) : concluded.result;
      record(d, t, result, usage, events);
      if (result.ok) known.set(result.sdkSessionId, { provider: t.agent.provider, sessionId: result.sdkSessionId, baseline: usage.nextBaseline });
      return result;
    } finally {
      turns.close(t.open);
    }
  };
  const once = async (req: AgentTurnRequest, lostBefore: number | null): Promise<{ t: TurnRun; result: AgentTurnResult; lost: boolean } | Failed> => {
    // Hàng lượt theo provider (02 §5): chờ FIFO trước khi mở lượt; huỷ khi đang chờ → `aborted`, không mở lượt.
    const agent = turnAgent(d, req.role, req.continueSession);
    const signal = req.signal ? AbortSignal.any([d.signal, req.signal]) : d.signal;
    const ran = await withTurn(d.rt, agent?.provider ?? null, d.sessionId, signal, async () => {
      const plugin = await turnPlugin(d, req, agent?.provider);
      if ('refused' in plugin) return (d.rt.onError?.(new Error(`agent: ${plugin.message}`)), failed(plugin.refused, plugin.message, agent));
      // INV-21: guard `.aidev/` chưa tin cậy → lượt không chạy; runner đổi kết quả bước thành `config_error` kèm diff.
      if (await d.guards?.prepare()) return failed('internal', 'guard trong .aidev/ chưa được tin cậy', agent);
      const t = openTurn(d, turns, req, known, await turnScope(d), lostBefore);
      if ('ok' in t) return t;
      const result = await finish({ ...d, plugin, signal }, t);
      return { t, result, lost: sessionLost(d, t, result) };
    });
    return ran ?? failed('aborted', `lượt bị huỷ khi đang chờ lượt ${agent?.provider ?? ''}`, agent);
  };
  return {
    async run(asked) {
      const req = withRoleInstructions(d.snapshot, asked);
      const first = await once(req, null);
      if ('ok' in first) return first;
      if (!first.lost || d.signal.aborted || req.signal?.aborted) return notFoundAsInternal(first.result);
      // Phiên SDK không còn: chat (F04 R3) bỏ mốc cũ, chạy lại tin này ở phiên mới kèm trích đoạn; bước khác quên phiên
      // đó và chạy lại với `freshPrompt`.
      if (req.continueSession) {
        const cur = chatState(readStepRun(d.services.db, d.stepRun.id));
        writeChatState(d.services.db, d.stepRun.id, { ...cur, sdk: null });
      } else if (req.resumeSessionId !== undefined) known.delete(req.resumeSessionId);
      const { userText: _shown, ...again } = req;
      const handoff = req.resumeSessionId === carried && carried !== null ? { fromSdkSession: carried, reason: 'session_not_found' as const } : null;
      const second = await once(handoff ? { ...again, handoff } : again, first.t.open.turn);
      if ('ok' in second) return second;
      // Mỗi lượt chỉ mở phiên mới một lần (02 §5): phiên mới cũng `session_not_found` → xử lý như `internal`.
      return notFoundAsInternal(second.result);
    },
    plugin: (command) => sessionPlugin(d.rt, d.snapshot, command),
    model: (role) => stepModel(d.rt, turnAgent(d, role, false)),
    fallback: oneSwitchAtATime(d),
    async previous(role) {
      const agent = turnAgent(d, role, false);
      if (!agent) return null;
      const prev = await previousRun(d.services.db, d.rt, d.stepRun, agent);
      if (!prev?.sameProvider) return prev;
      carried = prev.sdkSessionId;
      known.set(carried, { provider: agent.provider, sessionId: carried, baseline: sessionBaseline(d.services.db, d.stepRun, agent.provider, carried) });
      return prev;
    },
    noteRateLimited(agent, waitMs) {
      emitEvent('agent_rate_limited', { provider: agent.provider, model: agent.model, waitMs, retryAt: d.services.now() + waitMs });
    },
  };
}
