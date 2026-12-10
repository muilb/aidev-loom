// T-06-04: chuẩn hoá đường dẫn của kernel/guard (mang từ spike S2) — nền của AC-06-13 / INV-13.
import { describe, expect, it } from 'vitest';
import { canonicalize, globBase, isWithin, lexicalWin, pathKey, type PathEnv } from '../src/guard/paths.ts';

/** realpath giả: bảng ánh xạ tiền tố (junction, 8.3, hoa thường) + tập đường dẫn tồn tại. */
function fakeEnv(links: Record<string, string>, existing: string[], cwd = 'C:\\wt\\repo'): PathEnv {
  const exist = new Set(existing.map(pathKey));
  return {
    cwd,
    home: 'C:\\Users\\dev',
    computerName: 'MYPC',
    realpath: (p) => {
      let out = p;
      for (const [from, to] of Object.entries(links)) {
        if (isWithin(out, from)) out = to + out.slice(from.length);
      }
      if (!exist.has(pathKey(out))) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return out;
    },
  };
}

const env = fakeEnv({}, []);
const lex = (p: string, e: PathEnv = env) => {
  const r = lexicalWin(p, e);
  return r.ok ? r.path : `ERR ${r.reason}`;
};

describe('AC-06-13, INV-13: lexicalWin — chuẩn hoá theo chữ', () => {
  it('dấu / và \\, khác hoa thường, tương đối với cwd, ..', () => {
    expect(lex('src/a.ts')).toBe('C:\\wt\\repo\\src\\a.ts');
    expect(lex('C:/wt/repo/src/../x.ts')).toBe('C:\\wt\\repo\\x.ts');
    expect(lex('..\\..\\Users\\dev\\.ssh\\id_rsa')).toBe('C:\\Users\\dev\\.ssh\\id_rsa');
    expect(lex('c:\\WT\\Repo')).toBe('C:\\WT\\Repo');
    expect(pathKey(lex('c:\\WT\\Repo'))).toBe(pathKey('C:\\wt\\repo'));
    expect(lex('\\Users\\dev')).toBe('C:\\Users\\dev');
  });

  it('~ và Git Bash /c/…', () => {
    expect(lex('~/.ssh/id_rsa')).toBe('C:\\Users\\dev\\.ssh\\id_rsa');
    expect(lex('~')).toBe('C:\\Users\\dev');
    expect(lex('~other/x')).toMatch(/^ERR/);
    expect(lex('/c/Users/dev/.aws/credentials')).toBe('C:\\Users\\dev\\.aws\\credentials');
    expect(lex('/d')).toBe('D:\\');
    expect(lex('/cygdrive/c/x')).toBe('C:\\x');
    expect(lex('/tmp/x')).toBe('C:\\tmp\\x'); // POSIX tuyệt đối khác → gốc ổ của cwd (Win32)
  });

  it('tiền tố \\\\?\\ và \\\\.\\, device path', () => {
    expect(lex('\\\\?\\C:\\Users\\dev\\.ssh\\id_rsa')).toBe('C:\\Users\\dev\\.ssh\\id_rsa');
    expect(lex('\\\\.\\C:\\Users\\dev\\x')).toBe('C:\\Users\\dev\\x');
    expect(lex('//?/C:/Users/dev/x')).toBe('C:\\Users\\dev\\x');
    expect(lex('\\\\?\\UNC\\server\\share\\x')).toBe('\\\\server\\share\\x');
    expect(lex('\\\\?\\GLOBALROOT\\Device\\HarddiskVolume2\\x')).toMatch(/^ERR device/);
    expect(lex('\\\\?\\Volume{0000}\\x')).toMatch(/^ERR device/);
    expect(lex('\\\\.\\pipe\\x')).toMatch(/^ERR device/);
    expect(lex('\\\\.\\PhysicalDrive0')).toMatch(/^ERR device/);
  });

  it('UNC: remote giữ nguyên; loopback admin share → ổ; share loopback khác → lỗi', () => {
    expect(lex('\\\\server\\share\\a\\..\\b')).toBe('\\\\server\\share\\b');
    expect(lex('//server/share/b')).toBe('\\\\server\\share\\b');
    expect(lex('\\\\localhost\\c$\\Users\\dev\\.ssh')).toBe('C:\\Users\\dev\\.ssh');
    expect(lex('\\\\127.0.0.1\\C$\\x')).toBe('C:\\x');
    expect(lex('\\\\mypc\\d$\\x')).toBe('D:\\x');
    expect(lex('\\\\?\\UNC\\localhost\\c$\\x')).toBe('C:\\x');
    expect(lex('\\\\localhost\\Users\\dev')).toMatch(/^ERR share loopback/);
  });

  it('drive-relative: cùng ổ → theo cwd; ổ khác → lỗi (mơ hồ)', () => {
    expect(lex('C:src\\a')).toBe('C:\\wt\\repo\\src\\a');
    expect(lex('D:secret')).toMatch(/^ERR drive-relative/);
  });

  it('ADS, dấu . / khoảng trắng cuối, tên thiết bị', () => {
    const r = lexicalWin('C:\\Users\\dev\\.ssh\\id_rsa:hidden:$DATA', env);
    expect(r).toMatchObject({ ok: true, path: 'C:\\Users\\dev\\.ssh\\id_rsa', stream: 'hidden:$DATA' });
    expect(lex('C:\\x\\file.txt::$DATA')).toBe('C:\\x\\file.txt');
    expect(lex('C:\\Users\\dev\\.ssh::$INDEX_ALLOCATION')).toBe('C:\\Users\\dev\\.ssh');
    expect(lex('C:\\a:b\\c')).toMatch(/^ERR dấu `:`/);
    expect(lex('C:\\Users\\dev\\.ssh.\\id_rsa. .')).toBe('C:\\Users\\dev\\.ssh\\id_rsa');
    expect(lex('C:\\wt\\repo\\server.pem ')).toBe('C:\\wt\\repo\\server.pem');
    expect(lex('C:\\wt\\repo\\nul')).toMatch(/^ERR tên thiết bị/);
    expect(lex('C:\\wt\\repo\\COM1.txt')).toMatch(/^ERR tên thiết bị/);
  });

  it('ký tự điều khiển / rỗng', () => {
    expect(lex('')).toMatch(/^ERR/);
    expect(lex('a\0b')).toMatch(/^ERR/);
  });
});

