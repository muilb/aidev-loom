// Runtime giả cho test kernel: workflow `chat` (bản test, khớp `workflows/chat.yaml`), project, resolve agent cố định.
// Thay phần của luồng B (workflow-catalog, project, resolveAgent) cho tới khi B merge.
import { WorkflowSchema, type Workflow } from '@aidev/contracts';
import type { AgentResolution, KernelRuntime, ProjectInfo } from '../../src/session/index.ts';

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
  projects?: ProjectInfo[];
  resolve?: (role: string) => AgentResolution;
}

export function stubRuntime(opts: StubOptions = {}): KernelRuntime {
  const workflows = new Map((opts.workflows ?? [CHAT_WORKFLOW, TICKET_WORKFLOW]).map((w) => [w.id, w]));
  const projects = new Map((opts.projects ?? [{ id: PROJECT_ID, name: 'web-shop', path: 'C:/repo/web-shop', readAllow: [] }]).map((p) => [p.id, p]));
  return {
    workflows: {
      get: (id) => {
        const workflow = workflows.get(id);
        return workflow ? { workflow, source: 'built-in' } : undefined;
      },
    },
    projects: { get: (id) => projects.get(id) },
    agents: {
      resolve: (role) =>
        Promise.resolve(opts.resolve ? opts.resolve(role) : { ok: true, ref: { provider: 'fake', model: 'fake-large' }, skipped: [], rest: [] }),
    },
  };
}
