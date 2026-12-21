// T-06-27 (F06 R2b, 02 §7.3): lượt nạp plugin snapshot chỉ được ĐỌC đúng thư mục `<AIDEV_HOME>/plugins/<hash>/plugin` của session.
import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDenyRules, createToolGuard, type GuardHost, type ShellInspection, type ToolGuardOptions } from '../src/guard/index.ts';
import { isWithin, pathKey } from '../src/guard/paths.ts';

const HOME = 'C:\\aidev';
const DIR = 'C:\\aidev\\plugins\\h1\\plugin';
const WT = 'C:\\aidev\\worktrees\\s1';
const EXIST = new Set([
  'C:\\', HOME, `${HOME}\\plugins`, `${HOME}\\plugins\\h1`, `${HOME}\\plugins\\h1\\CLAUDE.md`, DIR, `${DIR}\\skills`, `${DIR}\\skills\\review`,
  `${HOME}\\plugins\\h2`, `${HOME}\\plugins\\h2\\plugin`, `${HOME}\\worktrees`, WT, 'C:\\repo', 'C:\\Users\\dev',
].map(pathKey));
/** Link giả: trong plugin trỏ ra ngoài, và trong worktree trỏ vào plugin / vào AIDEV_HOME. */
const LINKS: Record<string, string> = {
  [`${DIR}\\skills\\review\\out`]: `${HOME}\\plugins\\h2`, [`${WT}\\vao`]: DIR, [`${WT}\\nha`]: HOME, 'C:\\AIDEV~1': HOME,
};
const host: GuardHost = {
  home: 'C:\\Users\\dev', appData: 'C:\\Users\\dev\\AppData\\Roaming',
  realpath: (p) => {
    let out = p.replace(/\//g, '\\');
    for (const [from, to] of Object.entries(LINKS)) if (isWithin(out, from)) out = to + out.slice(from.length);
    if (!EXIST.has(pathKey(out))) throw new Error('ENOENT');
    return out;
  },
};
const guard = (o: Partial<ToolGuardOptions> = {}) =>
  createToolGuard({ profile: 'workspace-write', worktree: WT, aidevHome: HOME, host, pluginDir: DIR, ...o });
const read = async (file_path: string, o: Partial<ToolGuardOptions> = {}) => {
  const d = await guard(o)({ tool: 'Read', input: { file_path } });
  return d.decision === 'deny' ? d.rule : 'pass';
};
const shell = async (r: Partial<Extract<ShellInspection, { paths: string[] }>>) => {
  const d = await guard({ shell: { paths: () => ({ paths: [], inlineRead: false, ...r }) } })({ tool: 'Bash', input: { command: 'x' } });
  return d.decision === 'deny' ? d.rule : 'pass';
};

describe('kernel/guard — quyền đọc thư mục plugin của lượt (T-06-27)', () => {
  it('đọc, Grep, Glob trong thư mục plugin được; không có pluginDir thì vẫn chặn như cũ', async () => {
    expect(await read(`${DIR}\\skills\\review\\ref.txt`)).toBe('pass');
    for (const [tool, input] of [['Grep', { pattern: 'x', path: `${DIR}\\skills` }], ['Glob', { pattern: '**/*', path: DIR }]] as const) {
      expect(await guard()({ tool, input })).toMatchObject({ decision: 'pass' });
      expect(await guard({ pluginDir: undefined })({ tool, input })).toMatchObject({ decision: 'deny', rule: 'sensitive' });
    }
    expect(await read(`${DIR}\\skills\\review\\ref.txt`, { pluginDir: undefined })).toBe('sensitive');
  });

  it('phần khác của <AIDEV_HOME> vẫn chặn: CLAUDE.md cạnh plugin, hash khác, tên bắt đầu giống, db, thư mục cha', async () => {
    for (const p of [
      `${HOME}\\plugins\\h1\\CLAUDE.md`, `${HOME}\\plugins\\h1`, `${HOME}\\plugins\\h2\\plugin\\skills\\a.md`, `${DIR}-khac\\a.md`,
      `${HOME}\\aidev.db`, `${HOME}\\plugins`, `${HOME}\\worktrees\\s2\\a.ts`,
    ]) expect(await read(p), p).toBe('sensitive');
    expect(await guard()({ tool: 'Grep', input: { pattern: 'x', path: `${HOME}\\plugins` } })).toMatchObject({ rule: 'sensitive' });
  });

  it('đường vòng: `..` ra khỏi plugin, link trong plugin trỏ ra ngoài → chặn; khác hoa thường, 8.3, `..` rồi quay lại, link vào plugin → đúng đích thật', async () => {
    expect(await read(`${DIR}\\skills\\..\\..\\CLAUDE.md`)).toBe('sensitive');
    expect(await read(`${DIR}/../../h2/plugin/a.md`)).toBe('sensitive');
    expect(await read(`${DIR}\\skills\\review\\out\\plugin\\a.md`)).toBe('sensitive');
    expect(await read(`${WT}\\nha\\aidev.db`)).toBe('sensitive');
    expect(await read('C:\\AIDEV~1\\plugins\\h2\\plugin\\a.md')).toBe('sensitive');
    expect(await read('c:\\AIDEV\\Plugins\\H2\\PLUGIN\\a.md')).toBe('sensitive');
    for (const p of ['c:\\AIDEV\\Plugins\\H1\\PLUGIN\\Skills\\a.md', 'C:\\AIDEV~1\\plugins\\h1\\plugin\\a.md', `${DIR}\\..\\plugin\\a.md`, `${WT}\\vao\\a.md`]) {
      expect(await read(p), p).toBe('pass');
    }
  });

  it('thư mục plugin bị thay bằng link giữa lượt → đích mới không được mở theo', async () => {
    let swapped = false;
    const g = guard({ host: { ...host, realpath: (p) => host.realpath(swapped && isWithin(p, DIR) ? HOME + p.slice(DIR.length) : p) } });
    const db = { tool: 'Read', input: { file_path: `${DIR}\\aidev.db` } };
    expect(await g(db)).toMatchObject({ decision: 'pass' }); // trước khi thay: file (chưa có) trong plugin
    swapped = true;
    expect(await g(db)).toMatchObject({ decision: 'deny', rule: 'sensitive' });
  });

  it('không cho ghi (Write, Edit, shell), kể cả qua link và khi readScope unrestricted; đọc qua shell theo cùng luật', async () => {
    for (const p of [`${DIR}\\skills\\review\\SKILL.md`, `${WT}\\vao\\a.md`, 'c:\\AIDEV\\PLUGINS\\H1\\plugin\\a.md']) {
      for (const readScope of ['worktree', 'unrestricted'] as const) {
        expect(await guard({ readScope })({ tool: 'Write', input: { file_path: p, content: '' } })).toMatchObject({ decision: 'deny' });
        expect(await guard({ readScope })({ tool: 'Edit', input: { file_path: p, old_string: 'a', new_string: 'b' } })).toMatchObject({ decision: 'deny' });
      }
      expect(await shell({ writes: [p] })).not.toBe('pass');
    }
    expect(await shell({ paths: [`${DIR}\\skills\\review\\run.sh`] })).toBe('pass');
    expect(await shell({ searches: [`${DIR}\\skills`] })).toBe('pass');
    for (const p of [`${HOME}\\plugins\\h1\\CLAUDE.md`, `${DIR}\\skills\\review\\out\\x`, `${DIR}\\..\\..\\..\\aidev.db`, 'C:\\AIDEV~1\\aidev.db']) {
      expect(await shell({ paths: [p] }), p).toBe('sensitive');
    }
    expect(await shell({ searches: [`${HOME}\\plugins`] })).toBe('sensitive');
  });

  it('danh sách nhạy cảm vẫn thắng trong thư mục plugin', async () => {
    for (const n of ['.env', '.ENV.local', 'key.pem', 'a.PFX']) {
      expect(await read(`${DIR}\\skills\\review\\${n}`), n).toBe('sensitive');
      expect(await shell({ paths: [`${DIR}\\skills\\review\\${n}`] }), n).toBe('sensitive');
    }
  });

  it('tool Skill chỉ qua khi lượt bật skills; profile none và read-only cũng vậy', async () => {
    for (const profile of ['none', 'read-only', 'workspace-write'] as const) {
      expect(await guard({ profile, skills: true })({ tool: 'Skill', input: { skill: 'repo:review' } })).toMatchObject({ decision: 'pass' });
      expect(await guard({ profile })({ tool: 'Skill', input: { skill: 'repo:review' } })).toMatchObject({ decision: 'deny', rule: 'profile' });
    }
  });
});

describe('kernel/guard — rule deny khi có plugin (T-06-27)', () => {
  const tree: Record<string, string[]> = {
    [HOME]: ['aidev.db', 'plugins', 'worktrees'], [`${HOME}\\plugins`]: ['h1', 'h2'], [`${HOME}\\plugins\\h1`]: ['CLAUDE.md', 'plugin'], [`${HOME}\\worktrees`]: ['s1', 's2'],
  };
  const rules = (worktree: string, pluginDir?: string) => {
    const all = createDenyRules({ worktree, aidevHome: HOME, pluginDir, host: { ...host, listDir: (d) => tree[d] ?? [] } });
    return (tool: string, p: string): boolean => all.some((r) => {
      const m = /^(\w+)\(\/\/c\/(.*)\)$/.exec(r);
      if (m?.[1] !== tool) return false;
      const pat = (m[2] ?? '').toLowerCase();
      return pat.endsWith('/**') ? `${p}/`.startsWith(pat.slice(0, -2)) : pat === p;
    });
  };

  it.each([['worktree trong AIDEV_HOME', WT], ['worktree ngoài AIDEV_HOME', 'C:\\repo']])('%s: Read chừa đúng thư mục plugin, Edit không chừa', (_n, wt) => {
    const hit = rules(wt, DIR);
    expect(hit('Read', 'aidev/plugins/h1/plugin/skills/a.md')).toBe(false);
    expect(hit('Edit', 'aidev/plugins/h1/plugin/skills/a.md')).toBe(true);
    for (const p of ['aidev/aidev.db', 'aidev/plugins/h1/claude.md', 'aidev/plugins/h2/plugin/a.md', 'aidev/worktrees/s2/a.ts']) {
      for (const tool of ['Read', 'Edit']) expect(hit(tool, p), `${tool} ${p}`).toBe(true);
    }
    for (const tool of ['Read', 'Edit']) expect(hit(tool, 'aidev/worktrees/s1/a.ts')).toBe(wt !== WT);
  });

  it('không có plugin → rule như trước, chặn cả cây plugins', () => {
    for (const wt of [WT, 'C:\\repo']) for (const tool of ['Read', 'Edit']) expect(rules(wt)(tool, 'aidev/plugins/h1/plugin/a.md')).toBe(true);
  });
});

function shortName(p: string): string {
  const cmd = `/d /c "for %I in ("${p}") do @echo %~sI"`;
  return execFileSync('cmd.exe', [cmd], { encoding: 'utf8', windowsVerbatimArguments: true } as ExecFileSyncOptionsWithStringEncoding).trim();
}

describe.skipIf(process.platform !== 'win32')('kernel/guard — thư mục plugin trên NTFS thật (T-06-27)', () => {
  let root = '';
  let dir = '';
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'plug-'));
    dir = path.join(root, 'aidev home long', 'plugins', 'hash one long name', 'plugin');
    fs.mkdirSync(path.join(dir, 'skills'), { recursive: true });
    fs.mkdirSync(path.join(root, 'aidev home long', 'plugins', 'hash two long name', 'plugin'), { recursive: true });
    fs.mkdirSync(path.join(root, 'wt'));
    fs.writeFileSync(path.join(dir, 'skills', 'a.md'), 'x');
    fs.writeFileSync(path.join(root, 'aidev home long', 'aidev.db'), 'x');
  });
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  const real = () => createToolGuard({
    profile: 'read-only', worktree: path.join(root, 'wt'), aidevHome: path.join(root, 'aidev home long'), pluginDir: dir,
    host: { home: path.join(root, 'home'), appData: path.join(root, 'home', 'AppData'), realpath: (p) => fs.realpathSync.native(p) },
  });
  const rd = async (g: ReturnType<typeof real>, p: string) => {
    const d = await g({ tool: 'Read', input: { file_path: p } });
    return d.decision === 'deny' ? d.rule : 'pass';
  };

  it('tên 8.3 và chữ hoa trỏ đúng đích thật; junction trong plugin trỏ ra ngoài bị chặn', async () => {
    const g = real();
    const home = path.join(root, 'aidev home long');
    expect(await rd(g, path.join(shortName(dir), 'skills', 'A.MD'))).toBe('pass');
    expect(await rd(g, path.join(shortName(home), 'aidev.db'))).toBe('sensitive');
    expect(await rd(g, path.join(shortName(path.join(home, 'plugins', 'hash two long name')), 'plugin', 'a.md'))).toBe('sensitive');
    fs.symlinkSync(home, path.join(dir, 'skills', 'ra'), 'junction');
    expect(await rd(g, path.join(dir, 'skills', 'ra', 'aidev.db'))).toBe('sensitive');
    fs.rmdirSync(path.join(dir, 'skills', 'ra'));
  });

});
