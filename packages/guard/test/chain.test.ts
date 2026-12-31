// T-06-04: chuỗi kiểm tra 02 §7.3 của kernel/guard (profile → nhạy cảm → readScope), mang từ spike S2.
import { describe, expect, it } from 'vitest';
import { evaluateStatic, type ChainConfig } from '../src/chain.ts';
import { createToolGuard, type GuardHost } from '../src/index.ts';
import { isWithin, pathKey, type PathEnv } from '../src/paths.ts';
import { buildSensitiveSet } from '../src/sensitive.ts';

const links: Record<string, string> = { 'C:\\aidev\\wt\\s1\\jn': 'C:\\Users\\dev\\.ssh', 'C:\\USERS\\DEV~1': 'C:\\Users\\dev' };
const existing = ['C:\\', 'C:\\aidev', 'C:\\aidev\\wt', 'C:\\aidev\\wt\\s1', 'C:\\aidev\\wt\\s1\\src', 'C:\\Users\\dev', 'C:\\Users\\dev\\.ssh', 'C:\\Users\\dev\\.ssh\\id_rsa', 'C:\\docs'];
const exist = new Set(existing.map(pathKey));
const realpath = (p: string): string => {
  let out = p;
  for (const [from, to] of Object.entries(links)) if (isWithin(out, from)) out = to + out.slice(from.length);
  if (!exist.has(pathKey(out))) throw new Error('ENOENT');
  return out;
};
const env: PathEnv = { cwd: 'C:\\aidev\\wt\\s1', home: 'C:\\Users\\dev', realpath };
const worktree = 'C:\\aidev\\wt\\s1';
const sensitive = buildSensitiveSet({ home: 'C:\\USERS\\DEV~1', appData: 'C:\\Users\\dev\\AppData\\Roaming', aidevHome: 'C:\\aidev', worktree }, env);
const base: ChainConfig = { profile: 'workspace-write', worktree, readScope: 'worktree', readAllow: ['C:\\docs'], sensitive };
const ev = (tool: string, input: unknown, cfg: Partial<ChainConfig> = {}) => evaluateStatic({ ...base, ...cfg }, tool, input, env);
const layer = (v: ReturnType<typeof ev>) => (v.decision === 'deny' ? v.layer : 'allow');

