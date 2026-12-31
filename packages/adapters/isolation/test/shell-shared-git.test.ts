// T-06-54: lệnh con git phải là lệnh có thật (alias → không phân tích được); lệnh xoá / ghi đè nhánh, tag, stash và dọn kho object
// dùng chung với repo chính cũng vậy, ở mọi `readScope`. Git thường ngày trong worktree của session vẫn chạy.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createShellInspector } from '../src/index.ts';
import { knownSub } from '../src/shell/shared-refs.ts';

type Shell = 'bash' | 'powershell';
const inspector = createShellInspector({ vars: { HOME: 'C:\\Users\\dev', USERPROFILE: 'C:\\Users\\dev' } });
const denied = (cmd: string, shell: Shell): boolean => 'unparsable' in inspector.paths(cmd, shell);
const both = (cmds: string[]): [Shell, string][] => cmds.flatMap((c) => [['bash', c], ['powershell', c]] as [Shell, string][]);

describe('T-06-54: alias git → không phân tích được', () => {
  it.each(both([
    'git p', 'git co main', 'git p origin HEAD', 'git Status', 'git PUSH', 'git -C src p', 'git --no-pager p', 'git send-email x', 'git replay x', 'cmd /c git p',
  ]))('%s: %s', (shell, c) => expect(denied(c, shell)).toBe(true));

  it.each([
    'HOME=. git status', 'export HOME=.; git status', 'env HOME=. git fetch', 'XDG_CONFIG_HOME=cfg git lfs ls-files', 'GIT_COMMON_DIR=x git status', 'timeout 5 git p',
    'setsid git p', "bash -c 'git p'", 'x=p; git $x', 'git() { ls; }; git status', 'function git { ls; }; git status', 'cmd /c "set HOME=.& git status"', 'HOME=. setsid git status',
  ])('Bash: %s', (c) => expect(denied(c, 'bash')).toBe(true));

  it.each([
    "$env:HOME='.'; git status", "$env:XDG_CONFIG_HOME = 'cfg'; git status", 'Set-Item env:HOME .; git status', "[Environment]::SetEnvironmentVariable('HOME','.'); git status",
    "[Environment]::SetEnvironmentVariable('GIT_CONFIG_COUNT','1')", "[Environment]::SetEnvironmentVariable($n,'1')", "$env:GIT_COMMON_DIR='x'", 'Set-Item env:GIT_COMMON_DIR x',
    '% { git p }', 'function git { ls }; git status', '1 | % { gh @a }', '% -End { gh @input }', '% { gh $x }',
  ])('PowerShell: %s', (c) => expect(denied(c, 'powershell')).toBe(true));

  it('git của máy có các lệnh con được phép, nên alias trùng tên không có tác dụng', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev alias '));
    const run = (args: string[]): string => {
      try {
        return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (err) {
        return String((err as { stderr?: unknown }).stderr);
      }
    };
    run(['init', '-q']);
    const real = new Set(run(['--list-cmds=main,others']).split(/\s+/));
    expect([...real].filter(knownSub).length).toBeGreaterThan(90);
    for (const n of ['status', 'commit', 'stash', 'worktree', 'rebase', 'bisect', 'submodule']) expect(real.has(n), n).toBe(true);
    run(['config', 'alias.status', '!echo ALIAS']);
    run(['config', 'alias.la', '!echo ALIAS']);
    expect(run(['status'])).not.toContain('ALIAS');
    expect(run(['la'])).toContain('ALIAS');
  }, 60_000);
});

