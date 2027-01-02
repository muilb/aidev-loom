// T-06-71: AC-06-61, INV-13 — luật đường dẫn của Linux trên cây thư mục giả, chạy được trên cả hai hệ.
import { describe, expect, it } from 'vitest';
import { buildDenyRules } from '../src/deny-rules.ts';
import { createToolGuard, type GuardHost, hostGuardEnv, type ShellInspection } from '../src/index.ts';
import type { PathEnv } from '../src/path-rules.ts';
import { linuxPaths } from '../src/paths-linux.ts';

const WT = '/home/dev/app';
const fail = (code: string): never => {
  throw Object.assign(new Error(code), { code });
};

/** Cây giả: đường dẫn → `null` (file, thư mục) hoặc đích của liên kết. */
const TREE: Record<string, string | null> = {
  '/home': null, '/home/dev': null, '/home/dev/.ssh': null, '/home/dev/.ssh/id_rsa': null, '/home/dev/app2': null,
  [WT]: null, [`${WT}/src`]: null, [`${WT}/src/a.ts`]: null, [`${WT}/s.txt`]: null,
  '/out': null, '/out/sub': null, '/out/s.txt': null,
  [`${WT}/link`]: '/out/sub', [`${WT}/inner`]: 'src', [`${WT}/dangling`]: '/out/new.txt', [`${WT}/loop`]: 'loop', [`${WT}/self`]: '/proc/self/root',
  '/home/dev/wt-link': 'app', '/proc': null, '/proc/cpuinfo': null, '/dev': null, '/dev/fd': '/proc/self/fd', '/dev/stdin': '/proc/self/fd/0',
};
function readLink(p: string): string | null {
  if (p.startsWith('/locked/')) return fail('EACCES');
  return p in TREE ? (TREE[p] ?? null) : fail('ENOENT');
}
const env: PathEnv = { cwd: WT, home: '/home/dev', realpath: (p) => p, readLink, rules: linuxPaths };
const canon = (p: string, e: PathEnv = env): string => {
  const r = linuxPaths.canonicalize(p, e);
  return r.ok ? r.path : `ERR ${r.reason}`;
};

describe('AC-06-61, INV-13: Linux mở file nào thì guard xét đúng file đó', () => {
  it('tuyệt đối, tương đối tính từ worktree, `~`, `.`, `..`, nhiều dấu `/`', () => {
    expect(canon('src/a.ts')).toBe(`${WT}/src/a.ts`);
    expect(canon('./src/..//s.txt')).toBe(`${WT}/s.txt`);
    expect(canon('../app2/x')).toBe('/home/dev/app2/x');
    expect(canon('//home/dev/.ssh/')).toBe('/home/dev/.ssh');
    expect(canon('~/.ssh/id_rsa')).toBe('/home/dev/.ssh/id_rsa');
    expect(canon('~')).toBe('/home/dev');
    expect(canon('/../..')).toBe('/');
  });

  it('hoa thường, `\\`, `:`, khoảng trắng và dấu chấm cuối là một phần của tên', () => {
    for (const name of ['S.TXT', 'a\\b', 'c:x', 'x ', 'x.']) expect(canon(name)).toBe(`${WT}/${name}`);
    expect(linuxPaths.isWithin('/home/dev/APP/x', WT)).toBe(false);
    expect(linuxPaths.isWithin('/home/dev/app2', WT)).toBe(false);
    expect(linuxPaths.isWithin(WT, `${WT}/`)).toBe(true);
    expect(linuxPaths.isWithin('/x', '/')).toBe(true);
  });

  it('liên kết: theo tới đích, kể cả đích chưa tồn tại', () => {
    expect(canon('link/a')).toBe('/out/sub/a');
    expect(canon('inner/a.ts')).toBe(`${WT}/src/a.ts`);
    expect(canon('dangling')).toBe('/out/new.txt');
    expect(canon('src/new/b.ts')).toBe(`${WT}/src/new/b.ts`);
    expect(canon('loop')).toMatch(/^ERR quá nhiều liên kết/);
    expect(canon('x', { ...env, cwd: '/home/dev/wt-link' })).toBe(`${WT}/x`);
  });

  it('đường dẫn có `..`: chỉ nhận khi xác định được đúng một file', () => {
    expect(canon('link/../s.txt')).toMatch(/^ERR không xác định được đúng một file/);
    expect(canon('inner/../s.txt')).toBe(`${WT}/s.txt`);
    expect(canon('chua-co/../s.txt')).toBe(`${WT}/s.txt`);
    expect(canon('../x', { ...env, cwd: '/home/dev/wt-link' })).toBe('/home/dev/x');
  });

  it('đường dẫn theo tiến trình → lỗi; mục chung của máy → được', () => {
    for (const p of [
      '/proc/self/root/home/dev/.ssh/id_rsa', '/proc/self/cwd/s.txt', '/proc/12/cwd/s.txt', '/proc/12/fd/3', '/proc/thread-self/root/x', '/proc/self/task/12/root/x',
      '/proc/self/environ', '/dev/fd/3', '/dev/stdin', 'self/home/dev/.ssh/id_rsa', '/proc', '../../../proc/self/cwd/s.txt',
    ]) expect(canon(p), p).toMatch(/^ERR đường dẫn theo tiến trình/);
    expect(canon('/proc/cpuinfo')).toBe('/proc/cpuinfo');
  });

  it('không xác định được → lỗi', () => {
    for (const p of ['', 'a\0b', 'a\nb', '~other/x', '/locked/a']) expect(canon(p), JSON.stringify(p)).toMatch(/^ERR/);
    expect(canon('~/x', { ...env, readLink: (p) => (p === `${WT}/~` ? '/out' : readLink(p)) })).toMatch(/^ERR thư mục làm việc có mục tên/);
    expect(canon('a', { ...env, readLink: () => '/out/\uFFFD' })).toMatch(/^ERR đích của liên kết/);
    expect(canon('a', { ...env, cwd: 'app' })).toMatch(/^ERR/);
    expect(canon('/a', { cwd: WT, home: '/home/dev', realpath: (p) => p })).toMatch(/^ERR/);
  });

  it('phần cố định của pattern Glob', () => {
    const g = linuxPaths.globBase;
    expect(g('src/**/*.ts')).toEqual({ base: 'src', hasGlob: true });
    expect(g('**/*.{ts,tsx}')).toEqual({ base: '.', hasGlob: true });
    expect(g('/etc/*')).toEqual({ base: '/etc', hasGlob: true });
    expect(g('/*')).toEqual({ base: '/', hasGlob: true });
    expect(g('app/(shop)/page.tsx')).toEqual({ base: 'app/(shop)/page.tsx', hasGlob: false });
    for (const p of ['*/../x', '{..,src}/*', '{../..,src}/**', '@(..|src)/*', 'src/\\.\\./*', '{/etc,src}/*']) expect(g(p), p).toMatchObject({ unsafe: expect.any(String) });
  });
});

