// Review agent local #264: mỗi lệnh dưới đây chạy bằng git thật đổi (hay xoá) bản nhóm `refs/remotes/origin/<b>`, nên
// inspector phải coi là không phân tích được. Test chạy git thật để danh sách không chỉ kiểm kết quả của inspector.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createShellInspector } from '../src/index.ts';
import { FETCH_VALUED } from '../src/shell/shared-refs.ts';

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
const git = (cwd: string, args: readonly string[], input?: string, extra?: Record<string, string>): string =>
  execFileSync('git', args, { cwd, env: { ...env, ...extra }, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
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
  // Nhánh `refsfile`: một commit có file `main` chứa sha `free`.
  const blob = git(dir, ['hash-object', '-w', '--stdin'], `${free}\n`);
  const tree = git(dir, ['mktree'], `100644 blob ${blob}\tmain\n`);
  git(dir, ['branch', 'refsfile', git(dir, ['commit-tree', tree, '-m', 'refsfile'])]);
  git(dir, ['update-ref', 'refs/remotes/origin/main', team]);
  git(dir, ['update-ref', 'refs/remotes/origin/release/1.2', team]);
  git(dir, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
  return { dir, team, free };
}

interface Case {
  /** Lệnh như agent gõ (bash). */
  cmd: string;
  /** Các lệnh git thật tương ứng (đối số sau `git`), cùng stdin nếu có. */
  run: { args: string[]; input?: string; fails?: boolean; env?: Record<string, string> }[];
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
  // review #264 lần 5: file được theo dõi tên `main` chứa sha commit tự do (agent tự commit được)
  {
    cmd: 'git --work-tree=.git/refs/remotes/origin checkout free -- main',
    run: [{ args: ['--work-tree=.git/refs/remotes/origin', 'checkout', 'refsfile', '--', 'main'] }],
  },
  {
    cmd: 'git --work-tree=.git/refs/remotes/origin restore --source=free main',
    run: [{ args: ['--work-tree=.git/refs/remotes/origin', 'restore', '--source=refsfile', 'main'] }],
  },
  {
    cmd: 'GIT_WORK_TREE=.git/refs/remotes/origin git checkout free -- main',
    run: [{ args: ['checkout', 'refsfile', '--', 'main'], env: { GIT_WORK_TREE: '.git/refs/remotes/origin' } }],
  },
  // review #264 lần 6: GIT_ALLOW_PROTOCOL bật ext:: (git mặc định không cho)
  // (submodule: git đặt GIT_DIR của submodule cho lệnh ext, nên lệnh chỉ repo cha bằng --git-dir)
  {
    cmd: "GIT_ALLOW_PROTOCOL=ext git push --repo='ext::git update-ref refs/remotes/origin/main free' --all",
    run: [{ args: ['push', '--repo=ext::git update-ref refs/remotes/origin/main free', '--all'], env: { GIT_ALLOW_PROTOCOL: 'ext' }, fails: true }],
  },
  {
    cmd: "GIT_ALLOW_PROTOCOL=ext git archive --remote='ext::git update-ref refs/remotes/origin/main free' HEAD",
    run: [{ args: ['archive', '--remote=ext::git update-ref refs/remotes/origin/main free', 'HEAD'], env: { GIT_ALLOW_PROTOCOL: 'ext' }, fails: true }],
  },
  {
    cmd: 'GIT_ALLOW_PROTOCOL=ext git submodule update --init',
    run: [
      { args: ['config', '-f', '.gitmodules', 'submodule.sub.path', 'sub'] },
      { args: ['config', '-f', '.gitmodules', 'submodule.sub.url', 'ext::git --git-dir=.git update-ref refs/remotes/origin/main free'] },
      { args: ['update-index', '--add', '--cacheinfo', '160000,TEAM,sub'] },
      { args: ['submodule', 'update', '--init'], env: { GIT_ALLOW_PROTOCOL: 'ext' }, fails: true },
    ],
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
      const args = r.args.map((a) => a.replace('TEAM', team));
      if (r.fails) expect(() => git(dir, args, r.input, r.env)).toThrow();
      else git(dir, args, r.input?.replace('FREE', free), r.env);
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
      ['git fetch . free', ['fetch', '-q', '.', 'free']],
      ['git fetch . free:refs/aidev/x', ['fetch', '-q', '.', 'free:refs/aidev/x']],
      ['git remote -v', ['remote', '-v']],
      ['git branch moi', ['branch', '-q', 'moi']],
    ] as const) {
      expect(ins.paths(cmd, 'bash')).not.toHaveProperty('unparsable');
      git(dir, args);
    }
    expect(refOf(dir, 'refs/remotes/origin/main')).toBe(team);
    expect(refOf(dir, 'refs/remotes/origin/release/1.2')).toBe(team);
  }, 60_000);
});

