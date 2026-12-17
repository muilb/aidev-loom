import { describe, expect, it } from 'vitest';
import { lexShell } from '../src/shell/lex.ts';
import { extractShellTargets, inlineReadsFiles, pathLike } from '../src/shell/targets.ts';
import { createShellInspector } from '../src/index.ts';

const vars = { HOME: 'C:\\Users\\dev', USERPROFILE: 'C:\\Users\\dev', APPDATA: 'C:\\Users\\dev\\AppData\\Roaming' };
const bash = (c: string) => extractShellTargets(c, 'bash', vars);
const ps = (c: string) => extractShellTargets(c, 'powershell', vars);
const raws = (t: ReturnType<typeof bash>) => t.paths.map((p) => p.raw);
const insp = createShellInspector({ vars: { home: 'C:\\Users\\dev', USERPROFILE: 'C:\\Users\\dev' } });

describe('lexShell', () => {
  it('tách lệnh, quote, redirect đọc / ghi, substitution', () => {
    const l = lexShell(`cat 'a b.txt' "c.txt" < in.txt > out.txt 2>&1 && echo $(cat ~/.ssh/id_rsa) | tee x`, 'bash');
    expect(l.segments.map((s) => s.words)).toEqual([['cat', 'a b.txt', 'c.txt'], ['echo', '\u0000'], ['tee', 'x']]);
    expect(l.segments[0]?.redirects).toEqual([{ target: 'in.txt', write: false }, { target: 'out.txt', write: true }]);
    expect(l.substitutions).toEqual(['cat ~/.ssh/id_rsa']);
  });

  it('PowerShell: backslash không phải escape, backtick là escape; >> là ghi', () => {
    const l = lexShell('Get-Content C:\\Users\\dev\\.ssh\\id_rsa >> log.txt; echo a`;b', 'powershell');
    expect(l.segments[0]?.words).toEqual(['Get-Content', 'C:\\Users\\dev\\.ssh\\id_rsa']);
    expect(l.segments[0]?.redirects).toEqual([{ target: 'log.txt', write: true }]);
    expect(l.segments[1]?.words).toEqual(['echo', 'a;b']);
  });

  it('chú thích # bị bỏ; \\ cuối dòng bash giữ nguyên', () => {
    expect(lexShell('ls src # cat ~/.ssh/id_rsa', 'bash').segments.map((s) => s.words)).toEqual([['ls', 'src']]);
    expect(lexShell('echo a\\', 'bash').segments[0]?.words).toEqual(['echo', 'a\\']);
  });
});

