// Review #211 (@445c8d5, ghi chú không chặn): `git apply --unsafe-paths p.diff` ghi theo đường dẫn trong file patch
// (`+++ b/../../x`, đường dẫn tuyệt đối). File patch nằm trong worktree nên `readScope: worktree` không chặn được; bộ dò
// phải báo không phân tích được ở mọi phạm vi đọc.
import { describe, expect, it } from 'vitest';
import { createShellInspector } from '../src/index.ts';

const ins = createShellInspector({ vars: { HOME: 'C:\\Users\\dev' } });
const unparsable = (c: string): boolean => 'unparsable' in ins.paths(c, 'bash');

describe('git apply --unsafe-paths → không phân tích được', () => {
  it.each([
    'git apply --unsafe-paths p.diff',
    'git apply --unsafe-paths --directory=/c/Users/dev p.diff',
    'git apply --check --unsafe-paths p.diff',
    'git -C src apply --unsafe-paths ../p.diff',
    'git -c core.quotepath=off apply --unsafe-paths p.diff',
    'git apply --uns p.diff',
    'git apply --unsafe p.diff',
    'git apply --unsafe-p p.diff',
    'git apply --unsafe-paths --no-unsafe-paths p.diff',
    'cd src && git apply --unsafe-paths ../p.diff',
  ])('%s', (c) => {
    expect(unparsable(c)).toBe(true);
  });

  it('PowerShell cũng vậy', () => {
    expect('unparsable' in ins.paths('git apply --unsafe-paths p.diff', 'powershell')).toBe(true);
  });
});

describe('git apply thường vẫn phân tích được (git tự từ chối đường dẫn ngoài cây làm việc)', () => {
  it.each(['git apply p.diff', 'git apply --check p.diff', 'git apply --unidiff-zero p.diff', 'git apply --un p.diff', 'git apply --directory=src p.diff'])(
    '%s',
    (c) => {
      expect(unparsable(c)).toBe(false);
    },
  );
});
