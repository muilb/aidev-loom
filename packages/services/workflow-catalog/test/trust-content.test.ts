// T-05-11 (F12 R2d, INV-21; plan F05 §11.4 S1, S4, S7): file và mã nội dung của một workflow ở một commit, lưu ý
// `pr_without_approval`, và `hash` phân biệt được mọi nội dung. Git thật ở `engine-host/test/workflow-trust.test.ts`.
import { createHash } from 'node:crypto';
import { type Workflow, WORKFLOW_TRUST_LIMITS as L } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { type CommandBlob, loadCatalog, type PromptBlob, staticNotices, workflowContent, workflowHash } from '../src/index.ts';

type Obj = Record<string, unknown>;
const agent = (id: string, over: Obj): Obj => ({ id, uses: 'agent', with: { role: 'reviewer', profile: 'read-only', ...over } });
const wf = (steps: Obj[]) => ({ schema: 'aidev/workflow@1', id: 'fix', title: 'Sửa', params: { p: { type: 'boolean' }, q: { type: 'boolean' } }, steps }) as unknown as Workflow;
const reads = (...files: string[]) => wf(files.map((f, i) => agent(`s${i}`, { prompt_file: f })));
const DIR = '.aidev/workflows/';
const AT = { projectId: 'p', sha: 'a'.repeat(40), file: `${DIR}fix.yaml` };
const bytes = (s: string | number[]) => (typeof s === 'string' ? new TextEncoder().encode(s) : new Uint8Array(s));
const blob = (name: string, s: string | number[]): PromptBlob => ({ path: DIR + name, bytes: bytes(s).length, data: bytes(s) });
const hash = (s: string | number[]) => createHash('sha256').update(bytes(s)).digest('hex');
const content = (w: Workflow, blobs: Record<string, PromptBlob>, at = AT) => workflowContent({ read: async () => new Map(Object.entries(blobs)) }, at, w);
const one = async (b: PromptBlob) => (await content(reads('a.md'), { 'a.md': b })).prompts[0];