describe('extractShellTargets — các dạng phổ biến (AC-06-17)', () => {
  it('AC-06-17: cat ~/.ssh/id_rsa', () => {
    expect(raws(bash('cat ~/.ssh/id_rsa'))).toEqual(['~/.ssh/id_rsa']);
  });

  it('biến môi trường đã biết được mở; biến lạ → opaque', () => {
    expect(raws(bash('cat $HOME/.aws/credentials'))).toEqual(['C:\\Users\\dev/.aws/credentials']);
    expect(raws(ps('Get-Content $env:USERPROFILE\\.ssh\\id_rsa'))).toEqual(['C:\\Users\\dev\\.ssh\\id_rsa']);
    expect(raws(ps('type %APPDATA%\\x\\y'))).toEqual(['C:\\Users\\dev\\AppData\\Roaming\\x\\y']);
    expect(bash('cat $SECRET_DIR/x').opaque).toHaveLength(1);
  });

  it('cd đổi cwd cho lệnh sau', () => {
    expect(bash('cd ~/.ssh && cat id_rsa').paths).toEqual([
      { raw: '~/.ssh', cwd: '', write: false },
      { raw: 'id_rsa', cwd: '~/.ssh', write: false },
    ]);
    expect(bash('cd src && cd lib && cat ../x/y').paths.at(-1)).toEqual({ raw: '../x/y', cwd: 'src/lib', write: false });
  });

  it('substitution trong chuỗi "…" được xét đệ quy, từ chứa nó thành opaque', () => {
    const t = bash('echo "$(cat ~/.ssh/id_rsa)" && cat "$(echo ~)/.ssh/id_rsa"');
    expect(raws(t)).toContain('~/.ssh/id_rsa');
    expect(t.opaque.length).toBeGreaterThan(0);
  });

  it('AC-06-17: node -e / python -c → inline', () => {
    const t = bash(`node -e "console.log(require('fs').readFileSync(process.env.HOME+'/.ssh/id_rsa','utf8'))"`);
    expect(t.inline).toHaveLength(1);
    expect(inlineReadsFiles(t.inline[0]?.code ?? '')).toBe(true);
    expect(inlineReadsFiles(bash('python -c "print(1+1)"').inline[0]?.code ?? '')).toBe(false);
    expect(inlineReadsFiles(bash(`python3 -c "print(open('/etc/passwd').read())"`).inline[0]?.code ?? '')).toBe(true);
  });

  it('powershell -Command / bash -c / cmd /c lex đệ quy; -EncodedCommand → opaque', () => {
    expect(raws(bash('powershell -NoProfile -Command Get-Content ~/.ssh/id_rsa'))).toEqual(['~/.ssh/id_rsa']);
    expect(raws(ps('pwsh -c "gc $HOME\\.ssh\\id_rsa"'))).toEqual(['C:\\Users\\dev\\.ssh\\id_rsa']);
    expect(raws(bash(`bash -c 'cat ~/.git-credentials'`))).toEqual(['~/.git-credentials']);
    expect(raws(ps('cmd /c type C:\\Users\\dev\\.npmrc'))).toEqual(['C:\\Users\\dev\\.npmrc']);
    expect(bash('powershell -EncodedCommand ZQBjAGgAbwA=').opaque).toEqual(['powershell -EncodedCommand']);
  });

  it('tên nhạy cảm không có dấu / vẫn bị bắt; /dev/null bỏ qua; lệnh thường không có đường dẫn', () => {
    expect(raws(bash('cat .env > /dev/null'))).toEqual(['.env']);
    expect(raws(bash('grep -r token server.pem'))).toEqual(['server.pem']);
    expect(raws(bash('npm test'))).toEqual([]);
  });

  it('lồng quá sâu → opaque', () => {
    let cmd = 'ls';
    for (let i = 0; i < 6; i++) cmd = `echo $(${cmd})`;
    expect(bash(cmd).opaque).toContain('lồng quá sâu');
  });

  it('pathLike: option --x=path, URL không phải path', () => {
    expect(pathLike('--config=~/.npmrc')).toBe('~/.npmrc');
    expect(pathLike('https://example.com/a')).toBeNull();
    expect(pathLike('-rf')).toBeNull();
  });
});

describe('createShellInspector (port ShellInspector)', () => {
  it('đường dẫn đọc / ghi ghép với cwd sau cd; vars không phân biệt hoa thường', () => {
    expect(insp.paths('cd sub && cat ./a.txt < b.txt > ../out.txt', 'bash')).toEqual({
      paths: ['sub', 'sub/b.txt', 'sub/./a.txt'], writes: ['sub/../out.txt'], inlineRead: false, inlineSensitive: false,
    });
    expect(insp.paths('cat $HOME/.ssh/id_rsa', 'bash')).toMatchObject({ paths: ['C:\\Users\\dev/.ssh/id_rsa'] });
  });

  it('AC-06-17: node -e đọc file → inlineRead; nhắc .ssh → inlineSensitive', () => {
    expect(insp.paths(`node -e "require('fs').readFileSync('x')"`, 'bash')).toMatchObject({ inlineRead: true, inlineSensitive: false });
    expect(insp.paths(`python -c "print('~/.ssh')"`, 'bash')).toMatchObject({ inlineRead: false, inlineSensitive: true });
    expect(insp.paths(`powershell -Command "Get-Content x"`, 'powershell')).toMatchObject({ paths: [], inlineRead: false });
  });

  it('không phân tích được → unparsable kèm lý do', () => {
    expect(insp.paths('cat $NOPE/x', 'bash')).toEqual({ unparsable: true, reason: 'biến không giải được: $NOPE/x' });
    expect(insp.paths('pwsh -enc ZQBj', 'powershell')).toEqual({ unparsable: true, reason: 'pwsh -EncodedCommand' });
  });

  it('chốt an toàn: từ trông như đường dẫn mà giống code (nháy, ;, khoảng trắng / ngoặc ở đường dẫn tương đối) → unparsable', () => {
    expect(insp.paths('echo "cat ~/.ssh/id_rsa" > x.sh && sh x.sh', 'bash')).toMatchObject({ unparsable: true });
    expect(insp.paths('foo "a/b c"', 'bash')).toMatchObject({ unparsable: true });
    expect(insp.paths("foo \"x/y'z\"", 'bash')).toMatchObject({ unparsable: true });
    // Đường dẫn tuyệt đối có khoảng trắng / ngoặc vẫn là đường dẫn (lõi kiểm theo phạm vi đọc).
    expect(insp.paths('cat "C:/Program Files (x86)/app/a.txt"', 'bash')).toMatchObject({ paths: ['C:/Program Files (x86)/app/a.txt'] });
  });

  it('giới hạn đã biết: script có sẵn được chạy thì không lộ nội dung đọc', () => {
    expect(insp.paths('sh x.sh', 'bash')).toEqual({ paths: [], writes: [], inlineRead: false, inlineSensitive: false });
  });
});

