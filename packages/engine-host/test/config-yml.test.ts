// File cấu hình của nhóm viết bằng đuôi `.yml` trên engine thật, git thật, script thật (02 §3.9; F12 R2, AC-12-54, AC-12-55; INV-21; T-05-67).
import fs from 'node:fs';
import path from 'node:path';
import type { ApiError, ProjectConfigOutput, TrustInfo } from '@aidev/contracts';
import { projectConfig } from '@aidev/service-config';
import { readTrustReview } from '../../services/project/src/trust-read.ts';
import { expect, it } from 'vitest';
import { checksFilePort, defaultEngineGit, gitConfigReader } from '../src/index.ts';
import { tempHome } from './helpers.ts';
import { boot, commit, git } from './project-engine.ts';

const TIMEOUT = 180_000;
/** Lệnh đạt ngay, khác nhau ở tên để biết bản nào được trích. */
const checks = (n: string) => `schema: aidev/checks@1\nchecks:\n  unit: { run: "git --version --build-options", setup: "git help -g", timeout: 60 }\n  ${n}: { run: "git --version", timeout: 60 }\n`;
const guards = (file: string, name = 'nhom') => JSON.stringify({ schema: 'aidev/guards@1', guards: [{ name, run: [process.execPath, file], timeout: 10 }] });
/** Guard luôn cho qua, ghi `<file>.ran` trước khi trả lời. */
function script(name: string): string {
  const file = path.join(tempHome('guard yml '), `${name}.cjs`);
  fs.writeFileSync(file, `require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  require('fs').writeFileSync(__filename + '.ran', '1');
  process.stdout.write(JSON.stringify({ id: JSON.parse(l).id, decision: 'allow' }) + '\\n');
});`);
  return file;
}
const ran = (file: string) => fs.existsSync(`${file}.ran`);
const WORKFLOW = `schema: aidev/workflow@1
id: kiem
title: Kiểm
workspace: worktree
steps:
  - { id: xem, uses: agent, with: { role: planner, profile: read-only, prompt: xem } }
  - { id: kiem, uses: check, with: { checks: [unit] } }
`;

async function setup(files: Record<string, string>) {
  const t = await boot(files, {
    remote: false, workflows: { 'kiem.yaml': WORKFLOW },
    script: () => [
      { kind: 'event', event: { type: 'tool_call', id: 't0', name: 'Read', input: { file_path: 'a.txt' } } },
      { kind: 'event', event: { type: 'done', sdkSessionId: 'f', finalText: 'xong' } },
    ],
  });
  const { projectId } = t;
  const info = () => t.ok<TrustInfo>('query', 'project.trustInfo', { projectId });
  return {
    ...t, info,
    config: () => t.ok<ProjectConfigOutput>('query', 'project.config', { projectId }),
    trust: async () => {
      const i = await info();
      await t.ok('command', 'project.trust', { projectId, configSha: i.configSha, commandsHash: i.commandsHash });
      return i.commands.map((c) => `${c.kind} ${c.name} ${c.file}`);
    },
    /** Trạng thái bước kiểm tra của một session mới, hoặc trạng thái session khi nó dừng trước bước đó. */
    run: async () => {
      const id = await t.create('kiem');
      const result = () => t.engine().services.db.prepare("SELECT payload_json AS p FROM events WHERE type = 'check_result' AND session_id = ?").get<{ p: string }>(id)?.p;
      await expect.poll(() => result() !== undefined || t.state(id) === 'failed', { timeout: 90_000 }).toBe(true);
      const text = result();
      return text === undefined ? t.state(id) : (JSON.parse(text) as { status: string }).status;
    },
  };
}

it('AC-12-54, INV-21: repo dùng `.yml`: chưa tin cậy thì không chạy gì; tin cậy rồi thì guard và check chạy; đổi đuôi thì hỏi lại', { timeout: TIMEOUT }, async () => {
  const g = script('g');
  const t = await setup({ '.aidev/checks.yml': checks('lint'), '.aidev/guards.yml': guards(g), '.aidev/project.yml': 'schema: aidev/project@1\npr:\n  create: [gh, pr, create]\n' });
  expect(await t.blocked('kiem')).toMatchObject({ code: 'trust_required' });
  expect(ran(g)).toBe(false);
  const wanted = (ext: string) => [
    `check.run lint .aidev/checks.${ext}`, `check.run unit .aidev/checks.${ext}`, `check.setup unit .aidev/checks.${ext}`, `guard.run nhom .aidev/guards.${ext}`, 'pr.create pr.create .aidev/project.yml',
  ];
  expect((await t.trust()).sort()).toEqual(wanted('yml'));
  expect(await t.run()).toBe('passed');
  expect(ran(g)).toBe(true);

  for (const f of ['checks', 'guards']) git(t.repo, 'mv', `.aidev/${f}.yml`, `.aidev/${f}.yaml`);
  commit(t.repo, {});
  expect(await t.info()).toMatchObject({ state: 'needs_retrust' });
  expect(await t.blocked('kiem')).toMatchObject({ code: 'trust_required' });
  expect((await t.trust()).sort()).toEqual(wanted('yaml'));
  expect(await t.run()).toBe('passed');
});