describe('workflowContent (T-05-11)', () => {
  it('INV-21: liệt kê file workflow và mỗi prompt_file một lần; mã workflow tính từ chính workflow, mã prompt là SHA-256 byte của file', async () => {
    const asked: unknown[] = [];
    const w = wf([agent('a', { prompt_file: 'a.md' }), agent('b', { prompt: 'viết thẳng' }), agent('c', { prompt_file: 'b.md' }), agent('d', { prompt_file: 'a.md' })]);
    const c = await workflowContent({ read: async (...r) => (asked.push(r), new Map([['a.md', blob('a.md', 'A')], ['b.md', blob('b.md', 'B')]])) }, AT, w);
    expect(asked).toEqual([['p', AT.sha, ['a.md', 'b.md']]]);
    expect(c.files).toEqual([
      { kind: 'workflow', path: AT.file, sha256: workflowHash(w) }, { kind: 'prompt', path: `${DIR}a.md`, sha256: hash('A') }, { kind: 'prompt', path: `${DIR}b.md`, sha256: hash('B') },
    ]);
    expect(c.prompts[0]).toEqual({ promptFile: 'a.md', status: 'complete', path: `${DIR}a.md`, sha256: hash('A'), text: 'A', bytes: 1 });
    // Không có prompt_file → không đọc gì.
    const none = await workflowContent({ read: () => Promise.reject(new Error('không được gọi')) }, AT, wf([agent('a', { prompt: 'x' })]));
    expect(none.files).toHaveLength(1);
  });

  it('T-07-02, INV-21: criteria_file của bước review cũng phải tin cậy; đổi nội dung thì đổi mã', async () => {
    const w = wf([agent('a', { prompt: 'x' }), { id: 'r', uses: 'review', with: { criteria_file: 'tieu-chi.md' } }]);
    const files = async (s: string) => (await content(w, { 'tieu-chi.md': blob('tieu-chi.md', s) })).files.slice(1);
    expect(await files('A')).toEqual([{ kind: 'prompt', path: `${DIR}tieu-chi.md`, sha256: hash('A') }]);
    expect(await files('B')).toEqual([{ kind: 'prompt', path: `${DIR}tieu-chi.md`, sha256: hash('B') }]);
    expect((await content(w, {})).files[1]?.sha256).toBeNull();
  });

  it('S4: UTF-8 chặt, giữ BOM và ký tự ẩn; thiếu byte so với cỡ → read_failed; cổng không trả kết quả → read_failed', async () => {
    expect(await one(blob('a.md', '\ufeffx\u200b\r\n'))).toMatchObject({ status: 'complete', text: '\ufeffx\u200b\r\n', bytes: 9 });
    for (const bad of [[0xff], [0xc0, 0xaf], [0xed, 0xa0, 0x80], [0x61, 0xe1, 0xba]]) expect(await one(blob('a.md', bad)), String(bad)).toEqual({ promptFile: 'a.md', status: 'unreadable', problem: 'not_utf8' });
    expect(await one({ path: `${DIR}a.md`, bytes: 5, data: bytes('abc') })).toMatchObject({ problem: 'read_failed' });
    expect((await content(reads('a.md'), {})).files[1]).toEqual({ kind: 'prompt', path: 'a.md', sha256: null });
    for (const problem of ['invalid_path', 'missing', 'not_regular_file', 'read_failed'] as const) expect(await one({ path: null, problem })).toEqual({ promptFile: 'a.md', status: 'unreadable', problem });
  });

  it('S4: đúng 64 KB thì đủ, hơn một byte thì chỉ có phần đầu và không có mã nội dung', async () => {
    expect(await one(blob('a.md', 'x'.repeat(L.promptBytes)))).toMatchObject({ status: 'complete', bytes: L.promptBytes });
    const c = await content(reads('a.md'), { 'a.md': blob('a.md', 'x'.repeat(L.promptBytes + 1)) });
    expect(c.prompts[0]).toEqual({ promptFile: 'a.md', status: 'truncated', text: 'x'.repeat(L.promptHead), bytes: L.promptBytes + 1 });
    expect(c.files[1]?.sha256).toBeNull();
    expect(await one({ path: `${DIR}a.md`, bytes: 1e9, data: new Uint8Array() })).toEqual({ promptFile: 'a.md', status: 'truncated', text: '', bytes: 1e9 });
  });

  it('S4: tổng 256 KB tính theo từng prompt_file; hai cách viết cùng một file là một mục, một cách không đọc được thì cả mục không có mã', async () => {
    const max = 'x'.repeat(L.promptBytes);
    const names = ['a', 'b', 'c', 'd', 'e'];
    const five = await content(reads(...names), Object.fromEntries(names.map((n) => [n, blob(n, n === 'e' ? 'y' : max)])));
    expect(five.prompts.map((p) => p.status)).toEqual(['complete', 'complete', 'complete', 'complete', 'unreadable']);
    expect(five.prompts[4]).toMatchObject({ problem: 'total_too_large' });
    const twice = await content(reads('p/a', 'p\\a'), { 'p/a': blob('p/a', 'A'), 'p\\a': blob('p/a', 'A') });
    expect(twice.files.slice(1)).toEqual([{ kind: 'prompt', path: `${DIR}p/a`, sha256: hash('A') }]);
    const spelled = ['x', '.x', '..x', '...x', '....x'];
    const over = await content(reads(...spelled), Object.fromEntries(spelled.map((n) => [n, blob('x', max)])));
    expect(over.files.slice(1)).toEqual([{ kind: 'prompt', path: `${DIR}x`, sha256: null }]);
    const first = await content(reads('x', 'y'), { x: { path: `${DIR}x`, problem: 'read_failed' }, y: blob('x', 'A') });
    expect(first.files.slice(1)).toEqual([{ kind: 'prompt', path: `${DIR}x`, sha256: null }]);
  });

  it('T-05-14, INV-21: mỗi lệnh prompt gọi là một mục, đọc cùng commit; băm bản đã làm sạch; không hỏi khi không gọi lệnh', async () => {
    const asked: unknown[] = [];
    const cmd = (name: string, s: string, sanitized = false): CommandBlob => ({ path: `.claude/commands/${name}.md`, bytes: bytes(s).length, data: bytes(s), sanitized });
    const run = (w: Workflow, found: Record<string, CommandBlob>, blobs: Record<string, PromptBlob> = {}) =>
      workflowContent({ read: async () => new Map(Object.entries(blobs)), commands: async (...r) => (asked.push(r), new Map(Object.entries(found))) }, AT, w);
    const w = wf([agent('a', { prompt: '/scan {{params.p}}' }), agent('b', { prompt_file: 'a.md' }), agent('c', { prompt: '/{{params.p}}' }), agent('d', { prompt: '/repo:scan' })]);
    const c = await run(w, { scan: cmd('scan', 'S', true), 'x:y': cmd('x/y', 'Y'), 'repo:scan': cmd('scan', 'S', true) }, { 'a.md': blob('a.md', '\n/x:y') });
    expect(asked).toEqual([['p', AT.sha, ['scan', 'x:y', 'repo:scan']]]);
    expect(c.commands).toEqual([
      { command: 'scan', status: 'complete', path: '.claude/commands/scan.md', sha256: hash('S'), text: 'S', bytes: 1, sanitized: true },
      { command: 'x:y', status: 'complete', path: '.claude/commands/x/y.md', sha256: hash('Y'), text: 'Y', bytes: 1, sanitized: false },
      { command: '{{params.p}}', status: 'unreadable', problem: 'dynamic_name' }, expect.objectContaining({ command: 'repo:scan', status: 'complete' }),
    ]);
    expect(c.files.slice(1)).toEqual([
      { kind: 'prompt', path: `${DIR}a.md`, sha256: hash('\n/x:y') }, { kind: 'command', path: '.claude/commands/scan.md', sha256: hash('S') },
      { kind: 'command', path: '.claude/commands/x/y.md', sha256: hash('Y') }, { kind: 'command', path: '{{params.p}}', sha256: null },
    ]);
    asked.length = 0;
    expect((await run(reads('a.md'), {}, { 'a.md': blob('a.md', 'không gọi /scan') })).commands).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('T-05-14: cổng không trả lời hay chưa nối → read_failed; quá 64 KB → cắt; trần 256 KB tính chung với prompt; prompt không đọc được thì chưa biết lệnh', async () => {
    const call = wf([agent('a', { prompt: '/scan' })]);
    const path = '.claude/commands/scan.md';
    const max = 'x'.repeat(L.promptBytes);
    expect((await content(call, {})).commands).toEqual([{ command: 'scan', status: 'unreadable', problem: 'read_failed' }]);
    const one = async (w: Workflow, b: CommandBlob, blobs: Record<string, PromptBlob> = {}) => workflowContent({ read: async () => new Map(Object.entries(blobs)), commands: async () => new Map([['scan', b]]) }, AT, w);
    expect(await one(call, { path, bytes: L.promptBytes + 1, data: bytes(`${max}x`), sanitized: false })).toMatchObject({ commands: [{ status: 'truncated', bytes: L.promptBytes + 1 }], files: [{}, { path, sha256: null }] });
    for (const problem of ['missing', 'ambiguous', 'dropped'] as const) expect((await one(call, { path: null, problem })).files[1]).toEqual({ kind: 'command', path: 'scan', sha256: null });
    const names = ['a', 'b', 'c', 'd'];
    const full = wf([agent('s', { prompt: '/scan' }), ...names.map((n) => agent(n, { prompt_file: n }))]);
    expect((await one(full, { path, bytes: 1, data: bytes('y'), sanitized: false }, Object.fromEntries(names.map((n) => [n, blob(n, max)])))).commands).toEqual([{ command: 'scan', status: 'unreadable', problem: 'total_too_large' }]);
    expect((await one(reads('a.md'), { path, bytes: 1, data: bytes('y'), sanitized: false }, { 'a.md': { path: null, problem: 'missing' } })).commands).toEqual([]);
  });

  it('tên file workflow có ký tự ẩn → workflow_invalid, không có cách tin cậy', async () => {
    await expect(content(reads('a.md'), {}, { ...AT, file: `${DIR}a\u200b.yaml` })).rejects.toMatchObject({ error: { reason: 'workflow_invalid', fieldErrors: { file: 'invalid_path' } } });
  });
});

describe('hash của workflow phân biệt được nội dung (INV-21)', () => {
  const schema = (v: unknown) => ({ ...wf([agent('a', { prompt: 'x', output_schema: { type: 'object', properties: { k: { type: 'string', enum: v } }, required: ['k'], additionalProperties: false } })]) });
  it.each<[string, unknown]>([
    ['ngày', [new Date(0)]], ['Set', new Set(['a'])], ['Map', [new Map([['a', 1]])]], ['byte', [new Uint8Array([1])]], ['vô cực', [Infinity]], ['NaN', [NaN]], ['bigint', [1n]],
  ])('02 §3.8: giá trị không phải kiểu JSON (%s) → bỏ file kèm lý do', (_name, v) => {
    const out: string[] = [];
    expect(loadCatalog([{ file: 'f.yaml', data: schema(v) }], (_f, m) => void out.push(m), undefined, 'project').size).toBe(0);
    expect(out).toEqual([expect.stringContaining('không phải kiểu JSON')]);
  });
  it('kiểu JSON thường vẫn nạp được', () => {
    expect(loadCatalog([{ file: 'f.yaml', data: schema(['a', 'b']) }], (_f, m) => { throw new Error(m); }, undefined, 'project').size).toBe(1);
  });
});

describe('pr_without_approval (F12 R2d, plan §11.4 S7)', () => {
  const check = { id: 'test', uses: 'check', with: { checks: ['unit'] } };
  const ok = (over: Obj = {}, id = 'ok') => ({ id, uses: 'approval', with: { title: 'Duyệt' }, ...over });
  const pr = (over: Obj = {}, id = 'pr') => ({ id, uses: 'git.pr', ...over });
  const flagged = (...steps: Obj[]) => staticNotices(wf([check, ...steps])).map((n) => (n.code === 'pr_without_approval' ? n.stepId : n.code));
  it.each<[string, Obj[], string[]]>([
    ['không có approval', [pr()], ['pr']],
    ['approval luôn chạy, đứng trước', [ok(), pr()], []],
    ['approval đứng sau', [pr(), ok()], ['pr']],
    ['approval tuỳ tham số', [ok({ when: 'params.p' }), pr()], ['pr']],
    ['approval và PR cùng when', [ok({ when: 'params.p' }), pr({ when: ' params.p ' })], []],
    ['khác when', [ok({ when: 'params.p' }), pr({ when: 'params.q' })], ['pr']],
    ['when ngược nhau', [ok({ when: 'params.p' }), pr({ when: 'not params.p' })], ['pr']],
    ['PR đòi approval passed', [ok({ when: 'params.p' }), pr({ when: 'steps.ok.status == "passed"' })], []],
    ['PR đòi approval không passed', [ok({ when: 'params.p' }), pr({ when: 'steps.ok.status != passed' })], ['pr']],
    ['approval trượt vẫn đi tiếp', [ok({ on_fail: 'continue' }), pr()], ['pr']],
    ['một trong hai approval là chắc', [ok({ when: 'params.p' }), ok({}, 'ok2'), pr()], []],
    ['từng PR xét riêng', [pr({ when: 'params.p' }), ok(), pr({}, 'pr2')], ['pr']],
  ])('%s', (_name, steps, want) => expect(flagged(...steps)).toEqual(want));
});
