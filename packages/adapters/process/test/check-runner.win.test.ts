// T-08-02: CheckRunner với ProcessRunner thật trên Windows (cmd.exe /d /v:off /s /c — ADR-006).
import fs from 'node:fs';
import path from 'node:path';
import type { CheckDef, CheckRunRequest } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { createCheckRunners, createProcessRunner, sharedCacheDir } from '../src/index.ts';
import { PRINT, tempDir } from './helpers.ts';

const win = process.platform === 'win32';

function make() {
  const home = tempDir('check win ');
  const worktree = tempDir('check win wt ');
  const runner = createCheckRunners({ aidevHome: home, processRunner: createProcessRunner() }).at(path.join(home, 'out'));
  const run = (def: Partial<CheckDef>, extra: Partial<CheckRunRequest> = {}, signal?: AbortSignal) =>
    runner.run(
      {
        projectId: 'p1',
        sessionSeq: 1,
        worktree,
        def: { name: 'c', run: 'exit /b 0', timeoutSec: 60, continueOnFail: false, retryOnFlaky: 0, ...def },
        cacheDirs: [],
        sharedCache: {},
        ...extra,
      },
      signal,
    );
  return { home, worktree, run };
}

describe.runIf(win)('CheckRunner thật qua cmd.exe (Windows)', () => {
  it('exit /b 0 → passed; exit /b 1 → failed; exit /b 2 → env_error sau 3 lần', async () => {
    const t = make();
    expect((await t.run({ run: 'exit /b 0' })).status).toBe('passed');
    expect((await t.run({ run: 'exit /b 1' })).status).toBe('failed');
    const env = await t.run({ run: 'exit /b 2' });
    expect(env.status).toBe('env_error');
    expect(fs.readFileSync(env.outputPath, 'utf8').match(/# run #/g)).toHaveLength(3);
  });

  it('AC-08-08: in JSON summary rồi exit 1 → failed, summary vẫn hiển thị', async () => {
    const t = make();
    const r = await t.run({ run: 'echo {"summary":"412 passed"}& exit /b 1' });
    expect(r).toMatchObject({ status: 'failed', exitCode: 1, summary: '412 passed' });
  });

  it('R1b: biến shared_cache tới được lệnh check', async () => {
    const t = make();
    const r = await t.run({ run: 'echo %npm_config_cache%& exit /b 1' }, { sharedCache: { npm_config_cache: 'npm' } });
    expect(r.findings[0]?.message).toContain(sharedCacheDir(t.home, 'p1', 'npm'));
  });

  it('output quá 10 MB → failed lý do output_limit', async () => {
    const t = make();
    const r = await t.run({ run: `"${process.execPath}" "${PRINT}" bytes ${String(11 * 1024 * 1024)} 0` });
    expect(r).toMatchObject({ status: 'failed', reason: 'output_limit' });
  });

  it('timeout → failed lý do timeout', async () => {
    const t = make();
    const r = await t.run({ run: `"${process.execPath}" -e "setTimeout(()=>{},60000)"`, timeoutSec: 1 });
    expect(r).toMatchObject({ status: 'failed', reason: 'timeout' });
  });

  it('huỷ giữa chừng → cancelled', async () => {
    const t = make();
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 500);
    const r = await t.run({ run: `"${process.execPath}" -e "setTimeout(()=>{},60000)"` }, {}, ac.signal);
    expect(r.status).toBe('cancelled');
  });
});
