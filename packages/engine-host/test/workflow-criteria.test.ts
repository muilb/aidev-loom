// `criteria_file` của bước `review` (T-07-02) đi cùng `prompt_file` khi mở, lưu, xoá, theo dõi workflow của người dùng (F05 R8–R10; T-05-22,
// T-05-23).
// Loại bước `review` chưa đăng ký tới T-07-09 nên ở đây khai schema của nó cho danh mục.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type * as Contracts from '@aidev/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { type Engine, startEngine } from '../src/index.ts';
import { userWorkflows } from '../src/user-workflows.ts';
import { WATCH_DELAY_MS, watchUserWorkflows } from '../src/user-workflows-watch.ts';
import { manualTimers, tempHome } from './helpers.ts';

vi.mock('@aidev/contracts', async (original) => {
  const real = await original<typeof Contracts>();
  return { ...real, workflowStepConfig: (uses: string) => (uses === 'review' ? real.ReviewStepWithSchema : real.workflowStepConfig(uses)) };
});

const RING: Contracts.AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const flow = (id: string, step: string) => `schema: aidev/workflow@1\nid: ${id}\ntitle: ${id}\nworkspace: none\nsteps:\n  - ${step}\n`;
const AGENT = flow('viet', '{ id: s, uses: agent, with: { role: reviewer, profile: read-only, prompt_file: prompts/chung.md } }');
const REVIEW = flow('soat', '{ id: r, uses: review, with: { criteria_file: prompts/Chung.md } }');
const FILE = { path: 'prompts/chung.md', text: 'tiêu chí' };

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

function boot() {
  const home = tempHome();
  const engine = startEngine({ aidevHome: home, keyring: RING, dbFile: ':memory:', git: null, workflowsDir: tempHome('aidev wf '), onError: () => {} });
  engines.push(engine);
  let seq = 0;
  const send = async <T>(kind: 'query' | 'command', name: string, input: unknown): Promise<T> => {
    const r = (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as { ok: boolean; output?: T; error?: Contracts.ApiError };
    if (!r.ok) throw new Error(`${name}: ${JSON.stringify(r.error)}`);
    return r.output as T;
  };
  return {
    send,
    save: (yaml: string, prompts: object[], expectedHash: string | null = null) => send<{ hash: string }>('command', 'workflow.save', { yaml, prompts, expectedHash }),
    source: (id: string) => send<{ yaml: string; hash: string; prompts: object[] }>('query', 'workflow.source', { id, source: 'user' }),
    remove: (id: string, expectedHash: string) => send('command', 'workflow.delete', { id, expectedHash }),
    prompts: () => fs.readdirSync(path.join(home, 'workflows', 'prompts')),
  };
}

it('T-07-02, F05 R8: workflow có criteria_file mở ra có đủ file đó, lưu lại được', async () => {
  const e = boot();
  await e.save(REVIEW, [{ path: 'prompts/Chung.md', text: 'tiêu chí' }]);
  const opened = await e.source('soat');
  expect(opened.prompts).toEqual([{ path: 'prompts/Chung.md', text: 'tiêu chí' }]);
  const again = await e.save(opened.yaml, [{ path: 'prompts/Chung.md', text: 'tiêu chí mới' }], opened.hash);
  expect(await e.source('soat')).toMatchObject({ hash: again.hash, prompts: [{ text: 'tiêu chí mới' }] });
});

it('T-07-02, F05 R9: xoá workflow → giữ file mà workflow khác đang dùng làm criteria_file; không ai dùng nữa thì xoá', async () => {
  const e = boot();
  const { hash } = await e.save(AGENT, [FILE]);
  const review = await e.save(REVIEW, [{ ...FILE, path: 'prompts/Chung.md' }]);
  await e.remove('viet', hash);
  expect(e.prompts()).toEqual(['chung.md']);
  await e.remove('soat', review.hash);
  expect(e.prompts()).toEqual([]);
});

it('T-07-02, F05 R10: sửa criteria_file ngoài app → phát đúng id, kể cả file nằm ngoài prompts/', () => {
  const home = tempHome();
  const dir = path.join(home, 'workflows');
  const put = (file: string, text: string) => (fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }), fs.writeFileSync(path.join(dir, file), text));
  put('soat.yaml', REVIEW);
  put('ngoai.yaml', flow('ngoai', '{ id: r, uses: review, with: { criteria_file: tieu-chi.md } }'));
  put('prompts/Chung.md', 'A');
  put('tieu-chi.md', 'A');
  const events: string[][] = [];
  const timers = manualTimers();
  let signal = () => {};
  const watcher = watchUserWorkflows({
    home, files: userWorkflows(home), timers, publish: (e) => void events.push(e.ids), onError: (e) => { throw e; },
    watch: (_dir, recursive, event) => {
      if (recursive) signal = () => (event('change', null), timers.advance(WATCH_DELAY_MS));
      return () => {};
    },
  });
  watcher.start();
  put('prompts/Chung.md', 'B');
  signal();
  put('tieu-chi.md', 'B');
  signal();
  expect(events).toEqual([['soat'], ['ngoai']]);
});