describe('AC-06-61, INV-13: tool file và lệnh shell theo luật Linux', () => {
  const host: GuardHost = { home: '/home/dev', appData: '/home/dev/.config', realpath: (p) => (p in TREE ? p : fail('ENOENT')), readLink, listDir: () => ['db', 'wt'], rules: linuxPaths };
  const ask = async (tool: string, input: unknown, readScope: 'worktree' | 'unrestricted' = 'worktree', shell?: ShellInspection): Promise<string> => {
    const guard = createToolGuard({ profile: 'workspace-write', worktree: WT, aidevHome: '/home/dev/.aidev', readScope, host, ...(shell ? { shell: { paths: () => shell } } : {}) });
    const d = await guard({ tool, input });
    return d.decision === 'deny' ? d.rule : 'pass';
  };

  it('đọc, ghi trong worktree thì qua; ngoài worktree thì chặn', async () => {
    for (const p of ['src/a.ts', `${WT}/src/a.ts`, 'inner/a.ts']) expect(await ask('Read', { file_path: p }), p).toBe('pass');
    for (const p of ['/out/s.txt', '../app2/x', 'link/a', '/home/dev/APP/src/a.ts']) expect(await ask('Read', { file_path: p }), p).toBe('readScope');
    expect(await ask('Read', { file_path: 'link/../s.txt' })).toBe('parse');
    for (const tool of ['Write', 'Edit']) {
      expect(await ask(tool, { file_path: 'src/new.ts' })).toBe('pass');
      for (const p of ['link/a', 'dangling']) expect(await ask(tool, { file_path: p }, 'unrestricted'), p).toBe('readScope');
      expect(await ask(tool, { file_path: '.git' })).toBe('readScope');
    }
  });

  it('Glob, Grep: gốc duyệt ngoài phạm vi hoặc không rõ → chặn', async () => {
    expect(await ask('Glob', { pattern: 'src/**/*.ts' })).toBe('pass');
    expect(await ask('Glob', { pattern: '*', path: 'link' })).toBe('readScope');
    expect(await ask('Glob', { pattern: '{..,src}/*' })).toBe('parse');
    expect(await ask('Grep', { pattern: 'x', path: 'src' })).toBe('pass');
    expect(await ask('Grep', { pattern: 'x', path: 'link' })).toBe('readScope');
    expect(await ask('Grep', { pattern: 'x', path: '~' }, 'unrestricted')).toBe('sensitive');
  });

  it('mục nhạy cảm bị chặn kể cả khi đọc không giới hạn', async () => {
    for (const p of ['~/.ssh/id_rsa', '../.ssh/id_rsa', '/home/dev/.ssh/id_rsa', 'src/.env', 'KEY.PEM', '/home/dev/.aidev/db']) expect(await ask('Read', { file_path: p }, 'unrestricted'), p).toBe('sensitive');
    for (const p of ['/proc/self/root/home/dev/.ssh/id_rsa', '/dev/fd/3']) expect(await ask('Read', { file_path: p }, 'unrestricted'), p).toBe('parse');
    expect(await ask('Bash', { command: 'x' }, 'unrestricted', { paths: ['link/../s.txt'], inlineRead: false })).toBe('parse');
  });

  it('rule deny của provider viết theo đường dẫn Linux', () => {
    const rules = buildDenyRules({ home: '/home/dev', appData: '/home/dev/.config', aidevHome: '/home/dev/.aidev', worktree: '/home/dev/.aidev/wt/s1' }, { ...host, listDir: (d) => (d === '/home/dev/.aidev' ? ['a\\b', 'wt'] : ['s1', 'S1']) });
    expect(rules).toEqual(expect.arrayContaining(['Read(//home/dev/.ssh/**)', 'Edit(//home/dev/.npmrc)', 'Read(//home/dev/.aidev/a?b)', 'Read(//home/dev/.aidev/wt/S1/**)']));
    expect(rules).not.toContain('Read(//home/dev/.aidev/wt/s1)');
  });

  it('hostGuardEnv: chỉ hệ Linux nhận luật Linux; vắng thì theo Windows', async () => {
    expect(hostGuardEnv('linux').rules).toBe(linuxPaths);
    expect(hostGuardEnv('win32').rules).toBeUndefined();
    const guard = createToolGuard({ profile: 'read-only', worktree: WT, aidevHome: '/x', host: { home: '/home/dev', appData: '/a', realpath: (p) => p } });
    expect(await guard({ tool: 'Read', input: { file_path: `${WT}/src/a.ts` } })).toMatchObject({ decision: 'deny' });
  });
});
