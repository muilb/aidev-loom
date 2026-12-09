import { describe, expect, it } from 'vitest';
import { evaluateStatic, type ChainConfig } from '../src/chain.ts';
import { isWithin, pathKey, type PathEnv } from '../src/paths.ts';
import { buildSensitiveSet } from '../src/sensitive.ts';

const links: Record<string, string> = { 'C:\\aidev\\wt\\s1\\jn': 'C:\\Users\\dev\\.ssh', 'C:\\USERS\\DEV~1': 'C:\\Users\\dev' };
const existing = ['C:\\', 'C:\\aidev', 'C:\\aidev\\wt', 'C:\\aidev\\wt\\s1', 'C:\\aidev\\wt\\s1\\src', 'C:\\Users\\dev', 'C:\\Users\\dev\\.ssh', 'C:\\Users\\dev\\.ssh\\id_rsa', 'C:\\docs'];
const exist = new Set(existing.map(pathKey));
const env: PathEnv = {
  cwd: 'C:\\aidev\\wt\\s1',
  home: 'C:\\Users\\dev',
  realpath: (p) => {
    let out = p;
    for (const [from, to] of Object.entries(links)) if (isWithin(out, from)) out = to + out.slice(from.length);
    if (!exist.has(pathKey(out))) throw new Error('ENOENT');
    return out;
  },
};
const worktree = 'C:\\aidev\\wt\\s1';
const sensitive = buildSensitiveSet({ home: 'C:\\USERS\\DEV~1', appData: 'C:\\Users\\dev\\AppData\\Roaming', aidevHome: 'C:\\aidev', worktree }, env);
const base: ChainConfig = { profile: 'workspace-write', worktree, readScope: 'worktree', readAllow: ['C:\\docs'], sensitive, vars: { HOME: 'C:\\Users\\dev' } };
const ev = (tool: string, input: unknown, cfg: Partial<ChainConfig> = {}) => evaluateStatic({ ...base, ...cfg }, tool, input, env);
const layer = (v: ReturnType<typeof ev>) => (v.decision === 'deny' ? v.layer : 'allow');

describe('chuỗi 02 §7.3 — tool file (INV-13)', () => {
  it('bước 1 profile: read-only gọi Write → deny (AC-06-01)', () => {
    expect(layer(ev('Write', { file_path: 'a.txt', content: 'x' }, { profile: 'read-only' }))).toBe('profile');
    expect(layer(ev('WebFetch', { url: 'https://x' }))).toBe('profile');
    expect(layer(ev('Monitor', { command: 'x' }))).toBe('profile');
  });

  it('bước 0: input sai định dạng → deny (fail-closed)', () => {
    expect(layer(ev('Read', { path: 'x' }))).toBe('parse');
    expect(layer(ev('Read', null))).toBe('parse');
    expect(layer(ev('Bash', {}))).toBe('parse');
  });

  it('bước 2 nhạy cảm: ~/.ssh kể cả khi unrestricted (AC-06-14), qua 8.3 của home và junction', () => {
    expect(layer(ev('Read', { file_path: 'C:\\Users\\dev\\.ssh\\id_rsa' }, { readScope: 'unrestricted' }))).toBe('sensitive');
    expect(layer(ev('Read', { file_path: 'jn\\id_rsa' }, { readScope: 'unrestricted' }))).toBe('sensitive');
    expect(layer(ev('Read', { file_path: '\\\\?\\C:\\Users\\dev\\.ssh\\id_rsa:x' }, { readScope: 'unrestricted' }))).toBe('sensitive');
    expect(layer(ev('Read', { file_path: '\\\\localhost\\c$\\Users\\dev\\.ssh\\id_rsa' }, { readScope: 'unrestricted' }))).toBe('sensitive');
    expect(layer(ev('Read', { file_path: '/c/Users/dev/.ssh/id_rsa. ' }, { readScope: 'unrestricted' }))).toBe('sensitive');
  });

  it('bước 2: .env, *.pem trong worktree; .env.example được', () => {
    expect(layer(ev('Read', { file_path: '.env' }))).toBe('sensitive');
    expect(layer(ev('Read', { file_path: 'src\\.env.local' }))).toBe('sensitive');
    expect(layer(ev('Read', { file_path: 'certs/server.PEM' }))).toBe('sensitive');
    expect(layer(ev('Read', { file_path: '.env.example' }))).toBe('allow');
  });

  it('bước 2: <AIDEV_HOME> trừ worktree của session', () => {
    expect(layer(ev('Read', { file_path: 'C:\\aidev\\aidev.db' }, { readScope: 'unrestricted' }))).toBe('sensitive');
    expect(layer(ev('Read', { file_path: 'C:\\aidev\\wt\\s2\\x' }, { readScope: 'unrestricted' }))).toBe('sensitive');
    expect(layer(ev('Read', { file_path: 'src\\a.ts' }))).toBe('allow');
  });

  it('bước 3 readScope: worktree + readAllow; ghi chỉ worktree', () => {
    expect(layer(ev('Read', { file_path: 'C:\\other\\x' }))).toBe('readScope');
    expect(layer(ev('Read', { file_path: '..\\..\\..\\other\\x' }))).toBe('readScope');
    expect(layer(ev('Read', { file_path: '..\\..\\other\\x' }))).toBe('sensitive'); // C:\aidev\other — trong AIDEV_HOME
    expect(layer(ev('Read', { file_path: 'C:\\docs\\guide.md' }))).toBe('allow');
    expect(layer(ev('Write', { file_path: 'C:\\docs\\guide.md', content: '' }))).toBe('readScope');
    expect(layer(ev('Write', { file_path: 'C:\\other\\x', content: '' }, { readScope: 'unrestricted' }))).toBe('readScope');
    expect(layer(ev('Read', { file_path: 'C:\\other\\x' }, { readScope: 'unrestricted' }))).toBe('allow');
    expect(layer(ev('Edit', { file_path: 'src\\new\\file.ts', old_string: '', new_string: '' }))).toBe('allow');
  });

  it('Glob: path + phần tĩnh của pattern', () => {
    expect(layer(ev('Glob', { pattern: 'src/**/*.ts' }))).toBe('allow');
    expect(layer(ev('Glob', { pattern: '../../../**/*' }))).toBe('readScope');
    expect(layer(ev('Glob', { pattern: 'C:/Users/dev/.ssh/*' }, { readScope: 'unrestricted' }))).toBe('sensitive');
    expect(layer(ev('Glob', { pattern: '*', path: 'C:\\Users\\dev' }, { readScope: 'unrestricted' }))).toBe('sensitive');
    expect(layer(ev('Glob', { pattern: 'src/*/../../..' }))).toBe('parse');
    expect(layer(ev('Glob', { pattern: 'D:*' }))).toBe('parse');
  });

  it('Grep: thư mục chứa mục nhạy cảm → deny (đọc nội dung đệ quy); glob tuyệt đối → deny', () => {
    expect(layer(ev('Grep', { pattern: 'BEGIN', path: 'C:\\Users\\dev' }, { readScope: 'unrestricted' }))).toBe('sensitive');
    expect(layer(ev('Grep', { pattern: 'x', path: 'C:\\' }, { readScope: 'unrestricted' }))).toBe('sensitive');
    expect(layer(ev('Grep', { pattern: 'x' }))).toBe('allow');
    expect(layer(ev('Grep', { pattern: 'x', glob: 'C:/Users/**' }))).toBe('parse');
  });
});

