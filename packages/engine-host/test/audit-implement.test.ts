// T-13-12: hồi quy F13 R1, R2 trên một lần chạy `implement` thật tới lúc tạo PR (engine, git, DB, ProcessRunner thật; agent,
// Jev và `gh` giả). Lần chạy đi qua: sửa plan, tool bị chặn, check trượt rồi sửa, gợi ý phạm vi, override policy, base tiến.
import fs from 'node:fs';
import path from 'node:path';
import {
  type AgentEvent, ApprovalDecidedPayloadSchema, ApprovalRequestedPayloadSchema, DOMAIN_EVENT_TYPES, type DomainEventType,
  domainEventPayloadSchema, EVENT_ACTOR_PATTERN, EVENT_PAYLOAD_MAX_BYTES, PolicyOverridePayloadSchema, PrCreatedPayloadSchema,
  PushedPayloadSchema, WorkspaceCreatedPayloadSchema,
} from '@aidev/contracts';
import { createFakeDecisionProvider } from '@aidev/decision-fake';
import { describe, expect, it } from 'vitest';
import { checksYaml, git, put, scenario, tool } from './check-scenario.ts';

const LONG = 'dữ liệu dài '.repeat(18_000);
const PLAN = 'bước của plan '.repeat(2_000);
/** Chuỗi riêng cho từng nguồn nội dung; không chuỗi nào được có trong `events`. */
const MARK = {
  planText: 'MOC-LOI-PLAN', codeText: 'MOC-LOI-CODE', toolInput: 'MOC-DAU-VAO-TOOL', toolResult: 'MOC-KET-QUA-TOOL',
  blockedCommand: 'MOC-LENH-BI-CHAN', fileBody: 'MOC-NOI-DUNG-FILE', checkOutput: 'MOC-DAU-RA-CHECK', request: 'MOC-YEU-CAU',
  /** Một câu của `workflows/prompts/implement.md`. */
  promptFile: 'Finish with a short summary',
} as const;

interface Row { id: number; type: string; actor: string; sessionId: string | null; payload: string }
/** `stored` = mọi file dưới `AIDEV_HOME` (transcript, log check, worktree). */
interface Run { rows: Row[]; own: Row[]; stored: string; outcome: string; turns: string[]; prompts: string }
let run: Run;

const CHECK = `import fs from 'node:fs';
console.log('${MARK.checkOutput} ' + 'x'.repeat(50000));
process.exit(fs.existsSync('ok.txt') ? 0 : 1);
`;

const codeTools: AgentEvent[] = [
  { type: 'tool_call', id: 't1', name: 'Bash', input: { command: `git push origin HEAD:${MARK.blockedCommand}` } },
  { type: 'tool_call', id: 't2', name: 'Bash', input: { command: `git log --grep=${MARK.toolInput}` } },
  { type: 'tool_result', id: 't2', ok: true, summary: `${MARK.toolResult} ${LONG}` },
];

const readTree = (dir: string): string => fs.readdirSync(dir, { withFileTypes: true, recursive: true })
  .filter((f) => f.isFile()).map((f) => fs.readFileSync(path.join(f.parentPath, f.name), 'utf8')).join('\n');

async function implement(): Promise<Run> {
  const s = await scenario({
    remote: true,
    decisionProvider: createFakeDecisionProvider({ byQuestion: { scope_drift: { p: 0.9 } } }),
    files: (root) => checksYaml({ unit: { run: tool(root, 'unit', CHECK)(), timeout: 60 } }),
    say: (t) => (t.step === 'ghi-nho' ? { text: 'không có gì đáng ghi', structured: { notes: [] } } : t.step === 'plan' ? { text: `${MARK.planText} ${PLAN}` } : { text: `${MARK.codeText} ${LONG}`, tools: t.attempt === 1 ? codeTools : [] }),
    agent: (t): Record<string, string> | undefined => {
      if (t.step !== 'code') return undefined;
      if (t.attempt === 1) return { 'a.ts': `export const a = '${MARK.fileBody}';\n` };
      return { 'ok.txt': 'ok\n', 'npm.cmd': '@exit /b 0\r\n' };
    },
  });
  await s.call('command', 'project.update', { projectId: s.projectId, settings: { decisions: { mode: 'on', shadow: false } } });
  const x = await s.create('implement', { request: `sửa a\n${MARK.request} ${'chi tiết yêu cầu '.repeat(500)}`, params: { approvePlan: true } });
  const decide = async (kind: string, decision: string, comment?: string) => {
    expect(await x.settled(), kind).toBe('waiting');
    expect(x.pending()?.kind).toBe(kind);
    await s.call('command', 'approval.decide', { approvalId: x.pending()?.id, decision, ...(comment ? { comment } : {}) });
  };
  await decide('plan', 'request_changes', 'viết lại plan cho rõ');
  await decide('plan', 'approve');
  await decide('changes', 'approve');
  // Base tiến, sửa cùng dòng: bước `pr` ghi `base_conflict`.
  put(s.repo, { 'a.ts': 'export const a = 3;\n' });
  git(s.repo, 'commit', '-q', '-am', 'người khác');
  git(s.repo, 'push', '-q', 'origin', 'main');
  await decide('policy_override', 'override', 'nhóm cần file này');
  const outcome = await x.settled();
  const rows = s.db.prepare('SELECT id, type, actor, session_id AS sessionId, payload_json AS payload FROM events ORDER BY id').all<Row>();
  return {
    rows, own: rows.filter((r) => r.sessionId === x.id), stored: readTree(s.home), outcome,
    turns: s.turns.map((t) => `${t.step}:${t.attempt}`), prompts: s.turns.map((t) => t.prompt).join('\n'),
  };
}