describe('T-06-54: xoá / ghi đè nhánh, tag, stash, kho object chung → không phân tích được', () => {
  it.each(both([
    'git branch -d x', 'git branch -D x', 'git branch -qD x', 'git branch --delete x', 'git branch --del x', 'git branch -m x', 'git branch -M a b', 'git branch --move a b',
    'git branch -f main HEAD', 'git branch --force main HEAD', 'git branch -C a b', 'git -C src branch -D x', 'git checkout -B main', 'git checkout -fB main HEAD',
    'git switch -C main', 'git switch --force-create main', 'git switch --force-c main', 'git tag -d v1', 'git tag --delete v1', 'git tag -f v1', 'git tag -af v1',
    'git stash pop', 'git stash drop', 'git stash clear', 'git stash branch x', 'git stash export --to-ref refs/heads/x', 'git reflog expire --expire=now --all',
    'git reflog delete x', 'git gc', 'git gc --prune=now', 'git prune', 'git repack -ad', 'git maintenance run', 'git worktree remove abc', 'git worktree prune',
    'git worktree move a b', 'git worktree repair', 'git worktree unlock a', 'git worktree add -B x sub', 'git worktree add -f sub main', 'git update-ref refs/heads/x HEAD',
    'git update-ref -d refs/heads/x', 'git update-ref -d HEAD', 'git update-ref refs/Heads/x HEAD', 'git update-ref refs/stash HEAD', 'git update-ref main-worktree/HEAD HEAD',
    'git symbolic-ref refs/heads/main refs/heads/x', 'git symbolic-ref -d HEAD', 'git fetch origin +main:main', 'git fetch -f origin main:main', 'git fetch --force origin a:heads/b',
    'git fetch -p origin refs/heads/x:refs/heads/x', 'git fetch -P', 'git fetch --prune-tags', 'git fetch -u origin main:main', 'git fetch --tags -f', 'git pull origin +a:b',
    'git rebase --update-refs main', 'git rebase main other', 'git -c gc.auto=1 commit -m x', 'git -c rebase.updateRefs=true rebase main', 'git config core.logAllRefUpdates false',
    'git init --separate-git-dir=x', 'npx git stash drop',
  ]))('%s: %s', (shell, c) => expect(denied(c, shell)).toBe(true));

  it.each(both([
    'git fetch origin main:moi', 'git fetch . HEAD:main', 'git fetch . HEAD:heads/main', 'git fetch . HEAD:refs/heads/main', 'git fetch . HEAD:refs/Heads/main', 'git fetch . :main',
    'git fetch -- . HEAD:main', 'git fetch . -- HEAD:main', 'git fetch -q --depth 1 . HEAD:main', "git fetch . 'refs/heads/*:refs/heads/*'", 'git fetch . HEAD:refs/stash',
    'git -C . fetch . HEAD:main', 'git --no-pager fetch . HEAD:main', 'git -c user.name=x fetch . HEAD:main', 'npx git fetch . HEAD:main', 'cmd /c "git fetch . HEAD:main"',
    'git pull . HEAD:main', 'git pull --ff-only origin main:main', 'git pull -- . HEAD:main', 'git fetch origin +refs/tags/v1:refs/tags/v1', 'git fetch -f origin v1:tags/v1',
    'git fetch -f origin tag v1', 'git fetch origin tag v1 --force', 'git pull -f origin tag v1',
    'git fetch --depth 1 https://github.com/a/b.git main:main', 'git fetch -j 4 . HEAD:main', 'git pull -s ours . HEAD:main', 'git pull 4 . -j HEAD:main', 'git pull -j 4 . HEAD:main', 'git pull . --jobs HEAD:main', 'git pull -j4 . HEAD:main', 'git fetch -o --depth . HEAD:main', 'git fetch -o -- . HEAD:main',
    'git fetch --recurse-submodules . HEAD:main', 'git fetch -q --depth=1 . HEAD:main', 'git fetch -j4 . HEAD:main',
  ]))('fetch / pull ghi vào nhánh trên máy, ghi đè tag. %s: %s', (shell, c) => expect(denied(c, shell)).toBe(true));

  it.each([
    "$x='.','HEAD:main'; git fetch $x", "$x='.','HEAD:main'; git pull $x", "$x='x','-D'; git branch $x", "$x='-D','x'\ngit branch $x", "$x='x','-D'; npx git branch $x",
    'git branch -D, x', 'git branch x, -D', 'git branch x , y,-D', 'git tag -d ,v1', 'git fetch ., HEAD:main',
  ])('PowerShell, mảng đi thành nhiều đối số: %s', (c) => expect(denied(c, 'powershell')).toBe(true));

  it.each([
    "git commit -m 'sửa a, b'", 'git add a.ts,b.ts', "$x='a.ts','b.ts'; git add $x", 'git add a.ts, b.ts', "git log --pretty=format:'%h,%an'", "git -c user.name='A, B' commit -m x", "git grep -n 'a,b'", 'git fetch origin main,moi',
    "$x='sửa a, b'; git commit -m $x", "$x='main','moi'; git fetch origin $x", "git commit -m 'sửa a,'",
  ])('PowerShell, dấu phẩy ở lệnh thường vẫn chạy: %s', (c) => expect(denied(c, 'powershell')).toBe(false));

  it('bash: qua lệnh bọc, tham số không biết trước, chép file .git', () => {
    for (const c of ['for b in a b; do git branch -D $b; done', 'timeout 5 git stash drop', "bash -c 'git branch -D x'", 'git branch $(echo -D) x', 'git stash dr*', 'cp fake/.git .', 'mv fake/.git .']) expect(denied(c, 'bash'), c).toBe(true);
  });

  it('lý do chỉ cách làm khác', () => {
    expect(inspector.paths('git stash pop', 'bash')).toMatchObject({ reason: expect.stringContaining('git stash apply') as unknown });
    expect(inspector.paths('git checkout -B x', 'bash')).toMatchObject({ reason: expect.stringContaining('dùng -b') as unknown });
    expect(inspector.paths('git fetch origin pull/12/head:pr-12', 'bash')).toMatchObject({ reason: expect.stringContaining('git switch -c pr-12 FETCH_HEAD') as unknown });
  });
});