it('AC-12-54, INV-21: có cả hai file → chỉ lệnh trong `.yaml` được đưa ra tin cậy và chạy; app nói file nào bị bỏ', { timeout: TIMEOUT }, async () => {
  const [used, dropped] = [script('used'), script('dropped')];
  const t = await setup({
    '.aidev/checks.yaml': checks('lint'), '.aidev/checks.yml': checks('khac').replace('--version --build-options', 'khong-co-lenh-nay'),
    '.aidev/guards.yaml': guards(used), '.aidev/guards.yml': guards(dropped, 'bo'),
  });
  expect((await t.trust()).sort()).toEqual(['check.run lint .aidev/checks.yaml', 'check.run unit .aidev/checks.yaml', 'check.setup unit .aidev/checks.yaml', 'guard.run nhom .aidev/guards.yaml']);
  expect(await t.run()).toBe('passed');
  expect([ran(used), ran(dropped)]).toEqual([true, false]);
  expect((await t.config()).configFiles).toEqual(expect.arrayContaining(['checks', 'guards'].map((f) => expect.objectContaining({ path: `.aidev/${f}.yaml`, ignored: `.aidev/${f}.yml` }) as unknown)));
});

it('AC-12-54: `.yaml` hỏng → báo lỗi của chính nó, không dùng bản `.yml`', { timeout: TIMEOUT }, async () => {
  const t = await setup({ '.aidev/checks.yaml': 'schema: aidev/checks@1\nchecks: [', '.aidev/checks.yml': checks('lint'), '.aidev/guards.yaml': '{', '.aidev/guards.yml': guards(script('g')) });
  expect(await t.ok('query', 'project.checks', { projectId: t.projectId })).toMatchObject({ problem: 'invalid', checks: [] });
  const { guards: read } = await t.config();
  expect(read.items).toEqual([]);
  expect(read.errors.map((e) => e.file)).toEqual(['.aidev/guards.yaml']);
});

it('AC-12-54: bản nhóm dùng `.yml`, commit cấu hình dùng `.yaml`: guard giống nhau thì một mục, mang tên file của bản nhóm; khác nhau thì giữ cả hai', { timeout: TIMEOUT }, async () => {
  const fail = (e: unknown) => { throw e; };
  const engineGit = defaultEngineGit(tempHome(), fail);
  if (!engineGit) throw new Error('không có git');
  const reader = gitConfigReader(engineGit, fail);
  const repo = tempHome('aidev hai đuôi ');
  git(repo, 'init', '-q', '-b', 'main');
  commit(repo, { 'a.txt': '1' });
  git(repo, 'checkout', '-q', '-b', 'nhom');
  const team = commit(repo, { '.aidev/guards.yml': guards('/g/a.cjs') });
  git(repo, 'update-ref', 'refs/remotes/origin/main', team);
  git(repo, 'checkout', '-q', 'main');
  // Chưa fetch lần nào → commit cấu hình là base local, bản nhóm là `origin/main`.
  const project = { path: repo, remote: 'https://example.invalid/r.git', baseBranch: 'main', lastFetchAt: null };
  const read = async () => {
    const [config, trust] = await Promise.all([projectConfig({ git: reader, project: () => project }, 'p'), readTrustReview(reader, project)]);
    return { config, guards: config.guards.items.map((g) => g.name).sort(), commands: trust.commands.map((c) => `${c.name} ${c.file}`) };
  };
  commit(repo, { '.aidev/guards.yaml': guards('/g/a.cjs') });
  const same = await read();
  expect(same).toMatchObject({ guards: ['nhom'], commands: ['nhom .aidev/guards.yml'] });
  expect(same.config.configFiles).toEqual([{ path: '.aidev/guards.yaml', source: 'local' }, { path: '.aidev/guards.yml', source: 'team' }]);
  commit(repo, { '.aidev/guards.yaml': guards('/g/b.cjs', 'rieng') });
  expect(await read()).toMatchObject({ guards: ['nhom', 'rieng'], commands: ['nhom .aidev/guards.yml', 'rieng .aidev/guards.yaml'] });
});

it('AC-12-55: thư mục repo đã có `checks.yml` → lưu bản nháp bị từ chối kèm tên file thật, không tạo thêm `checks.yaml`', { timeout: TIMEOUT }, async () => {
  const t = await setup({ 'b.txt': '1' });
  const yaml = checks('lint');
  fs.mkdirSync(path.join(t.repo, '.aidev'));
  fs.writeFileSync(path.join(t.repo, '.aidev/checks.yml'), yaml);
  const draft = await t.ok<{ draftHash: string }>('query', 'project.checkDraft', { projectId: t.projectId, yaml });
  const r = await t.send('command', 'project.writeChecksDraft', { projectId: t.projectId, yaml, draftHash: draft.draftHash });
  expect(r.error as ApiError).toMatchObject({ code: 'conflict', reason: 'checks_exists', details: { file: '.aidev/checks.yml' } });
  expect(fs.readdirSync(path.join(t.repo, '.aidev'))).toEqual(['checks.yml']);
  expect(checksFilePort().existing(t.repo)).toBe('.aidev/checks.yml');
  expect(await t.ok('query', 'project.checks', { projectId: t.projectId })).toMatchObject({ inWorkdir: true, workdirFile: '.aidev/checks.yml' });
});