/** Loại chưa có trong `DomainEventPayloads` nhưng contracts có schema riêng. */
const OWN_SCHEMA: Partial<Record<string, { safeParse(v: unknown): { success: boolean; error?: unknown } }>> = {
  approval_requested: ApprovalRequestedPayloadSchema, approval_decided: ApprovalDecidedPayloadSchema, policy_override: PolicyOverridePayloadSchema,
  workspace_created: WorkspaceCreatedPayloadSchema, pushed: PushedPayloadSchema, pr_created: PrCreatedPayloadSchema,
};
/** Loại chưa có schema nào: ghim tên trường (`?` = có thể vắng). Thêm trường ở code ghi thì phải xem lại ở đây (R2). */
const KEYS: Partial<Record<string, string>> = {
  session_created: 'seq workflowId workflowHash projectId state budget',
  session_state: 'from to reason? waitingFor? cause? stepId?',
  step_started: 'stepRunId stepId attempt cause',
  step_finished: 'stepRunId stepId state reason?',
  agent_turn: 'stepRunId turn provider model ok errorCode? inputTokens outputTokens cacheReadTokens cacheWriteTokens cachePercent costUsd?',
  project_registered: 'projectId name path warnings',
};

const json = (r: Row) => JSON.parse(r.payload) as Record<string, unknown>;
const of = (type: DomainEventType) => run.own.filter((r) => r.type === type);
const list = (rows: Row[], ...keys: string[]) => rows.map((r) => keys.map((k) => String(json(r)[k])).join(' '));

/** Lỗi hình dạng payload của một event; `null` = đúng. */
function shapeIssue(r: Row): string | null {
  const schema = domainEventPayloadSchema(r.type as DomainEventType) ?? OWN_SCHEMA[r.type];
  if (schema) {
    const parsed = schema.safeParse(json(r));
    return parsed.success ? null : `${r.type}: ${String(parsed.error)}`;
  }
  const spec = KEYS[r.type]?.split(' ');
  if (!spec) return `${r.type}: chưa có schema hay danh sách trường`;
  const keys = Object.keys(json(r));
  const extra = keys.filter((k) => !spec.includes(k) && !spec.includes(`${k}?`));
  const missing = spec.filter((k) => !k.endsWith('?') && !keys.includes(k));
  return extra.length + missing.length === 0 ? null : `${r.type}: thừa [${extra.join()}], thiếu [${missing.join()}]`;
}

