// T-05-09: contract để session chạy workflow của project (F05 AC-05-17, AC-05-18; F12 R2d; INV-21): `expectedWorkflow`, bản workflow
// và tin cậy ở Xem trước, `workflow.trustInfo` / `workflow.trust`, phần workflow của `trust_required` và `trust_granted`.
import { describe, expect, it } from 'vitest';
import {
  ApiErrorSchema, ENGINE_COMMANDS, ENGINE_QUERIES, EVENT_PAYLOAD_MAX_BYTES, SESSION_CREATE_BLOCK_REASONS, TrustDiffSchema, UntrustedCommandDiffSchema,
  WORKFLOW_CHANGED, WORKFLOW_LIMITS, WORKFLOW_PROMPT_PROBLEMS, WORKFLOW_TRUST_LIMITS, WorkflowPreviewSchema, WorkflowTrustInfoSchema,
  WorkflowTrustPathSchema, WorkflowTrustRequiredSchema, apiError, apiKind, domainEventPayloadSchema, utf8Bytes, workflowFilesHashInput,
  workflowTrustFiles, type DomainEventPayloads, type WorkflowTrustInfo,
} from '../src/index.ts';

const PID = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D4';
const SID = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D5';
const SHA = 'a'.repeat(40);
const H = 'b'.repeat(64);
const H2 = 'c'.repeat(64);
const lastCommit = { sha: SHA, author: 'Nguyễn Văn A <a@example.invalid>' };
const ok = (s: { safeParse(v: unknown): { success: boolean } } | undefined, v: unknown) => s?.safeParse(v).success;

describe('T-05-09 session.create.expectedWorkflow', () => {
  const input = ENGINE_COMMANDS['session.create'].input;
  const create = { workflowId: 'implement', projectId: PID, request: 'x' };

  it('AC-05-18 (một phần: contract): nhận {source, hash} đã xem trước; vắng vẫn hợp lệ; thiếu, thừa, sai dạng bị từ chối', () => {
    expect(ok(input, create)).toBe(true);
    expect(input.parse(create)).not.toHaveProperty('expectedWorkflow');
    expect(ok(input, { ...create, expectedWorkflow: { source: 'project', hash: H } })).toBe(true);
    expect(ok(input, { workflowId: 'chat', request: 'x', expectedWorkflow: { source: 'built-in', hash: H } })).toBe(true);
    for (const bad of [{ source: 'project' }, { hash: H }, { source: 'team', hash: H }, { source: 'project', hash: 'B'.repeat(64) }, { source: 'project', hash: `${H}b` }, { source: 'project', hash: H, configSha: SHA }]) {
      expect(ok(input, { ...create, expectedWorkflow: bad }), JSON.stringify(bad)).toBe(false);
    }
  });

  it('AC-05-18 (một phần: contract): workflow_changed là reason của conflict, không thuộc lý do chặn của validation_failed', () => {
    expect(WORKFLOW_CHANGED).toBe('workflow_changed');
    expect(ok(ApiErrorSchema, apiError('conflict', 'x', { reason: WORKFLOW_CHANGED, details: { source: 'built-in', hash: H } }))).toBe(true);
    expect(SESSION_CREATE_BLOCK_REASONS).not.toContain(WORKFLOW_CHANGED);
  });
});

