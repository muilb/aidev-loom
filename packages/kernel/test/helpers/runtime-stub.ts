// Runtime giả cho test kernel: workflow `chat` (bản test, khớp `workflows/chat.yaml`), project, resolve agent cố định,
// provider giả, step type tối giản. Thay phần của luồng B (workflow-catalog, project, resolveAgent) cho tới khi B merge.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AGENT_ROLES, WorkflowSchema, type AgentProvider, type AgentRole, type GuardDef, type StepGateways, type Workflow } from '@aidev/contracts';
import type { GuardHost } from '../../src/guard/index.ts';
import { createProviderRegistry } from '../../src/provider-registry.ts';
import { stepRegistry } from '../../src/runner/index.ts';
import type { AgentResolution, KernelRuntime, ProjectInfo, ReadScopeInfo } from '../../src/session/index.ts';
import { TEST_AGENT_STEP, scriptedProvider } from './fake-agent.ts';

export const CHAT_WORKFLOW: Workflow = WorkflowSchema.parse({
  schema: 'aidev/workflow@1',
  id: 'chat',
  title: 'Chat',
  input: { request: 'required' },
  steps: [{ id: 'chat', uses: 'agent', loop: 'input', with: { role: 'assistant', profile: 'chat', prompt: '{{ session.request }}' } }],
});

export const TICKET_WORKFLOW: Workflow = WorkflowSchema.parse({
  schema: 'aidev/workflow@1',
  id: 'ticket',
  title: 'Ticket',
  input: { request: 'optional' },
  params: { ticket: { type: 'string', required: true, pattern: '^[A-Z]+-\\d+$' } },
  budget: { tokens: 50_000 },
  steps: [
    { id: 'plan', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt: 'plan {{ params.ticket }}' } },
    { id: 'answer', uses: 'agent', with: { role: 'assistant', profile: 'chat', prompt: 'x' } },
  ],
});

export const PROJECT_ID = '01JF0000000000000000000P01';

export interface StubOptions {
  workflows?: Workflow[];
  /** `readScope` / `readAllow` là giá trị hiệu lực của project (cổng `rt.readScope`); vắng `projects` = chưa nối cổng (chỉ worktree). */
  projects?: (ProjectInfo & Partial<ReadScopeInfo>)[];
  resolve?: (role: string, ctx: Parameters<KernelRuntime['agents']['resolve']>[1]) => AgentResolution;
  /** `base` của vai trò tuỳ chỉnh; vắng = chưa khai báo. */
  bases?: Record<string, AgentRole>;
  providers?: AgentProvider[];
  maxParallel?: number;
  /** `maxConcurrent` của mọi provider (02 §5); vắng = mặc định. */
  maxConcurrent?: number;
  /** `budget` của Settings (F12 R9), gọi lại mỗi lần đọc; vắng = mặc định của lõi. */
  budget?: NonNullable<KernelRuntime['settings']['budget']>;
  /** `decisions.callsPerSession` của Settings, gọi lại mỗi lần đọc; vắng = mặc định của lõi. */
  decisionCalls?: NonNullable<KernelRuntime['settings']['decisionCalls']>;
  home?: string;
  guardHost?: GuardHost;
  abortGraceMs?: number;
  stepGateways?: KernelRuntime['stepGateways'];
  /** Thay step type `agent` của test (mặc định `TEST_AGENT_STEP`). */
  agentStep?: Parameters<typeof stepRegistry>[0][number];
  /** Step type thêm (luồng Phase 2: `when`, `on_fail`, …). */
  extraSteps?: Parameters<typeof stepRegistry>[0];
  findings?: KernelRuntime['findings'];
  review?: KernelRuntime['review'];
  stepWaits?: KernelRuntime['stepWaits'];
  snapshotSources?: KernelRuntime['snapshotSources'];
  snapshotSlots?: KernelRuntime['snapshotSlots'];
  openPlugin?: KernelRuntime['openPlugin'];
  projectGate?: KernelRuntime['projectGate'];
  /** Thay cách tra workflow (vắng: chỉ `workflows`, nguồn built-in, không theo commit). */
  lookup?: KernelRuntime['workflows'];
  worktrees?: KernelRuntime['worktrees'];
  sessionGit?: KernelRuntime['sessionGit'];
  onError?: KernelRuntime['onError'];
  guardScripts?: KernelRuntime['guardScripts'];
  guardTrust?: KernelRuntime['guardTrust'];
  /** Guard cấp app khi snapshot không ghi guard; mặc định không có guard, `null` = không nối. */
  appGuards?: readonly GuardDef[] | null;
}