describe('nhật ký của một phiên implement trọn vẹn (T-13-12, F13 R1, R2)', () => {
  it('phiên đi đúng đường đã định tới lúc tạo PR, mỗi việc có event của nó', { timeout: 240_000 }, async () => {
    run = await implement();
    expect(run.outcome).toBe('succeeded');
    expect(run.turns).toEqual(['plan:1', 'plan:2', 'code:1', 'code:2', 'ghi-nho:1']);
    expect(list(of('step_started'), 'stepId', 'attempt', 'cause')).toEqual([
      'plan 1 start', 'approve-plan 1 start', 'plan 2 request_changes', 'approve-plan 2 start', 'code 1 start', 'commit 1 start', 'test 1 start',
      'code 2 goto', 'commit 2 start', 'test 2 start', 'approve 1 start', 'policy 1 start', 'pr 1 start', 'ghi-nho 1 start',
    ]);
    expect(list(of('step_finished'), 'stepId', 'state').filter((v) => !v.endsWith(' passed'))).toEqual(['approve-plan failed', 'test failed']);
    expect(of('step_finished')).toHaveLength(of('step_started').length);
    expect(list(of('loop_iteration'), 'fromStep', 'toStep', 'cause')).toEqual(['approve-plan plan request_changes', 'test code goto']);
    expect(of('agent_turn').map((r) => r.actor)).toEqual(['agent:planner', 'agent:planner', 'agent:implementer', 'agent:implementer', 'agent:assistant']);
    expect(list(of('tool_blocked'), 'tool', 'rule')).toEqual(['Bash shell']);
    expect(list(of('decision_made'), 'point', 'label')).toEqual(['approval.scope_drift yes']);
    expect(list(of('approval_decided'), 'kind', 'decision')).toEqual(['plan request_changes', 'plan approve', 'changes approve', 'policy_override override']);
    // AC-13-16 (T-13-24): mỗi lần chạy check / policy một event, trước quyết định override.
    expect(list(of('check_result'), 'stepId', 'status')).toEqual(['test failed', 'test passed']);
    expect(of('check_result').map((r) => json(r)['results'])).toMatchObject([
      [{ name: 'unit', status: 'failed', exitCode: 1 }], [{ name: 'unit', status: 'passed', exitCode: 0 }],
    ]);
    expect(list(of('policy_result'), 'stepId', 'status', 'violations', 'rules')).toEqual(['policy violations 1 executables.deny_new']);
    expect(of('policy_result')[0]?.id).toBeLessThan(of('policy_override')[0]?.id ?? 0);
    expect([...of('check_result'), ...of('policy_result')].map((r) => r.actor)).toEqual(['check', 'check', 'check']);
    // Loại event của cả DB (kể cả ngoài phiên).
    expect([...new Set(run.rows.map((r) => r.type))].sort()).toEqual([
      'agent_turn', 'approval_decided', 'approval_requested', 'base_conflict', 'check_result', 'decision_made', 'loop_iteration', 'policy_override',
      'policy_result', 'pr_created',
      'project_registered', 'pushed', 'session_created', 'session_state', 'settings_changed', 'step_finished', 'step_started', 'tool_blocked',
      'trust_granted', 'workspace_created',
    ]);
  });

  it('R1: mọi event thuộc danh sách đóng; quyết định của người ghi `user`, phần còn lại không ghi `user`', () => {
    expect(run.rows.filter((r) => !(DOMAIN_EVENT_TYPES as readonly string[]).includes(r.type))).toEqual([]);
    expect(run.rows.filter((r) => !EVENT_ACTOR_PATTERN.test(r.actor))).toEqual([]);
    expect(of('session_state').filter((r) => (r.actor === 'user') !== (json(r)['cause'] === 'approval'))).toEqual([]);
    const byUser = new Set(run.own.filter((r) => r.actor === 'user' && r.type !== 'session_state').map((r) => r.type));
    expect([...byUser].sort()).toEqual(['approval_decided', 'policy_override', 'session_created']);
    expect([...of('approval_decided'), ...of('policy_override')].map((r) => r.actor)).toEqual(Array.from({ length: 5 }, () => 'user'));
  });

  it('R1, R2: payload đúng hình dạng đã khai và không quá 8 KB', () => {
    expect(run.rows.map(shapeIssue).filter((v) => v !== null)).toEqual([]);
    expect(run.rows.filter((r) => Buffer.byteLength(r.payload, 'utf8') > EVENT_PAYLOAD_MAX_BYTES)).toEqual([]);
  });

  it('R1: `agent_turn` chỉ có số liệu; chuỗi trong payload chỉ là id, provider và model', () => {
    for (const r of of('agent_turn')) {
      const text = Object.entries(json(r)).filter(([, v]) => typeof v !== 'number' && typeof v !== 'boolean').map(([k]) => k).sort();
      expect(text).toEqual(['model', 'provider', 'stepRunId']);
      expect(json(r)).toMatchObject({ provider: 'fake', model: 'fake-large', ok: true, inputTokens: 10, outputTokens: 5 });
    }
  });

  it.each(Object.entries(MARK))('R2: nội dung `%s` không nằm trong `events` nhưng có ở nơi lưu của nó', (_source, mark) => {
    expect(run.rows.filter((r) => r.payload.includes(mark))).toEqual([]);
    // Đối chứng: nội dung có thật trong phiên (file dưới AIDEV_HOME hoặc prompt gửi agent).
    expect(run.stored.includes(mark) || run.prompts.includes(mark)).toBe(true);
  });
});