describe('T-05-09 workflow.list / workflow.preview', () => {
  const budget = { tokens: 1000, turns: 10, minutes: 60 };
  const preview = { steps: [], agents: [], budget, budgetCap: budget, isolationLevel: 'A', decisions: 'off', base: null, warnings: [], teamRestrictions: null };
  const project = { source: 'project', hash: H, configSha: SHA };
  const p = (extra: object) => ok(WorkflowPreviewSchema, { ...preview, ...extra });

  it('workflow.list nhận base (remote / local), base cần projectId; input cũ vẫn hợp lệ', () => {
    const list = ENGINE_QUERIES['workflow.list'].input;
    const base = { kind: 'local', branch: 'wip/flow' };
    for (const good of [{}, { projectId: PID }, { projectId: PID, includeShadowed: true }, { projectId: PID, base }]) expect(ok(list, good)).toBe(true);
    for (const bad of [{ base }, { projectId: PID, base: { ...base, kind: 'tag' } }, { projectId: PID, base: { kind: 'local' } }, { projectId: PID, at: SHA }]) {
      expect(ok(list, bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it('INV-21 (một phần: contract): workflow và trust đi cùng nhau; workflow project luôn có trạng thái tin cậy và commit', () => {
    expect(p({})).toBe(true);
    for (const trust of ['trusted', 'untrusted']) expect(p({ workflow: project, trust })).toBe(true);
    for (const configSha of [null, SHA]) expect(p({ workflow: { source: 'built-in', hash: H, configSha }, trust: 'not_required' })).toBe(true);
    expect(p({ workflow: project })).toBe(false);
    expect(p({ trust: 'untrusted' })).toBe(false);
    expect(p({ workflow: project, trust: 'not_required' })).toBe(false);
    expect(p({ workflow: { ...project, source: 'built-in' }, trust: 'trusted' })).toBe(false);
    expect(p({ workflow: { ...project, configSha: null }, trust: 'untrusted' })).toBe(false);
    expect(p({ workflow: project, trust: 'needs_retrust' })).toBe(false);
    expect(p({ workflow: { source: 'project', hash: H }, trust: 'untrusted' })).toBe(false);
    expect(p({ workflow: { ...project, file: 'x' }, trust: 'untrusted' })).toBe(false);
  });

  it('pr_without_approval là lưu ý có bước git.pr', () => {
    expect(p({ notices: [{ code: 'pr_without_approval', stepId: 'pr' }] })).toBe(true);
    expect(p({ notices: [{ code: 'pr_without_approval' }] })).toBe(false);
    expect(p({ notices: [{ code: 'pr_without_approval', stepId: 'pr', provider: 'claude' }] })).toBe(false);
  });
});

const agent = (id: string, prompt: object) => ({ id, uses: 'agent', with: { role: 'implementer', profile: 'workspace-write', ...prompt } });
const workflow = {
  schema: 'aidev/workflow@1', id: 'fix', title: 'Sửa lỗi',
  steps: [agent('plan', { prompt: 'Lập kế hoạch' }), agent('code', { prompt_file: 'prompts/code.md' }), agent('again', { prompt_file: 'prompts/code.md' }), agent('docs', { prompt_file: 'prompts/docs.md' })],
};
const complete = (name: string, text = 'Viết code — xong', trust = 'trusted') => ({
  promptFile: `prompts/${name}`, status: 'complete', path: `.aidev/workflows/prompts/${name}`, sha256: H2, text, bytes: utf8Bytes(text), trust, lastCommit,
});
const info = {
  state: 'trusted', configSha: SHA, file: { path: '.aidev/workflows/fix.yaml', sha256: H, trust: 'trusted', lastCommit }, workflow,
  prompts: [complete('code.md'), complete('docs.md')], notices: [{ code: 'pr_without_approval', stepId: 'pr' }],
};
const withDocs = (docs: object, state = 'untrusted') => ({ ...info, state, prompts: [complete('code.md'), docs] });
const truncated = { promptFile: 'prompts/docs.md', status: 'truncated', text: 'phần đầu', bytes: WORKFLOW_TRUST_LIMITS.promptBytes + 1 };
const unreadable = { promptFile: 'prompts/docs.md', status: 'unreadable', problem: 'missing' };
const parse = (v: unknown): WorkflowTrustInfo => WorkflowTrustInfoSchema.parse(v);

describe('T-05-09 workflow.trustInfo', () => {
  it('AC-05-17 (một phần: contract): nhận project + id, base hoặc session nguồn khi fork, không cả hai', () => {
    const { input } = ENGINE_QUERIES['workflow.trustInfo'];
    const base = { kind: 'remote', branch: 'main' };
    for (const good of [{}, { base }, { forkFrom: SID }]) expect(ok(input, { projectId: PID, id: 'fix', ...good })).toBe(true);
    for (const bad of [{ base, forkFrom: SID }, { forkFrom: 'x' }, { configSha: SHA }, { source: 'project' }]) {
      expect(ok(input, { projectId: PID, id: 'fix', ...bad }), JSON.stringify(bad)).toBe(false);
    }
    expect(ok(input, { id: 'fix' })).toBe(false);
    expect(ok(input, { projectId: PID })).toBe(false);
  });

  it('AC-05-17 (một phần: contract): trả workflow đã parse, toàn văn prompt, commit, tác giả; thiếu hoặc thừa trường bị từ chối', () => {
    const output = ENGINE_QUERIES['workflow.trustInfo'].output;
    expect(ok(output, info)).toBe(true);
    for (const key of Object.keys(info)) expect(ok(output, { ...info, [key]: undefined }), key).toBe(false);
    expect(ok(output, { ...info, extra: 1 })).toBe(false);
    expect(ok(output, { ...info, file: { ...info.file, lastCommit: undefined } })).toBe(false);
    expect(ok(output, withDocs({ ...complete('docs.md'), lastCommit: undefined }, 'trusted'))).toBe(false);
    expect(ok(output, { ...info, state: 'not_required' })).toBe(false);
  });

  it('INV-21 (một phần: contract): prompt bị cắt hoặc không đọc được thì không có sha256, không dựng được danh sách để tin cậy', () => {
    expect(workflowTrustFiles(parse(info))).toHaveLength(3);
    for (const docs of [truncated, ...WORKFLOW_PROMPT_PROBLEMS.map((problem) => ({ ...unreadable, problem }))]) {
      const i = parse(withDocs(docs));
      expect(workflowTrustFiles(i)).toBeNull();
      expect(ok(WorkflowTrustInfoSchema, withDocs({ ...docs, sha256: H }))).toBe(false);
      expect(ok(WorkflowTrustInfoSchema, withDocs(docs, 'trusted'))).toBe(false);
    }
    expect(ok(WorkflowTrustInfoSchema, withDocs({ ...unreadable, problem: 'other' }))).toBe(false);
  });

  it('INV-21 (một phần: contract): complete phải đủ byte của file (đếm UTF-8); truncated chỉ dành cho file quá 64 KB', () => {
    const docs = complete('docs.md');
    expect(ok(WorkflowTrustInfoSchema, withDocs({ ...docs, text: docs.text.slice(0, 5) }, 'trusted'))).toBe(false);
    expect(ok(WorkflowTrustInfoSchema, withDocs({ ...docs, bytes: docs.text.length }, 'trusted'))).toBe(false);
    expect(ok(WorkflowTrustInfoSchema, withDocs({ ...truncated, bytes: WORKFLOW_TRUST_LIMITS.promptBytes }))).toBe(false);
    expect(ok(WorkflowTrustInfoSchema, withDocs({ ...truncated, text: 'x'.repeat(WORKFLOW_TRUST_LIMITS.promptHead) }))).toBe(true);
    expect(ok(WorkflowTrustInfoSchema, withDocs({ ...truncated, text: 'x'.repeat(WORKFLOW_TRUST_LIMITS.promptHead + 1) }))).toBe(false);
  });

  it('INV-21 (một phần: contract): trusted khi và chỉ khi file workflow và mọi prompt đều trusted', () => {
    const file = (trust: string) => ({ ...info.file, trust });
    for (const trust of ['changed', 'new']) {
      expect(ok(WorkflowTrustInfoSchema, { ...info, file: file(trust) })).toBe(false);
      expect(ok(WorkflowTrustInfoSchema, { ...info, state: 'untrusted', file: file(trust) })).toBe(true);
      expect(ok(WorkflowTrustInfoSchema, withDocs(complete('docs.md', 'x', trust), 'trusted'))).toBe(false);
      expect(ok(WorkflowTrustInfoSchema, withDocs(complete('docs.md', 'x', trust)))).toBe(true);
    }
    expect(ok(WorkflowTrustInfoSchema, { ...info, state: 'untrusted' })).toBe(false);
  });

  it('INV-21 (một phần: contract): prompts phủ đúng mọi prompt_file của workflow, mỗi file một mục', () => {
    const [code, docs] = info.prompts;
    for (const prompts of [[code], [code, code], [code, docs, docs], [code, docs, complete('la.md')], [code, complete('la.md')], []]) {
      expect(ok(WorkflowTrustInfoSchema, { ...info, prompts })).toBe(false);
    }
    const inline = { ...workflow, steps: workflow.steps.slice(0, 1) };
    expect(ok(WorkflowTrustInfoSchema, { ...info, workflow: inline, prompts: [] })).toBe(true);
  });

  it('INV-11: prompt ≤ 64 KB mỗi file, ≤ 256 KB cả workflow; vừa trần thì nhận', () => {
    const max = 'x'.repeat(WORKFLOW_TRUST_LIMITS.promptBytes);
    const names = ['a', 'b', 'c', 'd', 'e'];
    const many = (n: string[]) => ({ ...workflow, steps: n.map((x) => agent(x, { prompt_file: `prompts/${x}` })) });
    const big = (n: string[]) => ({ ...info, workflow: many(n), prompts: n.map((x) => complete(x, max)) });
    expect(ok(WorkflowTrustInfoSchema, big(names.slice(0, 4)))).toBe(true);
    expect(ok(WorkflowTrustInfoSchema, big(names))).toBe(false);
    expect(ok(WorkflowTrustInfoSchema, withDocs(complete('docs.md', `${max}x`), 'trusted'))).toBe(false);
  });

  it('đường dẫn chỉ nằm dưới .aidev/workflows/, không .., không dấu \\, không ký tự điều khiển hay ký tự ẩn', () => {
    for (const good of ['a.yaml', 'prompts/viết code.md', '.ẩn/a.md', '..a.md', 'a..b.md']) expect(ok(WorkflowTrustPathSchema, `.aidev/workflows/${good}`), good).toBe(true);
    for (const bad of ['', '../x', 'a/../b', '.', './a', 'a//b', 'a/', 'a\\b', 'a\nb', 'a\u202eb', 'a\u200bb', '/a', 'x'.repeat(WORKFLOW_TRUST_LIMITS.path)]) {
      expect(ok(WorkflowTrustPathSchema, `.aidev/workflows/${bad}`), JSON.stringify(bad)).toBe(false);
    }
    for (const bad of ['a.yaml', '.aidev/checks.yaml', 'x/.aidev/workflows/a.yaml', '.aidev/workflows', 'Xaidev/workflows/a.yaml']) expect(ok(WorkflowTrustPathSchema, bad), bad).toBe(false);
  });
});

describe('T-05-09 workflow.trust', () => {
  const { input, output } = ENGINE_COMMANDS['workflow.trust'];
  const files = workflowTrustFiles(parse(info)) ?? [];
  const trust = { projectId: PID, id: 'fix', configSha: SHA, files };

  it('INV-21, AC-05-17 (một phần: contract): gửi lại commit và đủ file kèm sha256 đã hiện', () => {
    expect(files).toEqual([
      { kind: 'workflow', path: '.aidev/workflows/fix.yaml', sha256: H },
      { kind: 'prompt', path: '.aidev/workflows/prompts/code.md', sha256: H2 },
      { kind: 'prompt', path: '.aidev/workflows/prompts/docs.md', sha256: H2 },
    ]);
    for (const at of [{}, { base: { kind: 'local', branch: 'wip' } }, { forkFrom: SID }]) expect(ok(input, { ...trust, ...at })).toBe(true);
    expect(ok(output, { ok: true })).toBe(true);
    for (const key of Object.keys(trust)) expect(ok(input, { ...trust, [key]: undefined }), key).toBe(false);
    expect(ok(input, { ...trust, configSha: null })).toBe(false);
    expect(ok(input, { ...trust, force: true })).toBe(false);
    expect(ok(input, { ...trust, base: { kind: 'local', branch: 'wip' }, forkFrom: SID })).toBe(false);
  });

  it('INV-21 (một phần: contract): đúng một file workflow, không trùng, mỗi file có sha256, tối đa 31 file', () => {
    const [wf, code] = files;
    const prompt = (i: number) => ({ kind: 'prompt', path: `.aidev/workflows/p${i}.md`, sha256: H });
    const n = (k: number) => [wf, ...Array.from({ length: k }, (_, i) => prompt(i))];
    expect(ok(input, { ...trust, files: n(WORKFLOW_LIMITS.maxSteps) })).toBe(true);
    for (const bad of [n(WORKFLOW_LIMITS.maxSteps + 1), [], [code], [wf, { ...wf, path: '.aidev/workflows/b.yaml' }], [wf, code, code], [wf, { ...code, sha256: H }, code], [{ ...wf, sha256: undefined }], [wf, { ...code, text: 'x' }], [wf, { ...code, path: '../x' }]]) {
      expect(ok(input, { ...trust, files: bad }), JSON.stringify(bad).slice(0, 200)).toBe(false);
    }
  });

  it('hai cách viết prompt_file trỏ cùng một file chỉ gửi một lần', () => {
    const twice = { ...info, workflow: { ...workflow, steps: [agent('a', { prompt_file: 'prompts/code.md' }), agent('b', { prompt_file: 'prompts\\code.md' })] }, prompts: [complete('code.md'), { ...complete('code.md'), promptFile: 'prompts\\code.md' }] };
    const list = workflowTrustFiles(parse(twice));
    expect(list).toHaveLength(2);
    expect(ok(input, { ...trust, files: list })).toBe(true);
  });

  it('INV-10 (một phần: contract): workflow.trust là command như project.trust, workflow.trustInfo là query', () => {
    expect([apiKind('workflow.trust'), apiKind('project.trust'), apiKind('workflow.trustInfo')]).toEqual(['command', 'command', 'query']);
  });
});

describe('T-05-09 trust_required và trust_granted', () => {
  const diff = { projectId: PID, added: [], changed: [], removed: [] };
  const part = { id: 'fix', configSha: SHA, files: [{ kind: 'prompt', path: '.aidev/workflows/prompts/code.md', reason: 'changed' }] };

  it('INV-21, AC-05-17 (một phần: contract): lỗi trust_required mang file workflow chưa tin cậy; không có phần này vẫn hợp lệ', () => {
    const err = (trust: object) => ok(ApiErrorSchema, { code: 'trust_required', message: 'x', trust });
    expect(err(diff)).toBe(true);
    expect(err({ ...diff, workflow: part })).toBe(true);
    const [f] = part.files;
    expect(err({ ...diff, workflow: { ...part, files: [{ ...f, path: '../ngoài', reason: 'unreadable' }] } })).toBe(true);
    for (const bad of [{ ...part, files: [] }, { ...part, files: [{ ...f, reason: 'other' }] }, { ...part, files: [{ ...f, path: '' }] }, { ...part, configSha: null }, { ...part, x: 1 }, { id: 'fix', files: part.files }]) {
      expect(err({ ...diff, workflow: bad }), JSON.stringify(bad)).toBe(false);
    }
    const full = (k: number) => ({ ...part, files: Array.from({ length: k }, () => f) });
    expect(ok(WorkflowTrustRequiredSchema, full(WORKFLOW_TRUST_LIMITS.files))).toBe(true);
    expect(ok(WorkflowTrustRequiredSchema, full(WORKFLOW_TRUST_LIMITS.files + 1))).toBe(false);
  });

  it('event trust_required và lỗi untrusted_command chỉ nói về lệnh', () => {
    expect(ok(TrustDiffSchema, diff)).toBe(true);
    expect(ok(domainEventPayloadSchema('trust_required'), diff)).toBe(true);
    expect(ok(domainEventPayloadSchema('trust_required'), { ...diff, workflow: part })).toBe(false);
    const cmd = { kind: 'check.run', name: 'test', run: 'pnpm test', file: '.aidev/checks.yaml' };
    expect(ok(UntrustedCommandDiffSchema, { ...diff, added: [cmd], workflow: part })).toBe(false);
  });

  it('AC-05-17 (một phần: contract): trust_granted có đúng một phần, lệnh hoặc workflow; event đã ghi trước đây vẫn hợp lệ', () => {
    const granted = domainEventPayloadSchema('trust_granted');
    const wf = { id: 'fix', file: '.aidev/workflows/fix.yaml', hash: H, prompts: 2, filesHash: H2 };
    const event: DomainEventPayloads['trust_granted'] = { projectId: PID, configSha: SHA, workflow: wf };
    expect(ok(granted, event)).toBe(true);
    for (const configSha of [SHA, null]) expect(ok(granted, { projectId: PID, commandsHash: H, configSha })).toBe(true);
    for (const bad of [{ projectId: PID, configSha: SHA }, { ...event, commandsHash: H }, { ...event, configSha: null }, { ...event, workflow: { ...wf, prompts: WORKFLOW_LIMITS.maxSteps + 1 } }, { ...event, workflow: { ...wf, files: [] } }]) {
      expect(ok(granted, bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it('F13 R2: trust_granted của workflow dài nhất vẫn dưới 8 KB', () => {
    const file = `.aidev/workflows/${'ệ'.repeat(WORKFLOW_TRUST_LIMITS.path - 17)}`;
    const event = { projectId: PID, configSha: 'a'.repeat(64), workflow: { id: 'f'.repeat(40), file, hash: H, prompts: 30, filesHash: H } };
    expect(ok(domainEventPayloadSchema('trust_granted'), event)).toBe(true);
    expect(utf8Bytes(JSON.stringify(event))).toBeLessThan(EVENT_PAYLOAD_MAX_BYTES);
  });

  it('workflowFilesHashInput không phụ thuộc thứ tự, đổi khi bất kỳ trường nào đổi', () => {
    const files = workflowTrustFiles(parse(info)) ?? [];
    const base = workflowFilesHashInput(files);
    expect(workflowFilesHashInput([...files].reverse())).toBe(base);
    const [first, ...rest] = files;
    if (!first) throw new Error('thiếu file');
    for (const change of [{ sha256: H2 }, { kind: 'prompt' as const }, { path: '.aidev/workflows/khac.yaml' }]) expect(workflowFilesHashInput([{ ...first, ...change }, ...rest])).not.toBe(base);
    expect(workflowFilesHashInput(rest)).not.toBe(base);
  });
});
