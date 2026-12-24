// T-06-25: bước shell của chuỗi guard (02 §7.3, AC-06-17) — lõi quyết định theo kết quả của port `ShellInspector`.
// Lexer thật nằm ở `adapters/isolation` (test riêng); ở đây dùng bộ kiểm giả trả kết quả định sẵn.
import { describe, expect, it } from 'vitest';
import { evaluateStatic, type ChainConfig } from '../src/guard/chain.ts';
import { createToolGuard, type ShellInspection, type ShellInspector } from '../src/guard/index.ts';
import { pathKey, type PathEnv } from '../src/guard/paths.ts';
import { buildSensitiveSet } from '../src/guard/sensitive.ts';

const existing = ['C:\\', 'C:\\aidev', 'C:\\aidev\\wt', 'C:\\aidev\\wt\\s1', 'C:\\aidev\\wt\\s1\\src', 'C:\\Users\\dev', 'C:\\Users\\dev\\.ssh', 'C:\\docs'];
const exist = new Set(existing.map(pathKey));
const realpath = (p: string): string => {
  if (!exist.has(pathKey(p))) throw new Error('ENOENT');
  return p;
};
const env: PathEnv = { cwd: 'C:\\aidev\\wt\\s1', home: 'C:\\Users\\dev', realpath };
const worktree = 'C:\\aidev\\wt\\s1';
const sensitive = buildSensitiveSet({ home: 'C:\\Users\\dev', appData: 'C:\\Users\\dev\\AppData\\Roaming', aidevHome: 'C:\\aidev', worktree }, env);

/** Bộ kiểm giả: ghi lại lời gọi, trả kết quả định sẵn. */
function fake(r: ShellInspection): ShellInspector & { calls: [string, string][] } {
  const calls: [string, string][] = [];
  return { calls, paths: (cmd, shell) => (calls.push([cmd, shell]), r) };
}
const ok = (o: Partial<Extract<ShellInspection, { paths: string[] }>> = {}): ShellInspection => ({ paths: [], inlineRead: false, ...o });
const base: ChainConfig = { profile: 'workspace-write', worktree, readScope: 'worktree', readAllow: ['C:\\docs'], sensitive };
const ev = (tool: string, r: ShellInspection, cfg: Partial<ChainConfig> = {}, command = 'x') =>
  evaluateStatic({ ...base, shell: fake(r), ...cfg }, tool, { command }, env);
const deny = (v: ReturnType<typeof ev>) => (v.decision === 'deny' ? `${v.layer}: ${v.reason}` : 'allow');