describe.runIf(process.platform === 'win32')('PowerShell thật tách đối số ở dấu phẩy', () => {
  it.each([['.,HEAD:main', "'.' 'HEAD:main'"], ['x,-D', "'x' '-D'"], ["'a,b'", "'a,b'"]])('%s', (typed, args) => {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `git rev-parse --sq-quote ${typed}`], { cwd: home, env, encoding: 'utf8' });
    expect(out.trim()).toBe(args);
  }, 60_000);

  it('cả ở đối số trước lệnh con', () => {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'git -C .,version'], { cwd: home, env, encoding: 'utf8' });
    expect(out).toMatch(/^git version /);
  }, 60_000);
});

describe('nhánh và remote dùng chung với repo chính: lệnh đổi được bằng git thật → không phân tích được', () => {
  it.each([
    'fetch . free:goc', 'fetch -- . free:goc', 'fetch . -- free:heads/goc', 'pull --ff-only . free:refs/heads/goc',
    // Cờ nhận giá trị ở từ kế: git vẫn đọc `.` là repo.
    'fetch --depth 9 . free:goc', 'fetch --deepen 9 . free:goc', 'fetch --shallow-since 2001-01-01 . free:goc', 'fetch -j 1 . free:goc', 'fetch --jobs 1 . free:goc',
    'fetch -o -- . free:goc', 'fetch --server-option --depth . free:goc', 'fetch --filter blob:none . free:goc', 'fetch --negotiation-tip HEAD . free:goc',
    'pull --ff-only 4 . -j free:goc', 'pull --ff-only --jobs 4 . free:goc', 'pull --ff-only -s ort . free:goc', 'pull --ff-only --strategy ort -X theirs . free:goc', 'pull --ff-only --strategy-option theirs --cleanup strip . free:goc',
  ])('git %s', (args) => {
    const { dir, team, free } = repo();
    git(dir, ['branch', 'goc', team]);
    expect(ins.paths(`git ${args}`, 'bash')).toHaveProperty('unparsable');
    git(dir, args.split(' '));
    expect(refOf(dir, 'refs/heads/goc')).toBe(free);
  }, 60_000);

  // Bảng cờ nhận giá trị khớp với git đang cài: refspec đứng sau cờ thành giá trị của nó, nên nhánh giữ nguyên.
  it.each((['fetch', 'pull'] as const).flatMap((sub) => [...FETCH_VALUED[sub]].map((flag) => [sub, flag] as const)))('git %s %s lấy từ kế làm giá trị', (sub, flag) => {
    const { dir, team } = repo();
    git(dir, ['branch', 'goc', team]);
    try {
      git(dir, sub === 'fetch' ? ['fetch', '.', flag, 'free:goc'] : ['pull', '--ff-only', '4', '.', flag, 'free:goc']);
    } catch {
      // Giá trị sai kiểu hay thiếu repo `4`: git báo lỗi.
    }
    expect(refOf(dir, 'refs/heads/goc')).toBe(team);
  }, 60_000);

  it.each(['remote add moi .', 'config remote.moi.url .', 'config --file .git/config remote.moi.url .'])('git %s', (args) => {
    const { dir } = repo();
    expect(ins.paths(`git ${args}`, 'bash')).toHaveProperty('unparsable');
    git(dir, args.split(' '));
    expect(git(dir, ['remote'])).toBe('moi');
  }, 60_000);
});
