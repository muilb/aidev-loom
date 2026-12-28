// Review #211 (@445c8d5) và #239 (@99a6df3): `git apply --unsafe-paths` ghi theo đường dẫn trong file patch (file patch
// nằm trong worktree nên `readScope: worktree` không chặn). Bộ dò phải báo không phân tích được ở mọi phạm vi đọc, kể
// cả khi cờ tới qua alias (`-c alias.*`, `GIT_CONFIG_*`, `git config alias.*` ghi trước), qua mở rộng của shell, hay
// bị cắt bằng `\` + xuống dòng.
import { describe, expect, it } from 'vitest';
import { createShellInspector } from '../src/index.ts';

const ins = createShellInspector({ vars: { HOME: 'C:\\Users\\dev' } });
const unparsable = (c: string, d: 'bash' | 'powershell' = 'bash'): boolean => 'unparsable' in ins.paths(c, d);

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
    'git apply "--unsafe-paths" p.diff',
    "git apply $'--unsafe-paths' p.diff",
  ])('%s', (c) => {
    expect(unparsable(c)).toBe(true);
  });

  it('PowerShell cũng vậy', () => {
    expect(unparsable('git apply --unsafe-paths p.diff', 'powershell')).toBe(true);
  });
});

describe('alias trỏ tới apply --unsafe-paths', () => {
  it.each([
    // 1. Alias qua -c / --config-env.
    'git -c alias.ap="apply --unsafe-paths" ap p.diff',
    "git -c 'alias.ap=apply --unsafe-paths' ap p.diff",
    'git -c Alias.ap=x ap p.diff',
    'git -calias.ap=x ap p.diff',
    'git --config-env alias.ap=V ap p.diff',
    'git --config-env=alias.ap=V ap p.diff',
    'git -c include.path=/c/x/cfg ap p.diff',
    'git -c includeIf.onbranch:main.path=cfg ap p.diff',
    'k=alias.ap; git -c "$k=apply --unsafe-paths" ap p.diff',
    'git -c "$(echo alias.ap)=x" ap p.diff',
    // 2. Biến môi trường GIT_CONFIG_*.
    'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.ap GIT_CONFIG_VALUE_0="apply --unsafe-paths" git ap p.diff',
    'export GIT_CONFIG_COUNT=1; git ap p.diff',
    'env GIT_CONFIG_PARAMETERS="\'alias.ap=apply --unsafe-paths\'" git ap p.diff',
    'GIT_CONFIG_GLOBAL=cfg git ap p.diff',
    // 3. Ghi alias vào config trước.
    'git config alias.ap "apply --unsafe-paths"; git ap p.diff',
    'git config --local alias.ap "apply --unsafe-paths"',
    'git config set alias.ap "apply --unsafe-paths"',
    'git config --add include.path ../cfg',
    'git config --rename-section foo alias',
    'git config rename-section foo alias',
    'git config "$K" "apply --unsafe-paths"',
  ])('%s', (c) => {
    expect(unparsable(c)).toBe(true);
  });

  it.each([
    '$env:GIT_CONFIG_COUNT = 1; git ap p.diff',
    'Set-Item env:GIT_CONFIG_KEY_0 alias.ap; git ap p.diff',
    'New-Item -Path Env:\\GIT_CONFIG_COUNT -Value 1',
    'git -c alias.ap="apply --unsafe-paths" ap p.diff',
  ])('PowerShell: %s', (c) => {
    expect(unparsable(c, 'powershell')).toBe(true);
  });
});

describe('cờ tới từ mở rộng của shell', () => {
  it.each([
    'f=--unsafe-paths; git apply $f p.diff',
    'f=--unsafe-paths git apply $f p.diff',
    'git apply $(echo --unsafe-paths) p.diff',
    'git apply `echo --unsafe-paths` p.diff',
    'git apply ${X:-"--unsafe-paths"} p.diff',
    'git apply $UNKNOWN p.diff',
    'git apply --unsafe-{paths,x} p.diff',
    'git apply --unsafe-path? p.diff',
    'git apply --unsafe-pat[h] p.diff',
    'git apply * ',
    'for f in --unsafe-paths; do git apply $f p.diff; done',
    'sub=apply; git $sub --unsafe-paths p.diff',
    'git $(echo apply) --unsafe-paths p.diff',
  ])('%s', (c) => {
    expect(unparsable(c)).toBe(true);
  });

  it.each(["$a = '--unsafe-paths'; git apply $a p.diff", "$a = @('--unsafe-paths'); git apply @a p.diff", 'git apply $(\'--unsafe-paths\') p.diff'])(
    'PowerShell: %s',
    (c) => {
      expect(unparsable(c, 'powershell')).toBe(true);
    },
  );
});

describe('nối dòng bằng ký tự escape + xuống dòng', () => {
  it.each(['git apply --unsafe-paths\\\n p.diff', 'git apply --unsafe-\\\npaths p.diff', 'git apply \\\n--unsafe-paths p.diff', 'git apply --unsafe-\\\r\npaths p.diff', 'git apply "--unsafe-\\\npaths" p.diff'])(
    'bash: %j',
    (c) => {
      expect(unparsable(c)).toBe(true);
    },
  );

  it('PowerShell: backtick + xuống dòng', () => {
    expect(unparsable('git apply --unsafe-`\npaths p.diff', 'powershell')).toBe(true);
  });

  it('nối dòng không làm lệch đường dẫn: cat src/a\\⏎b.ts đọc src/ab.ts', () => {
    const r = ins.paths('cat src/a\\\nb.ts', 'bash');
    expect('paths' in r && r.paths).toEqual(['src/ab.ts']);
  });
});

describe('lệnh git thường vẫn phân tích được', () => {
  it.each([
    'git apply p.diff',
    'git apply --check p.diff',
    'git apply --unidiff-zero p.diff',
    'git apply --un p.diff',
    'git apply --directory=src p.diff',
    'git apply *.patch',
    'git -c core.autocrlf=false apply p.diff',
    'git -c user.name=x commit -m "alias.ap"',
    'git config user.name Dev',
    'git config --get alias.co',
    'git config get alias.co',
    'git config -l',
    'git config --list',
    'git config core.excludesFile "*.tmp"',
    'git status',
    'git log --oneline -5',
    'git checkout main',
    'X=1 git status',
    'f=p.diff; git apply $f',
    'git apply \\\np.diff',
  ])('%s', (c) => {
    expect(unparsable(c)).toBe(false);
  });
});