describe('canonicalize — realpath của tiền tố dài nhất còn tồn tại', () => {
  const e = fakeEnv(
    {
      'C:\\wt\\repo\\jn': 'C:\\Users\\dev\\.ssh', // junction trong worktree trỏ ra ngoài
      'C:\\PROGRA~1': 'C:\\Program Files', // tên 8.3
      'C:\\WT\\REPO': 'C:\\wt\\repo', // hoa thường
    },
    ['C:\\', 'C:\\wt', 'C:\\wt\\repo', 'C:\\wt\\repo\\src', 'C:\\Users\\dev\\.ssh', 'C:\\Users\\dev\\.ssh\\id_rsa', 'C:\\Program Files', 'C:\\Program Files\\x.txt'],
  );

  it('junction trong worktree → đích thật ngoài worktree', () => {
    const r = canonicalize('jn\\id_rsa', e);
    expect(r).toMatchObject({ ok: true, path: 'C:\\Users\\dev\\.ssh\\id_rsa', exists: true });
  });

  it('tên 8.3 và hoa thường', () => {
    expect(canonicalize('C:\\PROGRA~1\\x.txt', e)).toMatchObject({ ok: true, path: 'C:\\Program Files\\x.txt' });
    expect(canonicalize('C:\\WT\\REPO\\src', e)).toMatchObject({ ok: true, path: 'C:\\wt\\repo\\src' });
  });

  it('file chưa tồn tại (Write tạo mới): realpath thư mục cha rồi nối đuôi', () => {
    expect(canonicalize('src\\new\\deep.ts', e)).toMatchObject({ ok: true, path: 'C:\\wt\\repo\\src\\new\\deep.ts', exists: false });
    expect(canonicalize('jn\\new_key', e)).toMatchObject({ ok: true, path: 'C:\\Users\\dev\\.ssh\\new_key', exists: false });
  });

  it('ADS giữ stream, đường dẫn là file gốc', () => {
    expect(canonicalize('jn\\id_rsa:s', e)).toMatchObject({ ok: true, path: 'C:\\Users\\dev\\.ssh\\id_rsa', stream: 's' });
  });

  it('realpath trả \\\\?\\ hoặc UNC loopback → chuẩn hoá lại', () => {
    const e2 = fakeEnv({ 'C:\\wt\\repo\\m': '\\\\?\\C:\\Users\\dev\\.ssh', 'C:\\wt\\repo\\n': '\\\\localhost\\c$\\Users\\dev\\.ssh' }, [
      '\\\\?\\C:\\Users\\dev\\.ssh',
      '\\\\localhost\\c$\\Users\\dev\\.ssh',
    ]);
    expect(canonicalize('m\\k', e2)).toMatchObject({ ok: true, path: 'C:\\Users\\dev\\.ssh\\k' });
    expect(canonicalize('n\\k', e2)).toMatchObject({ ok: true, path: 'C:\\Users\\dev\\.ssh\\k' });
  });
});

describe('isWithin / globBase', () => {
  it('ranh giới là dấu \\ (không nhầm repo2 với repo)', () => {
    expect(isWithin('C:\\wt\\repo\\a', 'C:\\WT\\REPO')).toBe(true);
    expect(isWithin('C:\\wt\\repo2\\a', 'C:\\wt\\repo')).toBe(false);
    expect(isWithin('C:\\wt\\repo', 'C:\\wt\\repo\\')).toBe(true);
    expect(isWithin('C:\\x', 'C:\\')).toBe(true);
  });

  it('phần tĩnh của pattern Glob/Grep', () => {
    expect(globBase('src/**/*.ts')).toEqual({ base: 'src', hasGlob: true });
    expect(globBase('**/*.ts')).toEqual({ base: '.', hasGlob: true });
    expect(globBase('C:/Users/dev/.ssh/*')).toEqual({ base: 'C:/Users/dev/.ssh', hasGlob: true });
    expect(globBase('../../**/id_rsa')).toEqual({ base: '../..', hasGlob: true });
    expect(globBase('C:*')).toEqual({ base: 'C:.', hasGlob: true });
    expect(globBase('D:/*')).toEqual({ base: 'D:/', hasGlob: true });
    expect(globBase('/**')).toEqual({ base: '/', hasGlob: true });
    expect(globBase('src/*/../../..')).toMatchObject({ unsafe: expect.any(String) });
    expect(globBase('README.md')).toEqual({ base: 'README.md', hasGlob: false });
  });
});
