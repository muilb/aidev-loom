import { describe, expect, it } from 'vitest';
import { extractShellTargets, inlineReadsFiles, lexShell, pathLike } from '../src/shell.ts';

const vars = { HOME: 'C:\\Users\\dev', USERPROFILE: 'C:\\Users\\dev', APPDATA: 'C:\\Users\\dev\\AppData\\Roaming' };
const bash = (c: string) => extractShellTargets(c, 'bash', 'C:\\wt\\repo', vars);
const ps = (c: string) => extractShellTargets(c, 'powershell', 'C:\\wt\\repo', vars);
const raws = (t: ReturnType<typeof bash>) => t.paths.map((p) => p.raw);

describe('lexShell', () => {
  it('tách lệnh, quote, redirect, substitution', () => {
    const l = lexShell(`cat 'a b.txt' "c.txt" > out.txt 2>&1 && echo $(cat ~/.ssh/id_rsa) | tee x`, 'bash');
    expect(l.segments.map((s) => s.words)).toEqual([['cat', 'a b.txt', 'c.txt'], ['echo', '\u0000'], ['tee', 'x']]);
    expect(l.segments[0]?.redirects).toEqual(['out.txt']);
    expect(l.substitutions).toEqual(['cat ~/.ssh/id_rsa']);
  });

  it('PowerShell: backslash không phải escape, backtick là escape', () => {
    const l = lexShell('Get-Content C:\\Users\\dev\\.ssh\\id_rsa; echo a`;b', 'powershell');
    expect(l.segments[0]?.words).toEqual(['Get-Content', 'C:\\Users\\dev\\.ssh\\id_rsa']);
    expect(l.segments[1]?.words).toEqual(['echo', 'a;b']);
  });
});

describe('extractShellTargets — các dạng phổ biến (AC-06-17)', () => {
  it('cat ~/.ssh/id_rsa', () => {
    expect(raws(bash('cat ~/.ssh/id_rsa'))).toEqual(['~/.ssh/id_rsa']);
  });

  it('biến môi trường đã biết được mở; biến lạ → opaque', () => {
    expect(raws(bash('cat $HOME/.aws/credentials'))).toEqual(['C:\\Users\\dev/.aws/credentials']);
    expect(raws(ps('Get-Content $env:USERPROFILE\\.ssh\\id_rsa'))).toEqual(['C:\\Users\\dev\\.ssh\\id_rsa']);
    expect(raws(ps('type %APPDATA%\\x\\y'))).toEqual(['C:\\Users\\dev\\AppData\\Roaming\\x\\y']);
    expect(bash('cat $SECRET_DIR/x').opaque).toHaveLength(1);
  });

  it('cd đổi cwd cho lệnh sau', () => {
    const t = bash('cd ~/.ssh && cat id_rsa');
    expect(t.paths).toEqual([
      { raw: '~/.ssh', cwd: 'C:\\wt\\repo' },
      { raw: 'id_rsa', cwd: '~/.ssh' },
    ]);
  });

  it('substitution trong chuỗi "…" được xét đệ quy, từ chứa nó thành opaque', () => {
    const t = bash('echo "$(cat ~/.ssh/id_rsa)" && cat "$(echo ~)/.ssh/id_rsa"');
    expect(raws(t)).toContain('~/.ssh/id_rsa');
    expect(t.opaque.length).toBeGreaterThan(0);
  });

  it('node -e / python -c → inline', () => {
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

  it('tên nhạy cảm không có dấu / vẫn bị bắt; /dev/null bỏ qua', () => {
    expect(raws(bash('cat .env > /dev/null'))).toEqual(['.env']);
    expect(raws(bash('grep -r token server.pem'))).toEqual(['server.pem']);
    expect(raws(bash('npm test'))).toEqual([]);
  });

  it('pathLike: option --x=path, URL không phải path', () => {
    expect(pathLike('--config=~/.npmrc')).toBe('~/.npmrc');
    expect(pathLike('https://example.com/a')).toBeNull();
    expect(pathLike('-rf')).toBeNull();
  });

  it('giới hạn đã biết: script tự viết rồi chạy không thấy được nội dung đọc', () => {
    const t = bash('echo "cat ~/.ssh/id_rsa" > x.sh && sh x.sh');
    // Chuỗi trong echo bị coi là đường dẫn tương đối trong worktree; `sh x.sh` không lộ gì → lọt (best-effort).
    expect(raws(t)).toEqual(['x.sh', 'cat ~/.ssh/id_rsa']);
  });
});
