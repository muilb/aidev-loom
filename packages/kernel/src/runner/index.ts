// kernel/runner — chạy workflow, step run (luồng A, docs/plans/phase1 README §4).
import type { KernelRouter } from '../services.ts';
import { sessionEngine } from './engine.ts';
import { resumeSession } from '../session/resume.ts';
import { cancelSession, cancelTurn } from './cancel.ts';
import { submitInput } from './input.ts';
import { pauseSession } from './pause.ts';
import { sessionEvents, sessionTranscript } from './queries.ts';
import { prContent } from '../session/git-view.ts';
import { requireSessionRow } from '../session/repo.ts';
import { runtimeOf } from '../session/runtime.ts';

export { ABORT_GRACE_MS, emptyDir } from './agent-gateway.ts';
export { diversityConflict, sameAgent } from './agent-fallback.ts';
export { sessionEngine } from './engine.ts';
export type { SessionEngine } from './engine.ts';
export { createRunner, realSleep, sessionReason } from './runner.ts';
export type { AbortWhy, Runner, RunnerDeps } from './runner.ts';
export { failedInFull, gotoStep } from './flow.ts';
export { ReviewConflict, runReviewWrite } from './findings.ts';
export type { FindingScope, FindingsPort, ReviewWrite } from './findings.ts';
export type { NotesAt, NotesPort } from './notes.ts';
export { PROMPT_FILE_MAX_BYTES, PROMPT_FILES_TOTAL_MAX_BYTES, SNAPSHOT_GUARDS_MAX, readSnapshot } from './snapshot.ts';
export type { ResolvedRole, Snapshot } from './snapshot.ts';
export { chatState, EMPTY_CHAT, isJudge, judgeNote, latestStepRun } from './step-runs.ts';
export type { ChatState, StepRunRow } from './step-runs.ts';
export { stepRegistry } from './step-type.ts';
export { createTurnQueue, providerTurns, type TurnQueue, type TurnWaiter } from './turn-queue.ts';
export type {
  AgentGateway, AgentTurnRequest, AgentTurnResult, PreviousRun, ArtifactStore, CheckRunner, Finding, GitGateway, HumanGateway, HumanOutcome, NothingToReview,
  StepContext, StepContextPorts, StepGatewayAt, StepGateways, StepProject, StepRegistry, StepResult, StepRunCause, StepSession,
  StepType, SessionWorkspace, WorkspaceHandle, SessionPlugin,
} from './step-type.ts';
export type { AttachmentPlace, AttachmentPort, ListedAttachment, StepAttachments, AttachmentFile } from './attachment-port.ts';
export { frameData, renderTemplate, TemplateError } from './template.ts';
export { ensureWorkspace, workspaceHandle } from './workspace.ts';
export { storeSnapshot as storeGitConfigSnapshot } from './git-config-guard.ts';
export { createGitGateway, GitGatewayError } from './git-gateway.ts';
export type { GitGatewayDeps } from './git-gateway.ts';
export type { CreatePrPortRequest, PinnedWorktree, PrMade, SessionGitPort } from './git-port.ts';
export { agentTrailers, prBody, readProvenance } from './git-provenance.ts';
export { policyCheckedSha, policyIssues, withPolicySteps, type PolicyIssues } from './policy-gate.ts';
export type { PrProvenance } from './git-provenance.ts';
export { listTurnFiles, readTurn, readTurnText, redactDeep, transcriptDir, transcriptFile } from './transcript.ts';
export type { TurnFile } from './transcript.ts';

/** Đăng ký query `session.get` / `transcript` / `events` / `prContent`, `input.submit`, `session.resume`, `session.cancelTurn`, `session.cancel`, `session.pause` và bắt đầu nhận việc (scheduler nghe bus). Chưa gắn runtime → không làm gì. */
export function registerRunnerHandlers(router: KernelRouter): void {
  const engine = sessionEngine(router);
  const rt = runtimeOf(router.services);
  if (!engine || !rt) return;
  router.handle('session.get', (input) => engine.detail(input.sessionId));
  router.handle('session.transcript', (input) => sessionTranscript(router.services, rt, input));
  router.handle('session.events', (input) => sessionEvents(router.services, input));
  router.handle('session.prContent', (input) => prContent(requireSessionRow(router.services.db, input.sessionId).prOutputJson));
  router.handle('input.submit', (input) => submitInput(engine, router.services, input));
  router.handle('session.cancelTurn', (input) => cancelTurn(engine, router.services, input.sessionId));
  router.handle('session.cancel', (input) => cancelSession(engine, router.services, input.sessionId));
  router.handle('session.pause', (input) => pauseSession(engine, router.services, rt, input));
  router.handle('session.resume', async (input) => {
    await resumeSession(router.services, input, rt);
    return { session: engine.detail(input.sessionId) };
  });
  engine.begin();
}