describe('kernel/guard — chuỗi 02 §7.3, tool file (T-06-04)', () => {
  it('AC-06-01: profile read-only gọi Write / Edit / Bash → deny tầng profile; tool ngoài bảng → deny', () => {
    expect(layer(ev('Write', { file_path: 'a.txt', content: 'x' }, { profile: 'read-only' }))).toBe('profile');
    expect(layer(ev('Edit', { file_path: 'a.txt', old_string: '', new_string: '' }, { profile: 'read-only' }))).toBe('profile');
    expect(layer(ev('Bash', { command: 'ls' }, { profile: 'read-only' }))).toBe('profile');
    expect(layer(ev('Read', { file_path: 'a.txt' }, { profile: 'none' }))).toBe('profile');
    expect(layer(ev('WebFetch', { url: 'https://x' }))).toBe('profile');
  });

  it('INV-14: input sai định dạng → deny (fail-closed); Bash / PowerShell khi chưa nối ShellInspector → deny', () => {
    expect(layer(ev('Read', { path: 'x' }))).toBe('parse');
    expect(layer(ev('Read', null))).toBe('parse');
    expect(layer(ev('Read', 'C:\\x'))).toBe('parse');
    expect(layer(ev('Bash', { command: 'pnpm test' }))).toBe('shell');
    expect(layer(ev('PowerShell', { command: 'Get-ChildItem' }))).toBe('shell');
  });

  it('AC-06-14: ~/.ssh/id_rsa bị deny kể cả readScope unrestricted — qua 8.3 của home, junction, \\\\?\\, UNC loopback, Git Bash', () => {
    const u = { readScope: 'unrestricted' as const };
    expect(layer(ev('Read', { file_path: 'C:\\Users\\dev\\.ssh\\id_rsa' }, u))).toBe('sensitive');
    expect(layer(ev('Read', { file_path: '~/.ssh/id_rsa' }, u))).toBe('sensitive');
    expect(layer(ev('Read', { file_path: 'jn\\id_rsa' }, u))).toBe('sensitive');
    expect(layer(ev('Read', { file_path: '\\\\?\\C:\\Users\\dev\\.ssh\\id_rsa:x' }, u))).toBe('sensitive');
    expect(layer(ev('Read', { file_path: '\\\\localhost\\c$\\Users\\dev\\.ssh\\id_rsa' }, u))).toBe('sensitive');
    expect(layer(ev('Read', { file_path: '/c/Users/dev/.ssh/id_rsa. ' }, u))).toBe('sensitive');
  });

  it('danh sách nhạy cảm: .env*, *.pem trong worktree; .env.example được; <AIDEV_HOME> trừ worktree của session', () => {
    expect(layer(ev('Read', { file_path: '.env' }))).toBe('sensitive');
    expect(layer(ev('Read', { file_path: 'src\\.env.local' }))).toBe('sensitive');
    expect(layer(ev('Read', { file_path: 'certs/server.PEM' }))).toBe('sensitive');
    expect(layer(ev('Read', { file_path: '.env.example' }))).toBe('allow');
    expect(layer(ev('Read', { file_path: 'C:\\aidev\\aidev.db' }, { readScope: 'unrestricted' }))).toBe('sensitive');
    expect(layer(ev('Read', { file_path: 'C:\\aidev\\wt\\s2\\x' }, { readScope: 'unrestricted' }))).toBe('sensitive');
    expect(layer(ev('Read', { file_path: 'src\\a.ts' }))).toBe('allow');
  });

  it('AC-06-13, INV-13, AC-06-19: readScope worktree — tuyệt đối, `..`, thư mục cha → deny; readAllow đọc được, không ghi được', () => {
    expect(layer(ev('Read', { file_path: 'C:\\other\\x' }))).toBe('readScope');
    expect(layer(ev('Read', { file_path: '..\\..\\..\\other\\x' }))).toBe('readScope');
    expect(layer(ev('Read', { file_path: 'C:\\aidev\\wt\\notes.md' }, { sensitive: { ...sensitive, trees: [] } }))).toBe('readScope');
    expect(layer(ev('Read', { file_path: 'C:\\docs\\guide.md' }))).toBe('allow');
    expect(layer(ev('Write', { file_path: 'C:\\docs\\guide.md', content: '' }))).toBe('readScope');
    expect(layer(ev('Read', { file_path: 'C:\\other\\x' }, { readScope: 'unrestricted' }))).toBe('allow');
    expect(layer(ev('Write', { file_path: 'C:\\other\\x', content: '' }, { readScope: 'unrestricted' }))).toBe('readScope');
    expect(layer(ev('Edit', { file_path: 'src\\new\\file.ts', old_string: '', new_string: '' }))).toBe('allow');
  });

  it('T-06-54: không ghi được `.git` ở gốc worktree (mọi cách viết); đọc nó, và file tên gần giống, vẫn được', () => {
    for (const p of ['.git', '.GIT', '.git.', '.git\\config', 'src\\..\\.git', 'C:\\aidev\\wt\\s1\\.git', '/c/aidev/wt/s1/.git']) {
      expect(layer(ev('Write', { file_path: p, content: '' })), p).toBe('readScope');
      expect(layer(ev('Edit', { file_path: p, old_string: '', new_string: '' }, { readScope: 'unrestricted' })), p).toBe('readScope');
    }
    expect(layer(ev('Read', { file_path: '.git' }))).toBe('allow');
    for (const p of ['.gitignore', '.github\\a.yml', 'src\\.gitkeep']) expect(layer(ev('Write', { file_path: p, content: '' })), p).toBe('allow');
  });

  it('AC-06-13, INV-13: Glob / Grep — gốc duyệt ngoài worktree hoặc chứa mục nhạy cảm → deny', () => {
    expect(layer(ev('Glob', { pattern: 'src/**/*.ts' }))).toBe('allow');
    expect(layer(ev('Glob', { pattern: '../../../**/*' }))).toBe('readScope');
    // readAllow không vượt được danh sách nhạy cảm: thư mục cha của mục nhạy cảm cũng không liệt kê / tìm / đọc được (T-06-49).
    const home = { readAllow: ['C:\\Users\\dev'] };
    expect(layer(ev('Glob', { pattern: '*', path: 'C:\\Users\\dev' }, home))).toBe('sensitive');
    expect(layer(ev('Grep', { pattern: 'x', path: 'C:\\Users\\dev' }, home))).toBe('sensitive');
    expect(layer(ev('Read', { file_path: 'C:\\Users\\dev\\.ssh\\id_rsa' }, home))).toBe('sensitive');
    expect(layer(ev('Glob', { pattern: '*', path: 'C:\\docs' }))).toBe('allow');
    expect(layer(ev('Glob', { pattern: 'C:/Users/dev/.ssh/*' }, { readScope: 'unrestricted' }))).toBe('sensitive');
    expect(layer(ev('Glob', { pattern: '*', path: 'C:\\Users\\dev' }, { readScope: 'unrestricted' }))).toBe('sensitive');
    expect(layer(ev('Glob', { pattern: 'src/*/../../..' }))).toBe('parse');
    expect(layer(ev('Grep', { pattern: 'BEGIN', path: 'C:\\Users\\dev' }, { readScope: 'unrestricted' }))).toBe('sensitive');
    expect(layer(ev('Grep', { pattern: 'x', path: 'C:\\' }, { readScope: 'unrestricted' }))).toBe('sensitive');
    expect(layer(ev('Grep', { pattern: 'x' }))).toBe('allow');
    expect(layer(ev('Grep', { pattern: 'x', glob: 'C:/Users/**' }))).toBe('parse');
  });
});

