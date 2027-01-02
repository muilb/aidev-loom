// Đính kèm chỉ tới đúng nơi được nhận (F18 R8, R12, R17, R24; AC-18-07, AC-18-10, AC-18-14; T-18-13): engine, git, kho file và guard thật, provider giả.
import fs from 'node:fs';
import path from 'node:path';
import type { DecisionProvider } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { fakeDecisionProvider } from '../src/index.ts';
import { worktreeStatus } from './helpers.ts';
import { agentStep, commitStep, git, scenario } from './check-scenario.ts';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 3, 0, 0, 0, 2]);
/** Ghép lúc chạy để trình quét khoá không báo file test. */
const KEY = ['sk', 'proj', 'Q7'.repeat(20)].join('-');
const LINE = 'dòng lỗi 42';
const reads = { ...agentStep(), with: { ...agentStep().with, prompt: 'sửa {{session.request}}' } };

/** Hai file: một chữ có khoá, một ảnh. */
async function attach(s: Awaited<ReturnType<typeof scenario>>): Promise<string[]> {
  const add = async (name: string, data: Uint8Array) => (await s.call<{ attachment: { id: string } }>('command', 'attachment.add', { name, data })).attachment.id;
  return [await add('khách A.txt', new TextEncoder().encode(`${LINE}\nkey=${KEY}\n`)), await add('màn hình.png', PNG)];
}
/** Mọi file dưới `dir`, đọc theo byte. */
const everyFile = (dir: string) =>
  fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)).map((file) => ({ file, body: fs.readFileSync(file, 'latin1') }));

describe('engine-host: đính kèm chỉ tới đúng nơi được nhận', () => {
  it('AC-18-14: session có đính kèm chạy tới commit → commit chỉ có file agent sửa; agent đọc thẳng file đính kèm trong thư mục dữ liệu của app thì bị chặn', { timeout: 120_000 }, async () => {
    const tried: string[] = [];
    const s = await scenario({
      files: () => ({}),
      workflows: { sua: [reads, commitStep()] },
      agent: () => ({ 'a.ts': 'export const a = 2;\n' }),
      say: (t) => {
        // Worktree của session nằm ở `<AIDEV_HOME>/worktrees/<id>`.
        const inputs = path.join(t.cwd, '..', '..', 'sessions', path.basename(t.cwd), 'inputs');
        tried.push(...fs.readdirSync(inputs).map((f) => path.join(inputs, f)));
        return { text: 'xong', tools: [...tried, path.join(t.cwd, 'a.ts')].map((file_path, i) => ({ type: 'tool_call' as const, id: `c${i}`, name: 'Read', input: { file_path } })) };
      },
    });
    const x = await s.create('sua', { attachments: await attach(s) });
    expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');

    expect(tried).toHaveLength(2);
    // Chỉ hai file đính kèm bị chặn; `a.ts` của worktree thì đọc được.
    expect(x.events('tool_blocked').map((e) => [e['tool'], e['rule']])).toEqual([['Read', 'sensitive'], ['Read', 'sensitive']]);
    const { path: cwd } = x.workspace();
    expect(git(cwd, 'show', '--name-only', '--format=', 'HEAD')).toBe('a.ts');
    expect(worktreeStatus(cwd)).toBe('');
  });

  it('AC-18-10: Jev bật, workflow có bước `decide` dùng yêu cầu → Jev nhận chữ của yêu cầu, không request nào có tên hay nội dung đính kèm', { timeout: 120_000 }, async () => {
    const asked: string[] = [];
    const fake = await fakeDecisionProvider({ byQuestion: { loai: { label: 'docs', p: 0.99 } } });
    const decisionProvider: DecisionProvider = { get manifest() { return fake.manifest; }, status: () => fake.status(), ask: (req, signal) => (asked.push(JSON.stringify(req)), fake.ask(req, signal)) };
    const s = await scenario({
      files: () => ({}),
      workflows: { hoi: [reads, { id: 'loai', uses: 'decide', with: { state: '{{session.request}}', question: { type: 'choice', instructions: 'Loại?', options: { docs: null, bug: null } }, threshold: 0.8, on_uncertain: 'human' } }] },
      agent: () => ({ 'a.ts': 'export const a = 2;\n' }),
      decisionProvider,
    });
    await s.call('command', 'project.update', { projectId: s.projectId, settings: { decisions: { mode: 'on', shadow: false } } });
    const x = await s.create('hoi', { attachments: await attach(s) });
    expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');

    // Lượt agent có nhận, nên chỗ thiếu ở Jev là do luật chứ không phải do session không có đính kèm.
    expect(s.turns.map((t) => [t.prompt.includes(LINE), t.images])).toEqual([[true, 1]]);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.join()).toContain('sửa a');
    expect(asked.join()).not.toMatch(/khách A|màn hình|dòng lỗi 42|REDACTED|attachment/);
  });

  it('AC-18-07: file chữ có khoá → agent nhận bản đã che; chuỗi gốc không có ở DB, transcript, log hay file nào của app', { timeout: 120_000 }, async () => {
    const s = await scenario({ files: () => ({}), workflows: { sua: [reads, commitStep()] }, agent: () => ({ 'a.ts': 'export const a = 2;\n' }), dbOnDisk: true });
    const x = await s.create('sua', { attachments: await attach(s) });
    expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');

    expect(s.turns[0]?.prompt).toContain(`${LINE}\nkey=[REDACTED]`);
    s.engine.close();
    const files = everyFile(s.home);
    // Có quét đúng chỗ: bản đã che nằm trong thư mục đính kèm, và có file DB.
    expect(files.filter((f) => f.body.includes('[REDACTED]')).map((f) => path.basename(path.dirname(f.file)))).toContain('inputs');
    expect(files.some((f) => f.file.endsWith('.db'))).toBe(true);
    expect(files.filter((f) => f.body.includes(KEY)).map((f) => path.relative(s.home, f.file))).toEqual([]);
  });
});
