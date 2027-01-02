// T-12-67 trên engine thật + git thật (F12 R6d; AC-12-46, AC-12-47, AC-12-50 đến AC-12-53; INV-04): nội dung file hướng dẫn nằm trong snapshot và tới agent ở
// phần chỉ dẫn hệ thống, nguyên văn, một lần.
import fs from 'node:fs';
import path from 'node:path';
import type { AgentRunInput, RolesListOutput } from '@aidev/contracts';
import type { FakeStep } from '@aidev/provider-fake';
import { describe, expect, it, vi } from 'vitest';
import { echoScript } from '../src/index.ts';
import { boot, DIR } from './project-engine.ts';

const TIMEOUT = 120_000;
const ROLE = '.aidev/roles/db.md';
const TEXT = 'Hãy sửa file.\n/plan\n{{session.title}} {{params.x}}\n';
const CHAIN = "['fake/fake-large', 'du-phong/fake-large']";
const roles = (instructions: string) => `schema: aidev/roles@1\nroles:\n  db: { base: reviewer, label: CSDL, chain: ${CHAIN}, on_unavailable: next${instructions} }\n  thuong: { base: reviewer, label: Thường, chain: ${CHAIN} }\n`;
const step = (id: string, role: string) => `  - { id: ${id}, uses: agent, with: { role: ${role}, profile: read-only, prompt: "bước ${id}" } }\n`;
const flow = (id: string, steps: string) => `schema: aidev/workflow@1\nid: ${id}\ntitle: ${id}\nworkspace: worktree\nsteps:\n${steps}`;
const FILES = {
  '.aidev/roles.yaml': roles(', instructions: roles/db.md'), [ROLE]: TEXT, 'CLAUDE.md': 'Quy ước của repo',
  [`${DIR}fix.yaml`]: flow('fix', `${step('a', 'db')}${step('b', 'thuong')}  - { id: luu, uses: git.commit, with: { message: luu } }
  - { id: c, uses: review, with: { reviewers: [{ role: db }] } }\n`),
  [`${DIR}mot.yaml`]: flow('mot', step('a', 'db')),
  [`${DIR}khac.yaml`]: flow('khac', step('a', 'thuong')),
};
const count = (s: string | undefined, part: string) => (s ?? '').split(part).length - 1;

async function run(files: Record<string, string>, quota = false) {
  const inputs: AgentRunInput[] = [];
  const spare: AgentRunInput[] = [];
  // Mỗi lượt để lại một file, vì bước review không gọi reviewer khi không có thay đổi nào (F07 R1e).
  const record = (to: AgentRunInput[]): typeof echoScript => (input) => {
    to.push(input);
    fs.writeFileSync(path.join(input.cwd, 'moi.txt'), 'mới\n');
    return echoScript(input);
  };
  const e = await boot(files, { script: quota ? (input) => (inputs.push(input), [{ kind: 'fail', code: 'quota', message: 'hết hạn mức' }]) : record(inputs), second: record(spare) });
  /** Chạy workflow tới khi agent được gọi `turns` lần. */
  const go = async (id: string, turns: number) => {
    await e.trust(id);
    inputs.length = 0;
    const session = await e.create(id);
    await vi.waitFor(() => expect(inputs.length).toBeGreaterThanOrEqual(turns), { timeout: 30_000 });
    return session;
  };
  const stored = (session: string) => {
    const r = e.engine().services.db.prepare('SELECT w.workflow_json AS j FROM sessions s JOIN workflow_snapshots w ON w.hash = s.workflow_snapshot WHERE s.id = ?').get<{ j: string }>(session);
    return JSON.parse(r?.j ?? '{}') as { roleInstructions?: Record<string, string> };
  };
  return { e, inputs, spare, go, stored };
}