it('T-07-02, F05 R11: vai trò của reviewer chưa khai báo → đúng dòng, có câu và gợi ý như bước agent', async () => {
  const e = boot();
  await e.send('command', 'role.save', { id: 'soat-ky', base: 'reviewer', label: 'Soát kỹ' });
  const issues = async (role: string) => (await e.send<{ issues: object[] }>('query', 'workflow.validate', { yaml: flow('soat', `{ id: r, uses: review, with: { reviewers: [{ role: ${role} }] } }`) })).issues;
  expect(await issues('soat-ky')).toEqual([]);
  expect(await issues('soat-ki')).toMatchObject([{ line: 6, code: 'role_undeclared', path: ['steps', 0, 'with', 'reviewers', 0, 'role'], suggestion: 'soat-ky', message: expect.stringContaining('soat-ki') as string }]);
  await e.send('command', 'role.save', { id: 'viet', base: 'assistant', label: 'Viết' });
  expect(await issues('viet')).toMatchObject([{ code: 'role_needs_reviewer', message: expect.stringContaining('base reviewer') as string }]);
});

it('T-07-02, F05 R7: chạy thử workflow có criteria_file và vai trò reviewer tuỳ chỉnh', async () => {
  const e = boot();
  await e.send('command', 'role.save', { id: 'soat-ky', base: 'reviewer', label: 'Soát kỹ' });
  const yaml = flow('soat', '{ id: r, uses: review, with: { reviewers: [{ role: soat-ky }], criteria_file: prompts/chung.md } }');
  const out = await e.send<{ runs: object[]; end: object }>('query', 'workflow.dryRun', { yaml, prompts: [FILE], scenario: {} });
  expect(out).toMatchObject({ runs: [{ stepId: 'r', result: 'passed' }], end: { state: 'succeeded' } });
});

it('T-07-02, T-05-38: mở file prompt mà workflow khác dùng làm criteria_file → có tên trong usedBy, sửa rồi lưu thì từ chối', async () => {
  const e = boot();
  await e.save(REVIEW, [{ ...FILE, path: 'prompts/Chung.md' }]);
  const open = await e.send<{ hash: string; usedBy: string[] }>('query', 'workflow.promptFile', { path: FILE.path });
  expect(open.usedBy).toEqual(['soat']);
  const save = (text: string) => e.send('command', 'workflow.save', { yaml: AGENT, prompts: [{ ...FILE, text }], expectedHash: null, opened: [{ path: FILE.path, hash: open.hash }] });
  await expect(save('sửa')).rejects.toThrow('prompt_in_use');
  await expect(save(FILE.text)).resolves.toBeDefined();
});