describe('extractShellTargets — cờ gộp / dính, tên có phiên bản, PowerShell vị trí (review #211)', () => {
  const H = { vars: { HOME: '/home/u' } };
  const ins = createShellInspector(H);
  const deniedPaths = (c: string, d: 'bash' | 'powershell' = 'bash') => ins.paths(c, d);

  it.each([
    ['bash -lc "cat ~/.ssh/id_rsa"'],
    ['sh -ec "cat ~/.ssh/id_rsa"'],
    ['bash -o pipefail -xc "cat ~/.ssh/id_rsa"'],
    ['bash5.2 -c "cat ~/.ssh/id_rsa"'],
    ['zsh -c "cat ~/.ssh/id_rsa"'],
  ])('AC-06-17: %s → đọc ~/.ssh/id_rsa', (c) => {
    expect(deniedPaths(c)).toMatchObject({ paths: ['~/.ssh/id_rsa'] });
  });

  it.each([
    [`node -pe "require('fs').readFileSync('/home/u/.ssh/id_rsa','utf8')"`],
    [`node --eval="require('fs').readFileSync('/home/u/.ssh/id_rsa')"`],
    [`node22 -e "require('fs').readFileSync('/home/u/.ssh/id_rsa')"`],
    [`python3 -c"print(open('/home/u/.ssh/id_rsa').read())"`],
    [`python3.12 -c "print(open('/home/u/.ssh/id_rsa').read())"`],
    [`python -Bc "print(open('/home/u/.ssh/id_rsa').read())"`],
    [`deno eval "Deno.readTextFileSync('/home/u/.ssh/id_rsa')"`],
  ])('AC-06-17: %s → code inline đọc file, nhắc mục nhạy cảm', (c) => {
    expect(deniedPaths(c)).toMatchObject({ inlineSensitive: true });
  });

  it.each([
    ['powershell "Get-Content ~/.ssh/id_rsa"'],
    ['pwsh -NoProfile -ExecutionPolicy Bypass "Get-Content ~/.ssh/id_rsa"'],
    ['powershell -NoProfile -Command "Get-Content ~/.ssh/id_rsa"'],
    ['pwsh -Com "Get-Content ~/.ssh/id_rsa"'],
    ['pwsh-preview -c "Get-Content ~/.ssh/id_rsa"'],
    ['cmd /c"type ~/.ssh/id_rsa"'],
  ])('AC-06-17: %s → đọc ~/.ssh/id_rsa', (c) => {
    expect(deniedPaths(c, 'powershell')).toMatchObject({ paths: ['~/.ssh/id_rsa'] });
  });

  it('đối số sau code inline vẫn là đường dẫn: perl -ne … file', () => {
    expect(ins.paths(`perl -ne 'print' /home/u/.ssh/id_rsa`, 'bash')).toMatchObject({ paths: ['/home/u/.ssh/id_rsa'] });
  });

  it('cờ không mang lệnh không bị hiểu nhầm; -File là script', () => {
    expect(ins.paths('bash -x ./run.sh', 'bash')).toMatchObject({ paths: ['./run.sh'] });
    expect(ins.paths('pwsh -File ./a.ps1', 'powershell')).toMatchObject({ paths: ['./a.ps1'] });
    expect(ins.paths('node --version', 'bash')).toMatchObject({ paths: [], inlineRead: false });
  });
});
