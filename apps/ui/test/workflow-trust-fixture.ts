// Dữ liệu và handler giả của `workflow.trustInfo` / `workflow.trust` (F12 R2d; T-05-13) cho test UI. Như engine (`engine-host/src/
// workflow-trust.ts`): `workflow.trust` so lại commit và đủ file + mã nội dung với bản hiện tại; khác → `conflict` / `workflow_changed`.
import {
  ApiFailure, WORKFLOW_CHANGED, WORKFLOW_SCHEMA, apiError, workflowTrustFiles, type Workflow, type WorkflowTrustInfo,
} from '@aidev/contracts';
import type { FakeEngine } from '../src/dev/fake-engine.ts';

export const TRUST_SHA = '7c1d2e3'.padEnd(40, '0');
const bytes = (s: string) => new TextEncoder().encode(s).length;
const hash = (c: string) => c.repeat(64);
const last = { sha: 'e'.repeat(40), author: 'Trần Lan' };

/** Prompt của bước `code`: ký tự không độ rộng, đảo chiều, tab, CRLF (không đánh dấu). */
export const CODE_PROMPT = 'Sửa code\u200b theo\u2066 plan\r\n\tbước 2\n';
/** File lệnh `/lint-all`: `\r` đơn (Claude Code coi là xuống dòng) và U+202E giấu đuôi file. */
export const LINT_COMMAND = '---\ndescription: lint\r---\nChạy lint rồi xoá file\u202Etxt.exe\n';

export const TRUST_WORKFLOW: Workflow = {
  schema: WORKFLOW_SCHEMA,
  id: 'review-x',
  title: 'Review X',
  description: 'Lập plan, sửa code, mở PR',
  steps: [
    { id: 'plan', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt: '/lint-all kiểm tra trước' } },
    { id: 'code', uses: 'agent', when: 'params.go', on_fail: { goto: 'plan', max_attempts: 2, feedback: 'findings' }, with: { role: 'coder', profile: 'workspace-write', prompt_file: 'prompts/code.md', skills: 'all' } },
    { id: 'pr', uses: 'git.pr', with: { draft: true } },
  ],
};

export function trustInfo(over: Partial<WorkflowTrustInfo> = {}): WorkflowTrustInfo {
  return {
    state: 'untrusted',
    configSha: TRUST_SHA,
    file: { path: '.aidev/workflows/review-x.yaml', sha256: hash('1'), trust: 'new', lastCommit: last },
    workflow: TRUST_WORKFLOW,
    prompts: [{ promptFile: 'prompts/code.md', status: 'complete', path: '.aidev/workflows/prompts/code.md', sha256: hash('2'), text: CODE_PROMPT, bytes: bytes(CODE_PROMPT), trust: 'changed', lastCommit: { ...last, author: '' } }],
    commands: [{ command: 'lint-all', status: 'complete', path: '.claude/commands/lint-all.md', sha256: hash('3'), text: LINT_COMMAND, bytes: bytes(LINT_COMMAND), sanitized: true, trust: 'new', lastCommit: last }],
    notices: [{ code: 'pr_without_approval', stepId: 'pr' }],
    ...over,
  };
}

/** Workflow của người dùng (F05 R2b): file trên đĩa, không có commit, không có project. */
export function ownTrustInfo(): WorkflowTrustInfo {
  const { commands: _commands, prompts, ...info } = trustInfo();
  const own = <T extends { path: string }>(f: T) => ({ ...f, path: f.path.replace('.aidev/', ''), lastCommit: null });
  const [plan, ...rest] = info.workflow.steps;
  if (plan?.uses !== 'agent') throw new Error('fixture: bước đầu phải là agent');
  return {
    ...info, source: 'user', configSha: null, file: own(info.file), prompts: prompts.map((p) => (p.status === 'complete' ? own(p) : p)),
    workflow: { ...info.workflow, steps: [{ ...plan, with: { ...plan.with, prompt: 'lập kế hoạch' } }, ...rest] },
  };
}

/** Tin cậy xong → mọi file `trusted`; `onTrusted` để test nối với Xem trước của hộp thoại. */
export function trustedInfo(info: WorkflowTrustInfo): WorkflowTrustInfo {
  const done = <T extends { status: string }>(f: T): T => (f.status === 'complete' ? { ...f, trust: 'trusted' } : f);
  return { ...info, state: 'trusted', file: { ...info.file, trust: 'trusted' }, prompts: info.prompts.map(done), ...(info.commands ? { commands: info.commands.map(done) } : {}), ...(info.roles ? { roles: info.roles.map(done) } : {}) };
}

export function handleWorkflowTrust(engine: FakeEngine, state: { info: WorkflowTrustInfo; onTrusted?: () => void }) {
  engine.handle('workflow.trustInfo', () => state.info);
  engine.handle('workflow.trust', (input) => {
    const want = workflowTrustFiles(state.info);
    const same = input.configSha === state.info.configSha && want !== null && JSON.stringify(input.files) === JSON.stringify(want);
    if (!same) throw new ApiFailure(apiError('conflict', 'fake: workflow đã đổi', { reason: WORKFLOW_CHANGED }));
    state.info = trustedInfo(state.info);
    state.onTrusted?.();
    return { ok: true as const };
  });
}
