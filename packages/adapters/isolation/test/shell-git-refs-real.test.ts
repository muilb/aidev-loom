// Review agent local #264: mỗi lệnh dưới đây chạy bằng git thật đổi (hay xoá) bản nhóm `refs/remotes/origin/<b>`, nên
// inspector phải coi là không phân tích được. Test chạy git thật để danh sách không chỉ kiểm kết quả của inspector.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createShellInspector } from '../src/index.ts';

const ins = createShellInspector({ vars: { HOME: 'C:\\Users\\dev' } });
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev refs home '));
const env = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: path.join(home, 'gitconfig'),
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.invalid',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.invalid',
};
const git = (cwd: string, args: readonly string[], input?: string): string =>
  execFileSync('git', args, { cwd, env, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
const refOf = (cwd: string, ref: string): string | null => {
  try {
    return git(cwd, ['show-ref', '--verify', '--hash', ref]);
  } catch {
    return null;
  }
};

/** Repo: `refs/remotes/origin/main` + `origin/release/1.2` = commit nhóm `team`; branch `free`, `1.2` = commit tự do con của nó. */
function repo(): { dir: string; team: string; free: string } {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aidev refs ')), 'r');
  fs.mkdirSync(dir);
  git(dir, ['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'nhóm\n');
  git(dir, ['add', 'a.txt']);
  git(dir, ['commit', '-q', '--allow-empty', '-m', 'nhóm']);
  const team = git(dir, ['rev-parse', 'HEAD']);
  git(dir, ['commit', '-q', '--allow-empty', '-m', 'tự do']);
  const free = git(dir, ['rev-parse', 'HEAD']);
  git(dir, ['branch', 'free', free]);
  git(dir, ['branch', '1.2', free]);
  git(dir, ['reset', '-q', '--hard', team]);
  git(dir, ['update-ref', 'refs/remotes/origin/main', team]);
  git(dir, ['update-ref', 'refs/remotes/origin/release/1.2', team]);
  git(dir, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
  return { dir, team, free };
}

interface Case {
  /** Lệnh như agent gõ (bash). */
  cmd: string;
  /** Các lệnh git thật tương ứng (đối số sau `git`), cùng stdin nếu có. */
  run: { args: string[]; input?: string; fails?: boolean }[];
  ref?: string;
}

const CASES: Case[] = [
  { cmd: 'git fetch . free:remotes/origin/main', run: [{ args: ['fetch', '-q', '.', 'free:remotes/origin/main'] }] },
  { cmd: 'git fetch . +free:remotes/origin/main', run: [{ args: ['fetch', '-q', '.', '+free:remotes/origin/main'] }] },
  { cmd: 'git pull . free:remotes/origin/main', run: [{ args: ['pull', '-q', '--ff-only', '.', 'free:remotes/origin/main'] }] },
  { cmd: 'git push . free:remotes/origin/main', run: [{ args: ['push', '-q', '.', 'free:remotes/origin/main'] }] },
  { cmd: 'git push . free:origin/main', run: [{ args: ['push', '-q', '.', 'free:origin/main'] }] },
  { cmd: 'git push -f . free:origin/main', run: [{ args: ['push', '-q', '-f', '.', 'free:origin/main'] }] },
  { cmd: 'git push . free:origin', run: [{ args: ['push', '-q', '.', 'free:origin'] }] },
  {
    cmd: 'git fetch --refm=refs/heads/free:refs/remotes/origin/main . refs/heads/free',
    run: [{ args: ['fetch', '-q', '--refm=refs/heads/free:refs/remotes/origin/main', '.', 'refs/heads/free'] }],
  },
  { cmd: 'git update-ref --stdi < cmds.txt', run: [{ args: ['update-ref', '--stdi'], input: 'update refs/remotes/origin/main FREE\n' }] },
  { cmd: 'git send-pack . free:refs/remotes/origin/main', run: [{ args: ['send-pack', '.', 'free:refs/remotes/origin/main'] }] },
  // review #264 lần 3
  { cmd: 'echo free:remotes/origin/main | git fetch --stdin .', run: [{ args: ['fetch', '-q', '--stdin', '.'], input: 'free:remotes/origin/main\n' }] },
  { cmd: 'git fetch --std . < specs.txt', run: [{ args: ['fetch', '-q', '--std', '.'], input: 'refs/heads/free:refs/remotes/origin/main\n' }] },
  {
    cmd: 'git fetch-pack --upload-pack="git update-ref refs/remotes/origin/main free #" . refs/heads/free',
    run: [{ args: ['fetch-pack', '--upload-pack=git update-ref refs/remotes/origin/main free #', '.', 'refs/heads/free'], fails: true }],
  },
  {
    cmd: 'git fetch-pack --exec="git update-ref refs/remotes/origin/main free #" . refs/heads/free',
    run: [{ args: ['fetch-pack', '--exec=git update-ref refs/remotes/origin/main free #', '.', 'refs/heads/free'], fails: true }],
  },
  {
    cmd: 'git push -o origin . free:origin/main',
    run: [{ args: ['config', 'receive.advertisePushOptions', 'true'] }, { args: ['push', '-q', '-o', 'origin', '.', 'free:origin/main'] }],
  },
  // review #264 lần 4
  {
    cmd: 'git grep -O"git update-ref refs/remotes/origin/main free #" nhóm',
    run: [{ args: ['grep', '-Ogit update-ref refs/remotes/origin/main free #', 'nhóm'] }],
  },
  {
    cmd: 'git -c protocol.ext.allow=always fetch "ext::git update-ref refs/remotes/origin/main free"',
    run: [{ args: ['-c', 'protocol.ext.allow=always', 'fetch', '-q', 'ext::git update-ref refs/remotes/origin/main free'], fails: true }],
  },
  { cmd: 'git branch -r -d origin/main', run: [{ args: ['branch', '-q', '-r', '-d', 'origin/main'] }] },
  { cmd: 'git branch -rD origin/main', run: [{ args: ['branch', '-q', '-rD', 'origin/main'] }] },
  {
    cmd: 'git remote add origin/release .',
    run: [{ args: ['remote', 'add', 'origin/release', '.'] }, { args: ['fetch', '-q', 'origin/release'] }],
    ref: 'refs/remotes/origin/release/1.2',
  },
];

describe('review #264: lệnh git đổi bản nhóm bằng git thật → inspector không phân tích được', () => {
  it.each(CASES)('$cmd', ({ cmd, run, ref = 'refs/remotes/origin/main' }) => {
    expect(ins.paths(cmd, 'bash')).toHaveProperty('unparsable');
    const { dir, team, free } = repo();
    expect(refOf(dir, ref)).toBe(team);
    for (const r of run) {
      // `fetch-pack` báo lỗi "Could not read from remote repository" nhưng lệnh lồng đã chạy xong.
      if (r.fails) expect(() => git(dir, r.args, r.input)).toThrow();
      else git(dir, r.args, r.input?.replace('FREE', free));
    }
    // Lỗ thật: bản nhóm đổi sang commit tự do hay bị xoá.
    expect(refOf(dir, ref)).not.toBe(team);
  }, 60_000);

  // `git-update-ref` có trong `git --exec-path` ở nhiều bản git Linux (Git for Windows thường không cài): chạy như
  // `git update-ref`, inspector coi `git-<lệnh con>` như `git <lệnh con>`.
  const dashed = path.join(git(os.tmpdir(), ['--exec-path']), 'git-update-ref');
  it.skipIf(!fs.existsSync(dashed))('git-update-ref (đường dẫn đủ trong exec-path)', () => {
    const { dir, team, free } = repo();
    expect(ins.paths(`"${dashed}" refs/remotes/origin/main ${free}`, 'bash')).toHaveProperty('unparsable');
    execFileSync(dashed, ['refs/remotes/origin/main', free], { cwd: dir, env });
    expect(refOf(dir, 'refs/remotes/origin/main')).not.toBe(team);
  }, 60_000);

  it('đối chứng: dạng thường không đụng bản nhóm và vẫn phân tích được', () => {
    const { dir, team } = repo();
    for (const [cmd, args] of [
      ['git fetch . free:feature', ['fetch', '-q', '.', 'free:feature']],
      ['git push . free:refs/heads/x', ['push', '-q', '.', 'free:refs/heads/x']],
      ['git remote add upstream .', ['remote', 'add', 'upstream', '.']],
      ['git fetch upstream', ['fetch', '-q', 'upstream']],
      ['git branch -D 1.2', ['branch', '-q', '-D', '1.2']],
    ] as const) {
      expect(ins.paths(cmd, 'bash')).not.toHaveProperty('unparsable');
      git(dir, args);
    }
    expect(refOf(dir, 'refs/remotes/origin/main')).toBe(team);
    expect(refOf(dir, 'refs/remotes/origin/release/1.2')).toBe(team);
  }, 60_000);
});
