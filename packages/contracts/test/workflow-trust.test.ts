// T-05-09: contract để session chạy workflow của project (F05 AC-05-17, AC-05-18; F12 R2d; INV-21): `expectedWorkflow`, bản workflow
// và tin cậy ở Xem trước, `workflow.trustInfo` / `workflow.trust`, phần workflow của `trust_required` và `trust_granted`.
import { describe, expect, it } from 'vitest';
import {
  ApiErrorSchema, ENGINE_COMMANDS, ENGINE_QUERIES, EVENT_PAYLOAD_MAX_BYTES, SESSION_CREATE_BLOCK_REASONS, TrustDiffSchema, UntrustedCommandDiffSchema,
  CommandTrustPathSchema, UserWorkflowPathSchema, WORKFLOW_CHANGED, WORKFLOW_COMMAND_PROBLEMS, WORKFLOW_LIMITS, WORKFLOW_PROMPT_PROBLEMS, WORKFLOW_TRUST_LIMITS, WorkflowPreviewSchema, WorkflowTrustInfoSchema,
  WorkflowTrustFileSchema, WorkflowTrustPathSchema, WorkflowTrustRequiredSchema, apiError, apiKind, domainEventPayloadSchema, utf8Bytes, workflowFilesHashInput,
  slashCommandOf, workflowSlashCalls, workflowTrustFiles, type DomainEventPayloads, type WorkflowTrustInfo,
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
    for (const configSha of [null, SHA]) {
      const user = { source: 'user', hash: H, configSha };
      for (const trust of ['trusted', 'untrusted']) expect(p({ workflow: user, trust })).toBe(true);
      expect(p({ workflow: user, trust: 'not_required' })).toBe(false);
    }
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

  it('INV-21 (một phần: contract): đúng một file workflow, không trùng, mỗi file có sha256, tối đa 30 prompt', () => {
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

  it('T-12-77 (một phần: contract): event trust_required, base_conflict nhận `omitted` khi danh sách bị rút gọn, bản cũ không có vẫn đọc được; lỗi API thì không', () => {
    const event = domainEventPayloadSchema('trust_required');
    const omitted = 15;
    expect(ok(event, diff)).toBe(true);
    expect(ok(event, { ...diff, omitted })).toBe(true);
    // Có `omitted` nghĩa là đã bỏ ít nhất một mục.
    expect(ok(event, { ...diff, omitted: 0 })).toBe(false);
    const conflict = domainEventPayloadSchema('base_conflict');
    expect(ok(conflict, { aheadBy: 1, files: ['a.ts'] })).toBe(true);
    expect(ok(conflict, { aheadBy: 1, files: ['a.ts'], omitted })).toBe(true);
    expect(ok(ApiErrorSchema, { code: 'trust_required', message: 'x', trust: diff })).toBe(true);
    expect(ok(ApiErrorSchema, { code: 'trust_required', message: 'x', trust: { ...diff, omitted } })).toBe(false);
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
    expect(ok(granted, { ...event, workflow: { ...wf, file: 'workflows/fix.yaml', commands: 1 } })).toBe(true);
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

describe('T-05-14 lệnh của repo mà prompt gọi trực tiếp', () => {
  const CMD = '.claude/commands/';
  const text = 'Kiểm bảo mật $ARGUMENTS';
  const command = (token: string, file = `${token.replaceAll(':', '/')}.md`, trust = 'trusted') => ({
    command: token, status: 'complete', path: `${CMD}${file}`, sha256: H, text, bytes: utf8Bytes(text), sanitized: false, trust, lastCommit,
  });
  /** `code.md` bắt đầu bằng `/review:ts`; bước đầu gọi `/scan`. */
  const calling = (commands: unknown[] | undefined, state = 'trusted', prompt = '/scan {{params.module}}') => ({
    ...info, state, workflow: { ...workflow, steps: [agent('scan', { prompt }), ...workflow.steps.slice(1)] },
    prompts: [complete('code.md', '\n/review:ts src'), complete('docs.md')], ...(commands ? { commands } : {}),
  });
  const both = [command('scan'), command('review:ts')];
  const valid = (v: unknown) => ok(WorkflowTrustInfoSchema, v);

  it('slashCommandOf: xét chữ gốc; đường dẫn không phải lệnh; tên có template là dynamic', () => {
    const cases: [string, [string, boolean] | null][] = [
      ['/scan', ['scan', false]], ['  \n/scan x', ['scan', false]], ['\ufeff/scan', ['scan', false]], ['/a:b x', ['a:b', false]], ['/repo:scan\tx', ['repo:scan', false]], ['/scan\nx', ['scan', false]],
      ['/scan {{params.x}}', ['scan', false]], ['/{{params.x}}', ['{{params.x}}', true]], ['/{{ params.x }} a', ['{{', true]], ['/scan-{{params.x}}', ['scan-{{params.x}}', true]], ['/{{params.x}}/b', ['{{params.x}}', true]],
      ['/etc/hosts là gì', null], ['/scan/', null], ['/', null], ['/ scan', null], ['//scan', null], ['chạy /scan', null], ['{{params.x}}', null], ['{{params.x}}/scan', null], ['', null], ['/a/{{params.x}}', null],
    ];
    for (const [prompt, want] of cases) expect(slashCommandOf(prompt), JSON.stringify(prompt)).toEqual(want && { token: want[0], dynamic: want[1] });
  });

  it('workflowSlashCalls: cả prompt lẫn nội dung prompt_file, mỗi cách viết một mục; prompt chưa đọc được thì bỏ qua', () => {
    const w = parse(calling(both)).workflow;
    expect(workflowSlashCalls(w, (f) => (f === 'prompts/code.md' ? ' /review:ts' : 'x')).map((c) => c.token)).toEqual(['scan', 'review:ts']);
    expect(workflowSlashCalls(w, () => '/scan y').map((c) => c.token)).toEqual(['scan']);
    expect(workflowSlashCalls(w, () => undefined).map((c) => c.token)).toEqual(['scan']);
  });

  it('INV-21, AC-05-20 (một phần: contract): mọi lệnh prompt gọi đều phải có mặt, đúng một mục, không thừa; thiếu cả trường cũng bị từ chối', () => {
    expect(valid(calling(both))).toBe(true);
    const [scan, review] = both;
    for (const bad of [undefined, [], [scan], [scan, scan], [scan, command('khac')], [...both, command('khac')], [...both, review]]) expect(valid(calling(bad)), JSON.stringify(bad?.map((c) => c?.command))).toBe(false);
    // Không gọi lệnh nào: vắng (như trước T-05-14) hoặc rỗng.
    expect(valid(info)).toBe(true);
    expect(valid({ ...info, commands: [] })).toBe(true);
    expect(valid({ ...info, commands: [command('scan')] })).toBe(false);
    // Prompt không hiện đủ thì chưa biết nó gọi gì.
    expect(valid({ ...calling([scan], 'untrusted'), prompts: [{ ...unreadable, promptFile: 'prompts/code.md' }, complete('docs.md')] })).toBe(true);
  });

  it('INV-21 (một phần: contract): lệnh chưa tin cậy, không đọc được hay tên có template thì workflow chưa tin cậy và không dựng được danh sách', () => {
    for (const trust of ['new', 'changed']) {
      const list = [command('scan', 'scan.md', trust), both[1]];
      expect([valid(calling(list)), valid(calling(list, 'untrusted'))]).toEqual([false, true]);
    }
    const bad = [
      { command: 'scan', status: 'truncated', text: 'đầu', bytes: WORKFLOW_TRUST_LIMITS.promptBytes + 1 },
      ...WORKFLOW_COMMAND_PROBLEMS.filter((p) => p !== 'dynamic_name').map((problem) => ({ command: 'scan', status: 'unreadable', problem })),
    ];
    for (const c of bad) {
      const i = calling([c, both[1]], 'untrusted');
      expect(workflowTrustFiles(parse(i)), JSON.stringify(c)).toBeNull();
      expect(valid({ ...i, state: 'trusted' })).toBe(false);
      expect(valid(calling([{ ...c, sha256: H }, both[1]], 'untrusted'))).toBe(false);
    }
    const dynamic = { command: '{{params.x}}', status: 'unreadable', problem: 'dynamic_name' };
    const at = (c: object, state = 'untrusted') => calling([c, both[1]], state, '/{{params.x}} a');
    expect(workflowTrustFiles(parse(at(dynamic)))).toBeNull();
    expect(valid(at({ ...dynamic, problem: 'missing' }))).toBe(false);
    expect(valid(at({ ...command('scan'), command: '{{params.x}}' }, 'trusted'))).toBe(false);
    expect(valid(calling([{ ...dynamic, command: 'scan' }, both[1]], 'untrusted'))).toBe(false);
  });

  it('chữ hiện ra là bản đã làm sạch, đủ byte; trần 256 KB tính chung prompt và file lệnh', () => {
    const one = (c: object) => valid(calling([{ ...both[0], ...c }, both[1]]));
    expect(one({ sanitized: true })).toBe(true);
    for (const c of [{ sanitized: undefined }, { bytes: 1 }, { text: 'x' }, { path: '.claude/commands/scan' }, { path: '.aidev/workflows/scan.md' }]) expect(one(c), JSON.stringify(c)).toBe(false);
    const max = 'x'.repeat(WORKFLOW_TRUST_LIMITS.promptBytes);
    const names = ['a', 'b', 'c'];
    const big = (extra: string) => ({
      ...info, workflow: { ...workflow, steps: [agent('scan', { prompt: '/scan' }), ...names.map((x) => agent(x, { prompt_file: `prompts/${x}` }))] },
      prompts: names.map((x) => complete(x, max)), commands: [{ ...command('scan'), text: max.slice(extra.length) + extra, bytes: max.length }],
    });
    expect(valid(big(''))).toBe(true);
    expect(valid({ ...big(''), prompts: [...names.map((x) => complete(x, max)), complete('d', 'x')], workflow: { ...big('').workflow, steps: [...big('').workflow.steps, agent('d', { prompt_file: 'prompts/d' })] } })).toBe(false);
  });

  it('INV-21 (một phần: contract): file lệnh vào danh sách gửi lại, một lần mỗi file; đường dẫn phải đúng loại', () => {
    const list = workflowTrustFiles(parse(calling([command('scan'), command('review:ts')])));
    expect(list?.slice(-2)).toEqual([{ kind: 'command', path: `${CMD}scan.md`, sha256: H }, { kind: 'command', path: `${CMD}review/ts.md`, sha256: H }]);
    const { input } = ENGINE_COMMANDS['workflow.trust'];
    expect(ok(input, { projectId: PID, id: 'fix', configSha: SHA, files: list })).toBe(true);
    const twice = calling([command('scan'), command('repo:scan', 'scan.md')]);
    twice.prompts = [complete('code.md', '/repo:scan'), complete('docs.md')];
    expect(workflowTrustFiles(parse(twice))?.filter((f) => f.kind === 'command')).toHaveLength(1);
    const [wf] = workflowTrustFiles(parse(info)) ?? [];
    const cmds = (n: number) => [wf, ...Array.from({ length: n }, (_, i) => ({ kind: 'command', path: `${CMD}c${i}.md`, sha256: H }))];
    expect([30, 31].map((n) => ok(input, { projectId: PID, id: 'fix', configSha: SHA, files: cmds(n) }))).toEqual([true, false]);
    // Mỗi bước tối đa một prompt_file và một file lệnh.
    const prompts = Array.from({ length: 30 }, (_, i) => ({ kind: 'prompt', path: `.aidev/workflows/p${i}.md`, sha256: H }));
    expect(ok(input, { projectId: PID, id: 'fix', configSha: SHA, files: [...cmds(30), ...prompts] })).toBe(true);
    const file = (kind: string, path: string) => ok(WorkflowTrustFileSchema, { kind, path, sha256: H });
    expect([file('command', `${CMD}a.md`), file('command', '.aidev/workflows/a.md'), file('prompt', `${CMD}a.md`), file('workflow', `${CMD}a.md`), file('skill', `${CMD}a.md`)]).toEqual([true, false, false, false, false]);
  });

  it('đường dẫn file lệnh: chỉ `.md` dưới `.claude/commands/`; phần khác của `.claude/` không qua; luật cho workflow không nới', () => {
    for (const good of ['a.md', 'a/b.md', 'kiểm tra.md', 'x/SKILL.md', '..a.md']) expect(ok(CommandTrustPathSchema, CMD + good), good).toBe(true);
    for (const bad of ['', '.md', 'a', 'a.MD', 'a.md/', 'a.md/b', 'a/.md', '../a.md', 'a/../b.md', './a.md', 'a//b.md', 'a\\b.md', 'a\nb.md', 'a\u202eb.md', 'a\u200bb.md', 'a.md\n', `${'x'.repeat(WORKFLOW_TRUST_LIMITS.path)}.md`]) {
      expect(ok(CommandTrustPathSchema, CMD + bad), JSON.stringify(bad)).toBe(false);
    }
    for (const bad of ['.claude/skills/a/SKILL.md', '.claude/settings.json', '.claude/agents/a.md', '.claude/a.md', 'x/.claude/commands/a.md', '.Claude/commands/a.md', 'Xclaude/commands/a.md', 'CLAUDE.md']) expect(ok(CommandTrustPathSchema, bad), bad).toBe(false);
    expect(ok(WorkflowTrustPathSchema, `${CMD}a.md`)).toBe(false);
  });

  it('trust_required nhận file lệnh; trust_granted ghi số file lệnh, event và filesHash cũ giữ nguyên', () => {
    const need = (f: object) => ok(WorkflowTrustRequiredSchema, { id: 'fix', configSha: SHA, files: [f] });
    expect(need({ kind: 'command', path: `${CMD}scan.md`, reason: 'new' })).toBe(true);
    expect(need({ kind: 'command', path: '{{params.x}}', reason: 'unreadable' })).toBe(true);
    const granted = domainEventPayloadSchema('trust_granted');
    const event = (extra: object) => ({ projectId: PID, configSha: SHA, workflow: { id: 'fix', file: '.aidev/workflows/fix.yaml', hash: H, prompts: 2, filesHash: H, ...extra } });
    expect([{}, { commands: 0 }, { commands: 30 }, { commands: 31 }, { commands: -1 }].map((x) => ok(granted, event(x)))).toEqual([true, true, true, false, false]);
    expect(workflowFilesHashInput(workflowTrustFiles(parse(info)) ?? [])).toBe(JSON.stringify([
      `prompt\n.aidev/workflows/prompts/code.md\n${H2}`, `prompt\n.aidev/workflows/prompts/docs.md\n${H2}`, `workflow\n.aidev/workflows/fix.yaml\n${H}`,
    ]));
  });
});

describe('T-12-66 file hướng dẫn của vai trò (F12 R6d)', () => {
  const path = '.aidev/roles/db.md';
  const role = { role: 'db', instructions: 'roles/db.md', status: 'complete', path, sha256: H, text: 'chữ', bytes: utf8Bytes('chữ'), trust: 'new', lastCommit };
  const using = (roles: unknown[], role = 'db') => ({ ...info, workflow: { ...info.workflow, steps: [...info.workflow.steps, { id: 'db', uses: 'agent', with: { role, profile: 'read-only', prompt: 'xem' } }] }, state: 'untrusted', roles });
  const valid = (v: unknown) => ok(WorkflowTrustInfoSchema, v);

  it('AC-12-48 (một phần: contract): chỉ vai trò workflow có dùng, mỗi vai trò một mục, có commit; chưa tin cậy thì cả màn chưa tin cậy; vào danh sách gửi lại', () => {
    expect(valid(using([role]))).toBe(true);
    expect(valid({ ...using([role]), state: 'trusted' })).toBe(false);
    for (const bad of [using([role, role]), using([role], 'khac'), using([{ ...role, lastCommit: null }]), using([{ ...role, path: '.aidev/workflows/db.md' }]), using([{ ...role, bytes: 1 }])]) expect(valid(bad)).toBe(false);
    const list = workflowTrustFiles(parse(using([role])));
    expect(list?.at(-1)).toEqual({ kind: 'role', path, sha256: H });
    expect(ok(ENGINE_COMMANDS['workflow.trust'].input, { projectId: PID, id: 'fix', configSha: SHA, files: list })).toBe(true);
    expect(workflowTrustFiles(parse(using([{ role: 'db', instructions: 'roles/db.md', status: 'unreadable', problem: 'missing' }])))).toBeNull();
  });

  it('INV-21 (một phần: contract): đường dẫn phải đúng loại', () => {
    const file = (kind: string, p: string) => ok(WorkflowTrustFileSchema, { kind, path: p, sha256: H });
    expect([file('role', path), file('prompt', path), file('role', '.aidev/workflows/a.md'), file('role', '.aidev/roles/a.txt'), file('role', '.aidev/roles/../a.md')]).toEqual([true, false, false, false, false]);
  });
});

describe('T-05-25 xác nhận workflow của người dùng sửa ngoài app (F05 R2b)', () => {
  const view = ENGINE_QUERIES['workflow.trustInfo'];
  const { input: trustInput } = ENGINE_COMMANDS['workflow.trust'];
  const prompt = (name: string) => ({ ...complete(name), path: `workflows/prompts/${name}`, lastCommit: null });
  const user = { ...info, source: 'user', configSha: null, file: { ...info.file, path: 'workflows/fix.yaml', lastCommit: null }, prompts: [prompt('code.md'), prompt('docs.md')] };
  const files = workflowTrustFiles(parse(user)) ?? [];
  const accept = { source: 'user', id: 'fix', configSha: null, files };

  it('F05 R2b (một phần: contract): trustInfo không cần project; base và fork vẫn cần', () => {
    for (const good of [{}, { projectId: PID }, { projectId: PID, base: { kind: 'local', branch: 'wip' } }]) expect(ok(view.input, { source: 'user', id: 'fix', ...good })).toBe(true);
    for (const bad of [{ base: { kind: 'local', branch: 'wip' } }, { forkFrom: SID }]) expect(ok(view.input, { source: 'user', id: 'fix', ...bad })).toBe(false);
  });

  it('F05 R2b (một phần: contract): file của người dùng không có commit; không lẫn file hay commit của hai nguồn', () => {
    expect(ok(view.output, user)).toBe(true);
    expect(ok(view.output, { ...user, configSha: SHA })).toBe(true);
    for (const bad of [
      { ...info, configSha: null }, { ...info, source: 'user' }, { ...user, source: undefined }, { ...user, configSha: SHA, source: undefined },
      { ...info, file: { ...info.file, lastCommit: null } }, { ...user, file: { ...user.file, lastCommit } }, { ...user, prompts: info.prompts },
    ]) expect(ok(view.output, bad), JSON.stringify(bad).slice(0, 200)).toBe(false);
  });

  it('F05 R2b (một phần: contract): trust gửi lại đủ file đã hiện; commit có khi và chỉ khi có project', () => {
    expect(files.map((f) => f.path)).toEqual(['workflows/fix.yaml', 'workflows/prompts/code.md', 'workflows/prompts/docs.md']);
    expect(ok(trustInput, accept)).toBe(true);
    expect(ok(trustInput, { ...accept, projectId: PID, configSha: SHA })).toBe(true);
    const command = { kind: 'command', path: '.claude/commands/ship.md', sha256: H };
    expect(ok(trustInput, { ...accept, projectId: PID, configSha: SHA, files: [...files, command] })).toBe(true);
    for (const bad of [{ projectId: PID }, { configSha: SHA }, { source: undefined }, { source: undefined, projectId: PID, configSha: SHA }, { files: workflowTrustFiles(parse(info)) }]) {
      expect(ok(trustInput, { ...accept, ...bad }), JSON.stringify(bad).slice(0, 200)).toBe(false);
    }
  });

  it('đường dẫn chỉ nằm dưới workflows/ của người dùng, không ra ngoài, không ký tự ẩn', () => {
    expect(ok(UserWorkflowPathSchema, 'workflows/prompts/viết code.md')).toBe(true);
    for (const bad of ['workflows', 'workflows/', 'workflows/../x', '/workflows/a', 'C:/workflows/a', 'workflows\\a', 'workflows/a\u200bb', '.aidev/workflows/a.yaml']) expect(ok(UserWorkflowPathSchema, bad), JSON.stringify(bad)).toBe(false);
  });

  it('F05 R2b (một phần: contract): lỗi trust_required nói rõ nguồn; chỉ nguồn user mới được thiếu project và commit', () => {
    const err = (trust: object) => ok(ApiErrorSchema, { code: 'trust_required', message: 'x', trust });
    const diff = { projectId: null, added: [], changed: [], removed: [] };
    const part = { source: 'user', id: 'fix', configSha: null, files: [{ kind: 'workflow', path: 'workflows/fix.yaml', reason: 'changed' }] };
    expect(err({ ...diff, workflow: part })).toBe(true);
    expect(err({ ...diff, projectId: PID, workflow: { ...part, configSha: SHA } })).toBe(true);
    expect(err(diff)).toBe(false);
    expect(err({ ...diff, workflow: { ...part, source: undefined, configSha: SHA } })).toBe(false);
    expect(err({ ...diff, projectId: PID, workflow: { ...part, source: undefined } })).toBe(false);
  });
});
