// T-08-34: đề xuất `checks.yaml` đi trọn vòng trên engine thật + git thật (F08 §4.3; AC-08-12, 13, 15, 17, 18): dò → sửa → chạy thử →
// lưu → đưa vào base → Fetch → tin cậy lại → session `implement` chạy check.
import type * as childProcess from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { ApiOutput, TrustInfo } from '@aidev/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { builtInWorkflowsDir, echoScript } from '../src/index.ts';
import { boot, commit, git, put } from './project-engine.ts';

/** File chạy của mọi tiến trình engine mở. */
const spawned = vi.hoisted(() => [] as string[]);
vi.mock('node:child_process', async (load) => {
  const real = await load<typeof childProcess>();
  const spawn = (...args: Parameters<typeof real.spawn>) => (spawned.push(args[0]), real.spawn(...args));
  return { ...real, spawn, default: { ...real, spawn } };
});
afterEach(() => void vi.restoreAllMocks());

const TIMEOUT = 180_000;
const YAML = 'schema: aidev/checks@1\r\nchecks:\n  unit: { run: git --version, timeout: 60 }\n';
const WORKFLOWS = builtInWorkflowsDir({ isPackaged: false, resourcesPath: '' }) as string;
const IMPLEMENT = Object.fromEntries(['implement.yaml', 'prompts/plan.md', 'prompts/implement.md', 'prompts/ghi-nho.md'].map((f) => [f, fs.readFileSync(path.join(WORKFLOWS, f), 'utf8')]));

/** Agent giả: bước sửa code ghi một file, bước chỉ đọc thì không. */
const codes: typeof echoScript = (input) => {
  if (input.profile === 'workspace-write') put(input.cwd, { 'b.txt': 'sửa\n' });
  return echoScript(input);
};

async function open(files: Record<string, string>) {
  const e = await boot(files, { workflows: IMPLEMENT, script: codes });
  const at = { projectId: e.projectId };
  const checks = () => e.ok<ApiOutput<'project.checks'>>('query', 'project.checks', at);
  const trustInfo = () => e.ok<TrustInfo>('query', 'project.trustInfo', at);
  const propose = () => e.ok<ApiOutput<'project.proposeChecks'>>('query', 'project.proposeChecks', at);
  const check = (yaml: string) => e.ok<ApiOutput<'project.checkDraft'>>('query', 'project.checkDraft', { ...at, yaml });
  const trial = (yaml: string, confirmedHash: string, configSha: string) => e.send('command', 'project.selfTestChecks', { ...at, draft: { yaml, confirmedHash, configSha } });
  const tested = () => e.engine().services.db.prepare("SELECT payload_json AS p FROM events WHERE type = 'checks_draft_tested' ORDER BY id").all<{ p: string }>().map((r) => JSON.parse(r.p) as unknown);
  return { ...e, at, checks, trustInfo, propose, check, trial, tested };
}