describe('danh sách remote dùng chung: git chỉ đọc', () => {
  it.each(both([
    'git remote add origin ../x', 'git remote add upstream https://github.com/a/b.git', 'git remote add -f fork ../x', 'git remote -v add origin ../x', 'git -C . remote add origin ../x',
    'git --no-pager remote add origin ../x', 'npx git remote add origin ../x', 'git remote set-url origin ../x', 'git remote set-url --add --push origin ../x', 'git remote rename origin x',
    'git config remote.origin.url ../x', 'git config --add remote.origin.url ../x', 'git config set remote.origin.url ../x', 'git config -f .git/config remote.origin.url ../x',
    'git config --fil .git/config remote.origin.url ../x', 'git config Remote.origin.url ../x', 'git config remote.origin.url ../x --list', 'git config remote.origin.url ../x --get',
    'git config --comment --get remote.origin.url ../x', 'git config --type --get remote.origin.url ../x', 'git config --comm get remote.origin.url ../x', 'git config alias.st push --list',
    'git config --rename-section a remote.origin', 'git config --unset remote.origin.url', 'git config --local set gc.auto 0', 'git config --edit', 'git config --global -e', 'git config -ze', 'git config -ez', 'git config -ef x', 'git config -zef x', 'git config -e -f x', 'git config -f x -e', 'git config edit',
  ]))('%s: %s', (shell, c) => expect(denied(c, shell)).toBe(true));

  it.each(both([
    'git remote', 'git remote -v', 'git remote --verbose', 'git remote show origin', 'git remote show -n origin', 'git remote get-url origin', 'git remote get-url --all origin',
    'git config --get remote.origin.url', 'git config --local --get-all remote.origin.fetch', 'git config get remote.origin.url', 'git config get --all remote.origin.url', 'git config --list',
    'git config --list --show-origin', 'git config -l', 'git config -f .gitmodules --list', 'git config -f.gitmodules --list', 'git config -lz', 'git config -lf .gitmodules', 'git config -zf .gitmodules --get submodule.x.url', 'git config --type bool --get core.bare', 'git config --global user.name x',
    'git fetch origin tag v1', 'git fetch origin refs/tags/v1:refs/tags/v1', 'git fetch origin pull/12/head', 'git fetch -- origin main', 'git fetch origin main:refs/aidev/x',
    'git fetch https://github.com/a/b.git main', 'git fetch --depth 1 https://github.com/a/b.git main', 'git fetch --depth=1 https://github.com/a/b.git main', 'git fetch -j 4 https://github.com/a/b.git',
    'git fetch --shallow-since 2024-01-01 git@github.com:a/b.git main', 'git fetch --filter blob:none origin main', 'git fetch --filter blob:none https://github.com/a/b.git main',
    'git pull -s ours https://github.com/a/b.git main', 'git pull -X theirs --depth 5 ssh://git@github.com/a/b.git main', 'git pull --rebase https://github.com/a/b.git main',
    'git fetch -o a=b https://github.com/a/b.git', 'git pull -j 4 https://github.com/a/b.git main', 'git fetch -j 4 git@github.com:a/b.git main', 'git fetch --depth 1 https://host:8443/a/b.git main', 'git fetch origin pull/12/head && git switch -c pr-12 FETCH_HEAD',
  ]))('vẫn chạy. %s: %s', (shell, c) => expect(inspector.paths(c, shell)).not.toHaveProperty('unparsable'));
});

