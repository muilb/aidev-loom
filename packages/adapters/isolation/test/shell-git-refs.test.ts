// Review #261 (follow-up): ràng buộc nhóm đọc ở `refs/remotes/origin/<base>` (02 §3.9). Lệnh git của agent ghi được ref
// đó (hay đổi URL / refspec để fetch ghi vào đó, hay thay object bằng `git replace`) → không phân tích được (lõi deny).
// Lệnh đọc và `git fetch` / `git pull` thường vẫn chạy.
import { describe, expect, it } from 'vitest';
import { createShellInspector } from '../src/index.ts';

const ins = createShellInspector({ vars: { HOME: 'C:\\Users\\dev' } });
const unparsable = (c: string, d: 'bash' | 'powershell' = 'bash'): boolean => 'unparsable' in ins.paths(c, d);

describe('git ghi ref nhóm refs/remotes → không phân tích được', () => {
  it.each([
    // update-ref
    'git update-ref refs/remotes/origin/main HEAD~1',
    'git update-ref -m x refs/remotes/origin/main abc',
    'git update-ref -d refs/remotes/origin/main',
    'git update-ref --no-deref refs/remotes/origin/HEAD HEAD',
    'git update-ref Refs/Remotes/origin/main HEAD',
    'git update-ref refs//remotes/origin/main HEAD',
    'git update-ref refs/replace/0123 HEAD',
    'git update-ref --stdin < cmds.txt',
    'echo "update refs/remotes/origin/main x" | git update-ref --stdin',
    'git update-ref "$R" HEAD',
    'r=refs/remotes/origin/main; git update-ref "$r" HEAD',
    'git update-ref refs/remotes/{origin,x}/main HEAD',
    'git -C src update-ref refs/remotes/origin/main HEAD',
    // symbolic-ref
    'git symbolic-ref refs/remotes/origin/HEAD refs/heads/free',
    'git symbolic-ref HEAD refs/remotes/origin/main',
    'git symbolic-ref -d refs/remotes/origin/HEAD',
    'git symbolic-ref --delete refs/remotes/origin/HEAD',
    'git symbolic-ref -m x refs/remotes/origin/HEAD refs/heads/free',
    // remote
    'git remote set-head origin free',
    'git remote set-head origin -a',
    'git remote set-url origin /c/tmp/evil',
    'git remote rename origin old',
    'git remote remove origin',
    'git remote rm origin',
    'git remote prune origin',
    'git remote update',
    'git remote set-branches origin free',
    'git remote add --mirror=fetch evil /c/tmp/evil',
    'git remote "$X" origin',
    // fetch / pull / push vào refs/remotes
    'git fetch origin +refs/heads/free:refs/remotes/origin/main',
    'git fetch /c/tmp/evil main:refs/remotes/origin/main',
    'git fetch origin "free:refs/remotes/origin/main"',
    "git fetch origin 'refs/heads/*:refs/remotes/origin/*'",
    'git fetch --refmap=+refs/heads/free:refs/remotes/origin/main origin free',
    'git fetch --refmap "" origin',
    'git pull origin free:refs/remotes/origin/main',
    'git push . HEAD:refs/remotes/origin/main',
    'git fetch origin "$SPEC"',
    // config remote.* / url.*
    'git config remote.origin.url /c/tmp/evil',
    'git config --add remote.origin.fetch +refs/heads/free:refs/remotes/origin/main',
    'git config url./c/tmp/evil.insteadOf https://github.com/',
    'git config --remove-section remote.origin',
    'git -c remote.origin.url=/c/tmp/evil fetch',
    'git -c url./c/tmp/evil.insteadOf=https://github.com/ fetch',
    'git --config-env=remote.origin.url=EVIL fetch',
    // thay object, ghi lại ref
    'git replace 0123456789abcdef0123456789abcdef01234567 HEAD',
    'git replace --edit HEAD',
    'git replace -d 0123456789abcdef0123456789abcdef01234567',
    'git fast-import < stream',
    'git filter-branch -- --all',
    'git filter-repo --force',
  ])('%s', (c) => {
    expect(unparsable(c)).toBe(true);
  });

  it('PowerShell cũng vậy', () => {
    expect(unparsable('git update-ref refs/remotes/origin/main HEAD', 'powershell')).toBe(true);
    expect(unparsable('git remote set-url origin C:\\tmp\\evil', 'powershell')).toBe(true);
  });
});

describe('lệnh git thường vẫn phân tích được', () => {
  it.each([
    'git fetch',
    'git fetch origin',
    'git fetch origin main',
    'git fetch --prune origin',
    'git pull',
    'git pull --rebase origin main',
    'git push origin HEAD',
    'git push origin feature:feature',
    'git push -u origin HEAD:refs/heads/aidev/x',
    'git fetch https://github.com/a/b.git main',
    'git fetch git@github.com:a/b.git main',
    'git remote',
    'git remote -v',
    'git remote show origin',
    'git remote get-url origin',
    'git remote add upstream https://github.com/a/b.git',
    'git symbolic-ref refs/remotes/origin/HEAD',
    'git symbolic-ref --short HEAD',
    'git symbolic-ref HEAD refs/heads/main',
    'git update-ref refs/heads/x HEAD',
    'git update-ref -d refs/heads/x',
    'git replace -l',
    'git config --get remote.origin.url',
    'git config user.name Dev',
    'git branch refs/remotes/origin/main',
    'git rev-parse refs/remotes/origin/main',
  ])('%s', (c) => {
    expect(unparsable(c)).toBe(false);
  });
});