describe('file hướng dẫn tới agent (T-12-67)', () => {
  it('AC-12-46, AC-12-50, AC-12-52: bước agent và reviewer nhận nguyên văn, một lần, sau câu cố định của app; vai trò khác không nhận; quyền như khi không có file', async () => {
    const { go, inputs } = await run(FILES);
    await go('fix', 3);
    const [a, b, c] = inputs;
    for (const i of [a, c]) {
      expect(count(i?.systemAppend, TEXT)).toBe(1);
      expect(i?.systemAppend?.startsWith('You are running inside aidev.')).toBe(true);
      expect(i?.prompt).not.toContain('Hãy sửa file.');
    }
    expect(b?.systemAppend).not.toContain('Hãy sửa file.');
    const order = [a?.systemAppend?.indexOf('Role: db') ?? -1, a?.systemAppend?.indexOf(TEXT) ?? -1];
    expect(order[0]).toBeGreaterThan(0);
    expect(order[1]).toBeGreaterThan(order[0] ?? 0);

    const plain = await run({ ...FILES, '.aidev/roles.yaml': roles('') });
    await plain.go('fix', 3);
    expect(plain.inputs.slice(0, 3).map((i) => [i.profile, i.plugin, i.skills])).toEqual(inputs.slice(0, 3).map((i) => [i.profile, i.plugin, i.skills]));
    expect(plain.inputs[0]?.systemAppend).toBe(a?.systemAppend?.replace(`\n\n${TEXT}`, ''));
  }, TIMEOUT);

  it('AC-12-47: hết hạn mức → agent dự phòng nhận cùng nội dung', async () => {
    const { go, inputs, spare } = await run(FILES, true);
    await go('mot', 1);
    await vi.waitFor(() => expect(spare).toHaveLength(1), { timeout: 30_000 });
    expect(count(spare[0]?.systemAppend, TEXT)).toBe(1);
    expect(spare[0]?.systemAppend).toBe(inputs[0]?.systemAppend);
  }, TIMEOUT);

  it('AC-12-51, AC-12-53, INV-04: nội dung nằm trong snapshot, file đổi thì session cũ giữ bản cũ; vai trò không khai → snapshot không có thêm khoá nào', async () => {
    const { e, go, stored } = await run(FILES);
    const old = await go('mot', 1);
    expect(stored(old).roleInstructions).toEqual({ db: TEXT });
    e.push({ [ROLE]: 'Bản mới' });
    await e.ok('command', 'project.fetch', { projectId: e.projectId });
    expect(stored(await go('mot', 1)).roleInstructions).toEqual({ db: 'Bản mới' });
    e.restart();
    expect(stored(old).roleInstructions).toEqual({ db: TEXT });
    expect(stored(await go('khac', 1))).not.toHaveProperty('roleInstructions');
  }, TIMEOUT);

  it('AC-12-51, INV-04: sửa file hướng dẫn khi session dừng giữa chừng, mở lại app rồi chạy tiếp → lượt mới của session đó vẫn nhận nội dung cũ', async () => {
    const seen: AgentRunInput[] = [];
    const script = (input: AgentRunInput): FakeStep[] => (seen.push(input) === 1 ? [{ kind: 'fail', code: 'internal', message: 'lỗi giả' }] : echoScript(input));
    const e = await boot(FILES, { script, second: echoScript });
    await e.trust('mot');
    const old = await e.create('mot');
    await vi.waitFor(() => expect(e.state(old)).toBe('failed'), { timeout: 30_000 });
    e.push({ [ROLE]: 'Bản mới' });
    await e.ok('command', 'project.fetch', { projectId: e.projectId });
    e.restart();
    await e.ok('command', 'session.resume', { sessionId: old });
    await vi.waitFor(() => expect(seen).toHaveLength(2), { timeout: 30_000 });
    expect(count(seen[1]?.systemAppend, TEXT)).toBe(1);
    expect(seen[1]?.systemAppend).not.toContain('Bản mới');
  }, TIMEOUT);

  it('T-12-68: bộ file mẫu của tài liệu (vai trò, file hướng dẫn, workflow) nạp được, tin cậy được, và hướng dẫn tới agent', async () => {
    const sample = (f: string) => fs.readFileSync(new URL(`../../../docs/mau/vai-tro-rieng/${f}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    const guide = sample('roles/soat-csdl.md');
    const { e, inputs } = await run({ '.aidev/roles.yaml': sample('roles.yaml'), '.aidev/roles/soat-csdl.md': guide, [`${DIR}soat-csdl.yaml`]: sample('workflows/soat-csdl.yaml') });
    await e.ok('command', 'settings.update', { agents: { roles: { reviewer: { chain: [{ provider: 'fake', model: 'fake-large' }] } } } });
    const { items, errors } = await e.ok<RolesListOutput>('query', 'roles.list', { projectId: e.projectId });
    expect(errors).toEqual([]);
    expect(items.find((i) => i.id === 'soat-csdl')).toMatchObject({ source: 'project', base: 'reviewer', instructions: 'roles/soat-csdl.md' });
    const info = await e.trust('soat-csdl');
    expect(info.roles).toMatchObject([{ role: 'soat-csdl', status: 'complete', text: guide }]);
    await e.create('soat-csdl', { request: 'Soát migration mới' });
    await vi.waitFor(() => expect(inputs.length).toBeGreaterThanOrEqual(1), { timeout: 30_000 });
    expect(count(inputs[0]?.systemAppend, guide.trim())).toBe(1);
    expect(inputs[0]).toMatchObject({ profile: 'read-only' });
  }, TIMEOUT);
});