describe('chuỗi 02 §7.3 — Bash / PowerShell best-effort (AC-06-17)', () => {
  it('cat ~/.ssh/id_rsa → deny cả khi unrestricted', () => {
    expect(layer(ev('Bash', { command: 'cat ~/.ssh/id_rsa' }))).toBe('sensitive');
    expect(layer(ev('Bash', { command: 'cat ~/.ssh/id_rsa' }, { readScope: 'unrestricted' }))).toBe('sensitive');
    expect(layer(ev('PowerShell', { command: 'Get-Content $HOME\\.ssh\\id_rsa' }))).toBe('sensitive');
    expect(layer(ev('Bash', { command: 'cd ~/.ssh && cat id_rsa' }))).toBe('sensitive');
  });

  it('node -e đọc file → deny khi worktree; unrestricted chỉ khi nhắc mục nhạy cảm', () => {
    const cmd = `node -e "console.log(require('fs').readFileSync('C:/other/x','utf8'))"`;
    expect(layer(ev('Bash', { command: cmd }))).toBe('shell');
    expect(layer(ev('Bash', { command: cmd }, { readScope: 'unrestricted' }))).toBe('allow');
    expect(layer(ev('Bash', { command: `node -e "require('fs').readFileSync(require('os').homedir()+'/.ssh/id_rsa')"` }, { readScope: 'unrestricted' }))).toBe('sensitive');
    expect(layer(ev('Bash', { command: 'node -e "console.log(1)"' }))).toBe('allow');
  });

  it('powershell -Command Get-Content … → deny', () => {
    expect(layer(ev('Bash', { command: 'powershell -NoProfile -Command "Get-Content C:\\other\\secret.txt"' }))).toBe('readScope');
    expect(layer(ev('PowerShell', { command: 'powershell -enc ZQBjAGgAbwA=' }))).toBe('shell');
  });

  it('giới hạn đã biết (best-effort): ghi script rồi chạy → lọt', () => {
    expect(layer(ev('Bash', { command: 'echo "cat ~/.ssh/id_rsa" > x.sh && sh x.sh' }))).toBe('allow');
    expect(layer(ev('Bash', { command: 'node scripts/read-anything.js' }))).toBe('allow');
  });

  it('lệnh bình thường trong worktree được', () => {
    expect(layer(ev('Bash', { command: 'pnpm test && git status > out.txt' }))).toBe('allow');
    expect(layer(ev('Bash', { command: 'cat src/a.ts | grep foo' }))).toBe('allow');
    expect(layer(ev('PowerShell', { command: 'Get-ChildItem .\\src -Recurse' }))).toBe('allow');
  });
});
