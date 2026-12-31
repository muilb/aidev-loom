import type { TrustCommand } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { type ConfigGitPort, commandsHash, configRef, retrust, trustDiff, trustInfoDiff } from '../src/index.ts';

const unit: TrustCommand = { kind: 'check.run', name: 'unit', run: 'pnpm test', file: '.aidev/checks.yaml' };
const unit2: TrustCommand = { ...unit, run: 'pnpm test:all' };
const guard: TrustCommand = { kind: 'guard.run', name: 'g', run: 'node g.js', file: '.aidev/guards.yaml' };
const review = (commands: TrustCommand[]) => ({ commands, commandsHash: commandsHash(commands) });

describe('service-config — tin cậy lại (F12 R2b, INV-21; T-12-15)', () => {
  it('chưa từng tin cậy → không cần tin cậy lại, không diff', () => {
    expect(retrust('p', { trustedCommandsHash: null, trustedCommands: [], currentCommandsHash: null }, review([unit]))).toEqual({ needsRetrust: false, diff: null });
  });

  it('tập lệnh khác tập đã tin cậy lần đầu → diff; đọc lại cùng tập → vẫn needs_retrust nhưng không diff lặp', () => {
    const rec = { trustedCommandsHash: commandsHash([unit, guard]), trustedCommands: [unit, guard], currentCommandsHash: commandsHash([unit, guard]) };
    const first = retrust('p', rec, review([unit2]));
    expect(first).toEqual({ needsRetrust: true, diff: { projectId: 'p', added: [], changed: [{ before: unit, after: unit2 }], removed: [guard] } });
    expect(retrust('p', { ...rec, currentCommandsHash: commandsHash([unit2]) }, review([unit2]))).toEqual({ needsRetrust: true, diff: null });
  });

  it('đổi thứ tự khai báo không đổi hash → không cần tin cậy lại', () => {
    const rec = { trustedCommandsHash: commandsHash([unit, guard]), trustedCommands: [unit, guard], currentCommandsHash: null };
    expect(retrust('p', rec, review([guard, unit]))).toEqual({ needsRetrust: false, diff: null });
  });

  it('trustInfoDiff: mỗi file hỏi git một lần; git lỗi → commit cấu hình, tác giả rỗng', async () => {
    const calls: string[] = [];
    const git: Pick<ConfigGitPort, 'lastCommit'> = {
      lastCommit: async (_r, _s, file) => {
        calls.push(file);
        if (file.endsWith('guards.yaml')) throw new Error('shallow');
        return { sha: 'a'.repeat(40), author: 'An <an@example.com>' };
      },
    };
    const sha = 'b'.repeat(40);
    const out = await trustInfoDiff(git, '/r', sha, trustDiff('p', [unit, guard], [unit2, { ...unit, name: 'lint' }]));
    expect(out.changed[0]?.lastCommit).toEqual({ sha: 'a'.repeat(40), author: 'An <an@example.com>' });
    expect(out.added[0]?.lastCommit.sha).toBe('a'.repeat(40));
    expect(out.removed[0]?.lastCommit).toEqual({ sha, author: '' });
    expect(calls.sort()).toEqual(['.aidev/checks.yaml', '.aidev/guards.yaml']);
  });

  it('commit cấu hình (02 §3.9): ngoài session theo lần fetch; có commit đã chốt của session (T-10-08) → đúng commit đó', () => {
    const p = { remote: 'https://example.com/r.git', baseBranch: 'main', lastFetchAt: null };
    expect(configRef(p)).toBe('refs/heads/main');
    expect(configRef({ ...p, lastFetchAt: 1 })).toBe('refs/remotes/origin/main');
    expect(configRef({ ...p, baseBranch: null })).toBe('HEAD');
    expect(configRef({ ...p, lastFetchAt: 1, configAt: 'b'.repeat(40) })).toBe('b'.repeat(40));
  });
});
