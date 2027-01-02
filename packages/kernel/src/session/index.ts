// kernel/session — vòng đời session, state machine 02 §2.2 (luồng A, docs/plans/phase1 README §4).
import type { KernelRouter } from '../services.ts';
import { createSession } from './create.ts';
import { forkSession } from './fork.ts';
import { runtimeOf } from './runtime.ts';

export { newId } from './ids.ts';
export { reviewSteps } from './agents.ts';
export { createSession, sessionBudget } from './create.ts';
export type { SessionFork } from './create.ts';
export { forkBase, forkSession, forkSource, type ForkTarget } from './fork.ts';
export { prSessions, sessionsSince, sessionsWithPr } from './find.ts';
export { countAwaitingApproval, failedStreak, sessionsInState, tokensUsedSince } from './work.ts';
export { branchOf, nodeLinks, PR_OUTPUT_SQL, PR_RUN_DONE } from './git-view.ts';
export { type CheckRunView, readSessionProgress, type SessionProgressView } from './progress-view.ts';
export { snapshotHash } from '../runner/snapshot.ts';
export {
  failInfo, publishSession, readSessionRow, readSnapshotBrief, requireSessionRow, toDetail, toNode, ZERO_SESSION_USAGE,
} from './repo.ts';
export type { DetailExtras, Publish, SessionRow, SnapshotBrief } from './repo.ts';
export { attachRuntime, runtimeOf } from './runtime.ts';
export { pinOf, prSourceRefusal, prWorkflowRule } from './pr-start.ts';
export { currentReadScope, runsUnscoped, scopeRefusal, sessionReadScope, teamReadScope } from './read-scope.ts';
export { conflict, transition, transitionIn } from './transition.ts';
export type { TransitionOptions } from './transition.ts';
export type {
  AgentResolution, AgentResolver, ExecutedToolCall, KernelRuntime, ProjectGate, ProjectGateCheckRequest, ProjectGatePinned, ProjectGatePinRequest, ProjectInfo, ProjectLookup,
  OpenedPr, PrSourcePort, PrTarget, ReadScopeInfo, ResolveSkip, SessionBasePin, SnapshotScope, SnapshotSlot, SnapshotSlotKey,
  SnapshotSources, StepWaits, TeamConstraintsPort, WorkflowEntry, WorkflowLookup,
} from './runtime.ts';
export type { CreatedWorktree, SessionWorktreePort } from './worktree-port.ts';

/** Đăng ký handler command / query của module (README §5). Chưa gắn runtime → không đăng ký gì. */
export function registerSessionHandlers(router: KernelRouter): void {
  const rt = runtimeOf(router.services);
  if (!rt) return;
  const publish = router.publish.bind(router);
  router.handle('session.create', async (input) => ({ session: await createSession(router.services, rt, publish, input) }));
  router.handle('session.fork', async (input) => ({ session: await forkSession(router.services, rt, publish, input) }));
}