/** Gateway giả: gọi tới là lỗi test (bước `agent` không dùng). */
export const THROWING_GATEWAYS: StepGateways = new Proxy({} as StepGateways, {
  get: (_t, gateway) =>
    new Proxy({}, { get: (_g, method) => () => { throw new Error(`test: ${String(gateway)}.${String(method)} không được gọi`); } }),
});

export interface StubRuntime extends KernelRuntime {
  close(): void;
}

export function tempHome(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-kernel-'));
}

/** Mã nội dung giả của workflow (danh mục thật ở `service-workflow-catalog`). */
export const testHash = (w: Workflow): string => createHash('sha256').update(JSON.stringify(w)).digest('hex');

export function stubRuntime(opts: StubOptions = {}): StubRuntime {
  const workflows = new Map((opts.workflows ?? [CHAT_WORKFLOW, TICKET_WORKFLOW]).map((w) => [w.id, w]));
  const projects = new Map((opts.projects ?? [{ id: PROJECT_ID, name: 'web-shop', path: 'C:/repo/web-shop' } satisfies NonNullable<StubOptions['projects']>[number]]).map((p) => [p.id, p]));
  const providers = createProviderRegistry();
  for (const p of opts.providers ?? [scriptedProvider()]) providers.register(p);
  const closers: (() => void)[] = [];
  return {
    home: opts.home ?? tempHome(),
    executorId: 'exec-test',
    workflows: opts.lookup ?? {
      byCommit: () => false,
      get: (id) => {
        const workflow = workflows.get(id);
        return Promise.resolve(workflow ? { workflow, source: 'built-in', hash: testHash(workflow) } : undefined);
      },
    },
    projects: { get: (id) => projects.get(id) },
    ...(opts.projects ? {
      readScope: (id: string | null) => {
        const p: Partial<ReadScopeInfo> | undefined = id === null ? undefined : projects.get(id);
        return Promise.resolve({ readScope: p?.readScope ?? 'worktree' as const, readAllow: p?.readAllow ?? [] });
      },
    } : {}),
    agents: {
      resolve: (role, ctx) =>
        Promise.resolve(opts.resolve ? opts.resolve(role, ctx) : { ok: true, ref: { provider: 'fake', model: 'fake-large' }, skipped: [], rest: [] }),
      baseOf: (role) => Promise.resolve(AGENT_ROLES.find((r) => r === role) ?? opts.bases?.[role] ?? null),
    },
    providers,
    steps: stepRegistry([opts.agentStep ?? TEST_AGENT_STEP, ...(opts.extraSteps ?? [])]),
    stepGateways: opts.stepGateways ?? (() => THROWING_GATEWAYS),
    settings: {
      maxParallel: () => opts.maxParallel ?? 2,
      ...(opts.maxConcurrent !== undefined ? { maxConcurrent: () => opts.maxConcurrent ?? 2 } : {}),
      ...(opts.budget ? { budget: opts.budget } : {}),
      ...(opts.decisionCalls ? { decisionCalls: opts.decisionCalls } : {}),
      locale: () => 'vi',
      ...(opts.appGuards !== null ? { guards: () => opts.appGuards ?? [] } : {}),
    },
    onClose: (fn) => closers.push(fn),
    ...(opts.findings ? { findings: opts.findings } : {}),
    ...(opts.review ? { review: opts.review } : {}),
    ...(opts.stepWaits ? { stepWaits: opts.stepWaits } : {}),
    ...(opts.snapshotSources ? { snapshotSources: opts.snapshotSources } : {}),
    ...(opts.snapshotSlots ? { snapshotSlots: opts.snapshotSlots } : {}),
    ...(opts.openPlugin ? { openPlugin: opts.openPlugin } : {}),
    ...(opts.guardHost ? { guardHost: opts.guardHost } : {}),
    ...(opts.projectGate ? { projectGate: opts.projectGate } : {}),
    ...(opts.worktrees ? { worktrees: opts.worktrees } : {}),
    ...(opts.sessionGit ? { sessionGit: opts.sessionGit } : {}),
    ...(opts.onError ? { onError: opts.onError } : {}),
    ...(opts.guardScripts ? { guardScripts: opts.guardScripts } : {}),
    ...(opts.guardTrust ? { guardTrust: opts.guardTrust } : {}),
    ...(opts.abortGraceMs !== undefined ? { abortGraceMs: opts.abortGraceMs } : {}),
    close: () => {
      for (const fn of closers.splice(0)) fn();
    },
  };
}