describe('kernel/guard — bước shell qua port ShellInspector (T-06-25)', () => {
  it('AC-06-17: readScope worktree, `cat ~/.ssh/id_rsa` → deny (nhạy cảm); đọc ngoài worktree → deny readScope', () => {
    expect(deny(ev('Bash', ok({ paths: ['~/.ssh/id_rsa'] })))).toMatch(/^sensitive: .*best-effort/);
    expect(deny(ev('Bash', ok({ paths: ['C:\\Users\\dev\\notes.txt'] })))).toMatch(/^readScope: Đọc ngoài phạm vi/);
    expect(deny(ev('Bash', ok({ paths: ['C:\\docs\\a.md', 'src/a.ts'] })))).toBe('allow');
  });

  it('AC-06-17: readScope worktree, `node -e "...readFileSync(...)"` → deny tầng shell; unrestricted → cho (best-effort)', () => {
    expect(deny(ev('Bash', ok({ inlineRead: true })))).toMatch(/^shell: lệnh thông dịch inline/);
    expect(deny(ev('Bash', ok({ inlineRead: true }), { readScope: 'unrestricted' }))).toBe('allow');
    expect(deny(ev('Bash', ok({ inlineRead: true, inlineSensitive: true }), { readScope: 'unrestricted' }))).toMatch(/^sensitive: /);
  });

  it('INV-14: không phân tích được → deny (cả readScope unrestricted); thiếu command → parse', () => {
    expect(deny(ev('Bash', { unparsable: true, reason: 'pwsh -EncodedCommand' }))).toMatch(/^shell: lệnh không phân tích được \(pwsh -EncodedCommand\)/);
    expect(deny(ev('PowerShell', { unparsable: true }, { readScope: 'unrestricted' }))).toMatch(/^shell: /);
    expect(deny(evaluateStatic({ ...base, shell: fake(ok()) }, 'Bash', { cmd: 'ls' }, env))).toMatch(/^parse: /);
  });

  it('redirect ghi ra ngoài worktree → deny kể cả readScope unrestricted (ghi chỉ trong worktree, 02 §7.1)', () => {
    expect(deny(ev('Bash', ok({ writes: ['C:\\docs\\out.txt'] }), { readScope: 'unrestricted' }))).toMatch(/^readScope: Ghi ngoài phạm vi/);
    expect(deny(ev('Bash', ok({ writes: ['out.txt'] })))).toBe('allow');
    expect(deny(ev('Bash', ok({ writes: ['.git'] }), { readScope: 'unrestricted' }))).toMatch(/^readScope: Không được sửa .*\.git/);
  });

  it('đọc đệ quy (searches): thư mục chứa mục nhạy cảm → deny ở cả readScope unrestricted (như Grep); thư mục thường → cho', () => {
    expect(deny(ev('Bash', ok({ searches: ['C:\\Users\\dev'] }), { readScope: 'unrestricted' }))).toMatch(/^sensitive: .*chứa mục nhạy cảm/);
    expect(deny(ev('Bash', ok({ paths: ['C:\\Users\\dev'] }), { readScope: 'unrestricted' }))).toBe('allow');
    expect(deny(ev('Bash', ok({ searches: ['src'] })))).toBe('allow');
    expect(deny(ev('Bash', ok({ searches: ['C:\\docs'] })))).toBe('allow');
  });

  it('PowerShell gọi bộ kiểm với dialect powershell; Bash với bash', () => {
    const f = fake(ok());
    evaluateStatic({ ...base, shell: f }, 'PowerShell', { command: 'gc a' }, env);
    evaluateStatic({ ...base, shell: f }, 'Bash', { command: 'cat a' }, env);
    expect(f.calls).toEqual([['gc a', 'powershell'], ['cat a', 'bash']]);
  });

  it('createToolGuard: có shell → Bash qua bước shell; không có → deny (fail-closed)', async () => {
    const host = { home: 'C:\\Users\\dev', appData: 'C:\\Users\\dev\\AppData\\Roaming', realpath };
    const o = { profile: 'workspace-write' as const, worktree, aidevHome: 'C:\\aidev', host };
    const call = { tool: 'Bash', input: { command: 'cat src/a.ts' } };
    expect(await createToolGuard({ ...o, shell: fake(ok({ paths: ['src/a.ts'] })) })(call)).toEqual({ decision: 'pass' });
    expect(await createToolGuard(o)(call)).toMatchObject({ decision: 'deny', rule: 'shell' });
    expect(await createToolGuard({ ...o, shell: fake(ok({ paths: ['~/.ssh/id_rsa'] })) })(call)).toMatchObject({ decision: 'deny', rule: 'sensitive' });
  });

  it('bộ kiểm ném lỗi → deny (INV-14)', async () => {
    const shell: ShellInspector = { paths: () => { throw new Error('boom'); } };
    const host = { home: 'C:\\Users\\dev', appData: 'C:\\Users\\dev\\AppData\\Roaming', realpath };
    const g = createToolGuard({ profile: 'workspace-write', worktree, aidevHome: 'C:\\aidev', host, shell });
    expect(await g({ tool: 'Bash', input: { command: 'ls' } })).toMatchObject({ decision: 'deny', rule: 'parse' });
  });
});
