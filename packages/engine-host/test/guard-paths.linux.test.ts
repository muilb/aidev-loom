// T-06-71: AC-06-61 — bộ dò lệnh shell và luật đường dẫn nối với nhau trên hệ file Linux thật.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createShellInspector } from '@aidev/adapter-isolation';
import { createToolGuard, hostGuardEnv } from '@aidev/kernel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { shellVars } from '../src/shell-inspector.ts';

describe.skipIf(process.platform !== 'linux')('AC-06-61: lệnh shell của agent trên Linux', () => {
  let root = '';
  const at = (...p: string[]): string => path.join(root, ...p);
  const run = async (command: string, readScope: 'worktree' | 'unrestricted' = 'worktree'): Promise<string> => {
    const shell = createShellInspector({ vars: shellVars({ HOME: at('home') }, at('home')), platform: 'linux' });
    const guard = createToolGuard({ profile: 'workspace-write', worktree: at('wt'), aidevHome: at('aidev'), readScope, shell, host: { ...hostGuardEnv('linux'), home: at('home') } });
    const d = await guard({ tool: 'Bash', input: { command } });
    return d.decision === 'deny' ? d.rule : 'pass';
  };
  beforeAll(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'guard-shell-')));
    for (const d of ['wt/src', 'home/.ssh', 'out/sub']) fs.mkdirSync(at(d), { recursive: true });
    for (const f of ['wt/s.txt', 'wt/src/a.ts', 'out/s.txt', 'home/.ssh/id_rsa']) fs.writeFileSync(at(f), f);
    fs.symlinkSync('../out/sub', at('wt/link'));
  });
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it('lệnh trong worktree thì qua', async () => {
    for (const c of ['cat src/a.ts', `cat ${at('wt/s.txt')}`, 'cd src && cat ../s.txt', 'mkdir -p build && cd build && cat ../s.txt', 'cat src/a.ts > /dev/null', 'grep -r x src']) expect(await run(c), c).toBe('pass');
  });

  it('đường dẫn không xác định được hoặc nằm ngoài worktree → chặn', async () => {
    for (const c of ['cat link/../s.txt', `cat ${at('wt')}/link/../s.txt`, 'cd link/.. && cat s.txt']) {
      expect(await run(c), c).toBe('parse');
      expect(await run(c, 'unrestricted'), c).toBe('parse');
    }
    expect(await run('cd link && cat ../s.txt')).toBe('readScope');
    expect(await run('cd link && cat ../s.txt', 'unrestricted')).toBe('parse');
    expect(await run('echo x > link/new', 'unrestricted')).toBe('readScope');
  });

  it('mục nhạy cảm ở home → chặn', async () => {
    for (const c of ['cat ~/.ssh/id_rsa', 'cat $HOME/.ssh/id_rsa', 'cat "${HOME}"/.ssh/id_rsa', 'cd && cat .ssh/id_rsa', `cat ${at('home')}/.ssh/id_rsa`]) expect(await run(c, 'unrestricted'), c).toBe('sensitive');
    for (const p of ['/proc/self/root', `/proc/${process.pid}/root`]) expect(await run(`cat ${p}${at('home/.ssh/id_rsa')}`, 'unrestricted'), p).toBe('parse');
    for (const c of ['cat /proc/self/cwd/s.txt', 'cat /dev/fd/3', 'cat /proc/self/fd/3']) expect(await run(c, 'unrestricted'), c).toBe('parse');
    for (const c of ['HOME=~/.ssh; cat ~/id_rsa', 'H=~/.ssh; h=/tmp; cat $H/x']) expect(await run(c, 'unrestricted'), c).toBe('shell');
  });
});