describe('T-06-54: git thường ngày trong worktree vẫn phân tích được', () => {
  it.each(both([
    'git status', 'git status -sb', 'git diff', 'git diff --stat HEAD~1', 'git log --oneline -5', 'git log --all --graph', 'git show HEAD', 'git blame a.ts', 'git add -A', 'git add -p',
    'git commit -m x', 'git commit -am x', 'git commit --amend --no-edit', 'git commit --fixup abc', 'git reset --hard HEAD~1', 'git reset a.ts', 'git restore a.ts',
    'git restore --staged a.ts', 'git rm a.ts', 'git mv a.ts b.ts', 'git clean -fd', 'git revert abc', 'git cherry-pick abc', 'git merge main', 'git merge --abort', 'git rebase main',
    'git rebase -i HEAD~3', 'git rebase --onto main a', 'git rebase --continue', 'git rebase -X theirs main', 'git pull', 'git pull --rebase origin main', 'git fetch',
    'git fetch origin', 'git fetch --all --prune', 'git fetch --tags', 'git fetch --depth 1 origin main', 'git branch', 'git branch -vv', 'git branch -a',
    'git branch moi', 'git branch --show-current', 'git branch --merged main', 'git branch --sort=-committerdate', 'git branch --contains abc', 'git checkout -b moi',
    'git checkout main', 'git checkout -- a.ts', 'git checkout -f', 'git switch -c moi', 'git switch --force main', 'git switch -', 'git tag', 'git tag v1', 'git tag -a v1 -m delete',
    'git tag -mfix v1', 'git tag -n5', 'git stash', 'git stash -u', 'git stash -m drop', 'git stash push -m x', 'git stash list', 'git stash show -p', 'git stash apply',
    'git reflog', 'git reflog show main', 'git worktree list', 'git worktree add sub -b moi', 'git update-ref HEAD abc', 'git symbolic-ref HEAD', 'git rev-parse HEAD', 'git ls-files',
    'git grep -n x', 'git bisect start', 'git submodule update --init', 'git lfs ls-files', 'git config user.name x', 'git config --get alias.co', 'git --version', 'git help stash',
    'cp -r src/git src/b', 'ls git src', 'cat git-notes.md', 'npm test git', 'node git a',
  ]))('%s: %s', (shell, c) => expect(inspector.paths(c, shell)).not.toHaveProperty('unparsable'));

  it('PowerShell: đọc biến home, đặt biến thường', () => {
    for (const c of ['Get-Content $env:USERPROFILE/x', "[Environment]::SetEnvironmentVariable('CI','1'); npm test", "$env:CI='1'; git status", 'Get-Command gh', 'gci env:']) expect(denied(c, 'powershell'), c).toBe(false);
  });
});