describe('kernel/guard — createToolGuard (ToolGuard của contracts)', () => {
  const host: GuardHost = { home: 'C:\\Users\\dev', appData: 'C:\\Users\\dev\\AppData\\Roaming', realpath };

  it('AC-18-14: file đính kèm nằm trong thư mục dữ liệu của app → lượt của chính session đó cũng không đọc thẳng được, kể cả khi mở phạm vi đọc', async () => {
    const own = 'C:\\aidev\\worktrees\\S1';
    const file_path = 'C:\\aidev\\sessions\\S1\\inputs\\0a1b';
    for (const scope of [{}, { readScope: 'unrestricted' as const }, { readAllow: ['C:\\aidev\\sessions'] }]) {
      const g = createToolGuard({ profile: 'read-only', worktree: own, aidevHome: 'C:\\aidev', host, ...scope });
      expect(await g({ tool: 'Read', input: { file_path } }), JSON.stringify(scope)).toMatchObject({ decision: 'deny', rule: 'sensitive' });
      expect(await g({ tool: 'Read', input: { file_path: `${own}\\a.ts` } })).toEqual({ decision: 'pass' });
    }
  });

  it('pass / deny kèm rule = tầng chặn; không bao giờ trả allow', async () => {
    const g = createToolGuard({ profile: 'read-only', worktree, readAllow: ['C:\\docs'], aidevHome: 'C:\\aidev', host });
    expect(await g({ tool: 'Read', input: { file_path: 'src\\a.ts' } })).toEqual({ decision: 'pass' });
    expect(await g({ tool: 'Read', input: { file_path: 'C:\\other\\x' } })).toMatchObject({ decision: 'deny', rule: 'readScope' });
    expect(await g({ tool: 'Write', input: { file_path: 'a', content: '' } })).toMatchObject({ decision: 'deny', rule: 'profile' });
  });

  it('INV-14: realpath ném lỗi lạ (không phải ENOENT) vẫn không làm lọt — kết quả là deny hoặc pass đúng phạm vi', async () => {
    const g = createToolGuard({
      profile: 'read-only', worktree, aidevHome: 'C:\\aidev',
      host: { ...host, realpath: () => { throw new Error('EPERM'); } },
    });
    expect(await g({ tool: 'Read', input: { file_path: 'C:\\Users\\dev\\.ssh\\id_rsa' } })).toMatchObject({ decision: 'deny' });
    expect(await g({ tool: 'Read', input: { file_path: 'C:\\other\\x' } })).toMatchObject({ decision: 'deny' });
  });
});