describe('đề xuất checks.yaml trên engine thật (T-08-34)', () => {
  it('AC-08-12, AC-08-13: dò ở commit cấu hình; không chạy gì ngoài git, không mở kết nối mạng; file sửa mà chưa commit không đổi đề xuất', async () => {
    const e = await open({ 'package.json': '{"scripts":{"test":"vitest","lint":"eslint ."}}', 'pnpm-lock.yaml': '' });
    const connect = vi.spyOn(net.Socket.prototype, 'connect');
    spawned.length = 0;
    const first = await e.propose();
    expect([...new Set(spawned.map((f) => path.basename(f).replace(/\.exe$/i, '')))]).toEqual(['git']);
    expect(connect).not.toHaveBeenCalled();
    const draft = await e.check(first.yaml);
    expect([draft.errors, draft.commands.map((c) => [c.check, c.field, c.command])]).toEqual([[], [
      ['unit', 'setup', 'pnpm install --frozen-lockfile'], ['unit', 'run', 'pnpm test'], ['lint', 'setup', 'pnpm install --frozen-lockfile'], ['lint', 'run', 'pnpm run lint'],
    ]]);
    put(e.repo, { 'package.json': '{"scripts":{"test":"vitest","build":"x"}}' });
    expect(await e.propose()).toEqual(first);
  }, TIMEOUT);

  it('AC-08-15, AC-08-16: chạy thử ở commit cấu hình có event; bản nháp đổi sau khi xác nhận → conflict, không tiến trình nào chạy; không đổi tin cậy', async () => {
    const e = await open({});
    const before = await e.trustInfo();
    const { configSha } = await e.propose();
    const { draftHash } = await e.check(YAML);
    spawned.length = 0;
    expect(await e.trial(YAML.replace('60', '61'), draftHash, configSha)).toMatchObject({ ok: false, error: { code: 'conflict', reason: 'draft_changed' } });
    expect([spawned, e.tested()]).toEqual([[], []]);
    expect(await e.trial(YAML, draftHash, configSha)).toMatchObject({ ok: true, output: { headSha: configSha, results: [{ name: 'unit', status: 'passed' }] } });
    expect(e.tested()).toEqual([{ projectId: e.projectId, configSha, draftHash, results: [{ name: 'unit', status: 'passed' }] }]);
    expect(await e.trustInfo()).toEqual(before);
    expect(git(e.repo, 'worktree', 'list').split('\n')).toHaveLength(1);
  }, TIMEOUT);

  it.runIf(process.platform === 'win32')('AC-08-12: repo có gradlew.bat → chạy thử `unit` đạt', async () => {
    const e = await open({ 'gradlew.bat': '@echo ok %*\r\n', gradlew: '#!/bin/sh\necho ok\n', 'build.gradle': 'plugins {}\n' });
    const { yaml, configSha } = await e.propose();
    const { commands, draftHash } = await e.check(yaml);
    expect(commands.find((c) => c.field === 'run')).toMatchObject({ check: 'unit', repoFile: 'gradlew.bat', command: expect.stringContaining('gradlew.bat') });
    expect(await e.trial(yaml, draftHash, configSha)).toMatchObject({ ok: true, output: { results: [{ name: 'unit', status: 'passed' }] } });
  }, TIMEOUT);

  it('AC-08-17, AC-08-18: lưu → đưa vào base → Fetch → cần tin cậy lại đúng các lệnh đó → tin cậy → session `implement` chạy check của file', async () => {
    const e = await open({});
    const confirm = async () => {
      const { configSha, commandsHash } = await e.trustInfo();
      return e.ok('command', 'project.trust', { ...e.at, configSha, commandsHash });
    };
    await confirm();
    expect(await e.checks()).toMatchObject({ problem: 'missing', inWorkdir: false });
    const save = { ...e.at, yaml: YAML, draftHash: (await e.check(YAML)).draftHash };
    expect(await e.ok('command', 'project.writeChecksDraft', save)).toEqual({ path: '.aidev/checks.yaml' });
    expect(fs.readFileSync(path.join(e.repo, '.aidev', 'checks.yaml'), 'utf8')).toBe(YAML);
    expect(git(e.repo, 'status', '--porcelain', '-uall')).toBe('?? .aidev/checks.yaml');
    expect(await e.checks()).toMatchObject({ problem: 'missing', inWorkdir: true });
    expect(await e.send('command', 'project.writeChecksDraft', save)).toMatchObject({ ok: false, error: { code: 'conflict', reason: 'checks_exists' } });

    const sha = commit(e.repo, {});
    git(e.repo, 'push', '-q', 'origin', 'main');
    e.hook.skew += 61_000;
    expect(await e.ok('command', 'project.fetch', e.at)).toMatchObject({ project: { trust: { state: 'needs_retrust' } } });
    const info = await e.trustInfo();
    expect(info).toMatchObject({ configSha: sha });
    expect(JSON.stringify(info)).toContain('git --version');
    expect((await e.blocked('implement', { request: 'sửa' }))?.code).toBe('trust_required');
    await confirm();

    const id = await e.create('implement', { request: 'sửa' });
    const run = () => e.engine().services.db.prepare("SELECT state, output_json AS out FROM step_runs WHERE session_id = ? AND step_id = 'test'").get<{ state: string; out: string | null }>(id);
    await vi.waitFor(() => expect([run()?.state, e.state(id), e.errors]).toEqual(['passed', 'waiting', []]), { timeout: 60_000, interval: 50 });
    expect(JSON.parse(run()?.out ?? '{}')).toMatchObject({ results: [{ name: 'unit', status: 'passed' }] });
  }, TIMEOUT);
});
