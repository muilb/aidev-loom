// T-10-21 (F10 R1): engine dừng khi git đang tạo worktree → lần chạy lại tự gỡ phần dở rồi tạo mới; có thứ của người khác thì để nguyên.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createGitWorkspace, createSessionWorktree, halfWorktreesIn, resumeSessionWorktree, sessionWorktreePath, type GitClient, type GitWorkspace } from '../src/index.ts';
import { initRepo, makeKit, tmp, write } from './helpers.ts';

const BRANCH = 'aidev/dev/1-the';
const files = (n: number): Record<string, string> =>
  Object.fromEntries(Array.from({ length: n }, (_, i) => [`thư mục ${i % 30}/tệp ${i}.txt`, `dòng ${i}\n`.repeat(100)]));

async function setup(n = 3) {
  const { git, ws } = makeKit();
  const root = tmp();
  const repo = path.join(root, 'repo');
  const startSha = await initRepo(git, repo, { '.gitattributes': '*.txt text eol=crlf\n', ...files(n) });
  const make = (sessionId: string, branch = BRANCH) => {
    const at = { repo, aidevHome: path.join(root, 'home'), sessionId, startSha };
    const dir = sessionWorktreePath(at.aidevHome, sessionId);
    const create = (w: GitWorkspace = ws, name = branch) => createSessionWorktree(git, w, { ...at, branch: name });
    return {
      dir, create,
      resume: (w: GitWorkspace = ws) => resumeSessionWorktree(git, w, { ...at, branchPrefix: branch.replace(/-.*$/, '-') }),
      /** Engine dừng đột ngột ở `during`: lần tạo không bao giờ chạy tiếp, nên không bước dọn nào chạy và dấu còn lại. */
      crash: (during: (args: string[]) => Promise<unknown>) =>
        new Promise<void>((stopped) => {
          const addWorktree = async () => {
            await during(['worktree', 'add', '-b', branch, dir, startSha]).catch(() => undefined);
            stopped();
            return new Promise<never>(() => undefined);
          };
          void create({ ...ws, addWorktree });
        }),
    };
  };
  const branches = () => git.out(repo, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/aidev/']);
  return { git, ws, repo, startSha, make, branches };
}

/** Worktree đủ file nhưng còn dấu; `change` làm nó dở hay lạ. */
async function halfMade(change: (dir: string, s: Awaited<ReturnType<typeof setup>>) => unknown) {
  const s = await setup();
  const w = s.make('ses_do');
  await w.crash((args) => s.git.run(s.repo, args));
  await change(w.dir, s);
  return { ...s, ...w };
}
const first = path.join('thư mục 0', 'tệp 0.txt');

describe('worktree tạo dở lúc engine dừng (T-10-21)', { timeout: 120_000 }, () => {
  // Mỗi mốc ngắt là một ca, dùng chung một repo: gộp cả 13 mốc vào một ca thì máy Windows bận chạm hạn 120 giây.
  describe('ngắt git ở nhiều thời điểm → lần nào cũng chạy lại được, đúng commit, đúng tên branch, không còn dấu', () => {
    const at = [1, 5, 10, 20, 30, 45, 60, 80, 120, 200, 400, 800, 1500].map((ms, i) => ({ ms, seq: i + 1 }));
    const left = new Map<number, number>();
    let shared: ReturnType<typeof setup> | undefined;

    it.each(at)('ngắt sau $ms ms', async ({ ms, seq }) => {
      const { git, ws, repo, make, startSha } = await (shared ??= setup(1000));
      const branch = `aidev/dev/${seq}-the`;
      const w = make(`ses_${seq}`, branch);
      await w.crash((args) => git.run(repo, args, { signal: AbortSignal.timeout(ms) }));
      left.set(ms, fs.existsSync(w.dir) ? fs.readdirSync(w.dir).length : 0);
      // Như app thật: nhận lại hoặc gỡ phần dở, rồi mới tính tên branch cho lần tạo mới.
      const adopted = await w.resume();
      const name = adopted?.branch ?? (await ws.branchName({ repo, user: 'dev', seq, title: 'the', workflowId: 'implement' }));
      const again = adopted ?? (await w.create(ws, name));
      // Đuôi `-2` chỉ khi git để lại file `.lock` của tên cũ.
      expect(name).toBe(fs.existsSync(path.join(repo, '.git', 'refs', 'heads', `${branch}.lock`)) ? `${branch}-2` : branch);
      expect(again.headSha).toBe(startSha);
      expect(await git.out(w.dir, ['status', '--porcelain'])).toBe('');
      expect(await git.out(w.dir, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe(name);
      expect(fs.readdirSync(path.dirname(w.dir)).filter((f) => f.endsWith('.creating'))).toEqual([]);
    });

    it('ít nhất một lần ngắt đúng lúc thư mục đã có mà chưa đủ, không thì các ca trên không kiểm được gì', (ctx) => {
      if (left.size < at.length) ctx.skip('chỉ chạy một phần các mốc');
      const counts = [...left.values()];
      expect(counts.some((n) => n > 0 && n < 32), counts.join(' ')).toBe(true);
    });
  });

  it('thiếu file, file ghi cụt, còn khoá của git → gỡ sạch rồi tạo lại cùng tên branch', async () => {
    const w = await halfMade(async (dir, { git }) => {
      fs.rmSync(path.join(dir, 'thư mục 1'), { recursive: true });
      const file = path.join(dir, first);
      fs.writeFileSync(file, fs.readFileSync(file).subarray(0, 101));
      fs.writeFileSync(path.join(await git.out(dir, ['rev-parse', '--absolute-git-dir']), 'index.lock'), '');
    });
    expect(await w.resume()).toBeNull();
    expect([fs.existsSync(w.dir), await w.branches()]).toEqual([false, '']);
    await w.create();
    expect(await w.branches()).toBe(BRANCH);
  });

  const adminOf = (repo: string, dir: string) => path.join(repo, '.git', 'worktrees', path.basename(dir));
  /** Lùi giờ ghi: bản ghi vừa ghi thì app chưa gỡ. */
  const age = (file: string) => fs.utimesSync(file, new Date(Date.now() - 120_000), new Date(Date.now() - 120_000));
  /** Git bị ngắt lúc đang ghi bản ghi worktree: còn khoá của lần tạo, chưa có file nào của repo. */
  const cut = (file: string, how: 'thiếu' | 'rỗng') => (dir: string, { repo }: { repo: string }) => {
    fs.writeFileSync(path.join(adminOf(repo, dir), 'locked'), 'initializing');
    for (const f of fs.readdirSync(dir)) if (f !== '.git') fs.rmSync(path.join(dir, f), { recursive: true });
    const at = path.join(adminOf(repo, dir), file);
    if (how === 'thiếu') fs.rmSync(at);
    else {
      fs.writeFileSync(at, '');
      age(at);
    }
  };

  it.each((['commondir', 'gitdir', 'HEAD'] as const).flatMap((f) => (['thiếu', 'rỗng'] as const).map((how) => [f, how] as const)))(
    'T-10-49: bản ghi worktree có %s %s → session khác tạo và gỡ worktree được; chạy lại session đó thì tạo lại đúng tên branch',
    async (file, how) => {
      const w = await halfMade(cut(file, how));
      const other = w.make('ses_khac', 'aidev/dev/2-khac');
      expect((await other.create()).headSha).toBe(w.startSha);
      await w.ws.removeWorktree({ repo: w.repo, path: other.dir });
      expect(await w.resume()).toBeNull();
      expect((await w.create()).headSha).toBe(w.startSha);
      expect(await w.git.out(w.dir, ['status', '--porcelain'])).toBe('');
      expect(await w.branches()).toBe(`${BRANCH}\naidev/dev/2-khac`);
    },
  );

  it('T-10-49: `commondir` rỗng → chạy lại ngay session đó cũng được; fetch base của session khác được', async () => {
    const w = await halfMade(cut('commondir', 'rỗng'));
    expect(await w.resume()).toBeNull();
    expect((await w.create()).headSha).toBe(w.startSha);
    const v = await halfMade(cut('commondir', 'rỗng'));
    const bare = path.join(tmp(), 'xa.git');
    await v.git.run(v.repo, ['init', '-q', '--bare', bare]);
    await v.git.run(v.repo, ['remote', 'add', 'origin', bare]);
    const base = await v.git.out(v.repo, ['rev-parse', '--abbrev-ref', 'HEAD']);
    await v.git.run(v.repo, ['push', '-q', 'origin', base]);
    expect(await v.ws.resolveBase({ repo: v.repo, baseBranch: base, mode: 'remote' })).toMatchObject({ baseSha: v.startSha, stale: false });
  });

  it.each<[string, (dir: string, repo: string) => unknown]>([
    ['không có dấu của app', (dir) => fs.rmSync(`${dir}.creating`)],
    ['dấu ghi repo khác', (dir) => fs.writeFileSync(`${dir}.creating`, JSON.stringify({ ...JSON.parse(fs.readFileSync(`${dir}.creating`, 'utf8')) as object, repo: tmp() }))],
    ['dấu ghi thư mục khác', (dir) => fs.writeFileSync(`${dir}.creating`, JSON.stringify({ ...JSON.parse(fs.readFileSync(`${dir}.creating`, 'utf8')) as object, path: `${dir}x` }))],
    ['worktree đang bị `git worktree lock`', (dir, repo) => fs.writeFileSync(path.join(adminOf(repo, dir), 'locked'), 'đang giữ\n')],
    ['`git worktree lock` không ghi lý do', (dir, repo) => fs.writeFileSync(path.join(adminOf(repo, dir), 'locked'), '')],
    ['`gitdir` không trỏ tới file `.git`', (dir, repo) => fs.writeFileSync(path.join(adminOf(repo, dir), 'gitdir'), `${dir}\n`)],
  ])('T-10-49: `commondir` rỗng mà %s → không gỡ', async (_name, change) => {
    const w = await halfMade(cut('commondir', 'rỗng'));
    change(w.dir, w.repo);
    await expect(w.make('ses_khac', 'aidev/dev/2-khac').create()).rejects.toThrow(`Thư mục "${adminOf(w.repo, w.dir)}" do một lần tạo worktree chưa xong`);
    expect(await w.ws.dropHalfRecords(w.repo)).toEqual([{ dir: adminOf(w.repo, w.dir), recent: false }]);
    expect(fs.existsSync(adminOf(w.repo, w.dir))).toBe(true);
  });

  it('T-10-49: bản ghi vừa ghi dưới 60 giây → chưa gỡ giúp session khác; chạy lại chính session đó thì gỡ ngay', async () => {
    const w = await halfMade(cut('commondir', 'rỗng'));
    const file = path.join(adminOf(w.repo, w.dir), 'commondir');
    fs.utimesSync(file, new Date(), new Date());
    await expect(w.make('ses_khac', 'aidev/dev/2-khac').create()).rejects.toThrow('Chờ một phút');
    expect(await w.ws.dropHalfRecords(w.repo)).toEqual([{ dir: path.dirname(file), recent: true }]);
    expect(await w.resume()).toBeNull();
    expect((await w.create()).headSha).toBe(w.startSha);
  });

  it('T-10-49: giờ ghi ở tương lai (đồng hồ máy bị lùi) → coi là bản ghi cũ, gỡ được', async () => {
    const w = await halfMade(cut('commondir', 'rỗng'));
    const later = new Date(Date.now() + 3_600_000);
    fs.utimesSync(path.join(adminOf(w.repo, w.dir), 'commondir'), later, later);
    expect(await w.ws.dropHalfRecords(w.repo)).toEqual([]);
  });

  it('T-10-49: người dùng đã khoá worktree → chính session đó chạy lại cũng không gỡ', async () => {
    const w = await halfMade(cut('commondir', 'rỗng'));
    const admin = adminOf(w.repo, w.dir);
    fs.writeFileSync(path.join(admin, 'locked'), 'đang giữ\n');
    await expect(w.resume()).rejects.toThrow(admin);
    expect(fs.existsSync(w.dir)).toBe(true);
    // Khoá do chính git đặt lúc đang tạo thì không phải của người dùng.
    fs.writeFileSync(path.join(admin, 'locked'), 'initializing');
    expect(await w.resume()).toBeNull();
  });

  it('T-10-49: có dấu của app nhưng bản ghi đủ → không gỡ', async () => {
    const w = await halfMade(() => undefined);
    await w.make('ses_khac', 'aidev/dev/2-khac').create();
    expect(fs.readFileSync(path.join(adminOf(w.repo, w.dir), 'commondir'), 'utf8').trim()).toBe('../..');
  });

  it('T-10-49: huỷ đúng lúc git đang ghi bản ghi → lần đó tự dọn, repo dùng tiếp được, không còn dấu', async () => {
    const { git, repo, make, startSha, branches } = await setup();
    const w = make('ses_huy');
    const stop = new AbortController();
    const stopped: GitClient = {
      ...git,
      run: async (cwd, args, opts) => {
        const out = await git.run(cwd, args, opts);
        if (args[0] === 'worktree' && args[1] === 'add') {
          cut('commondir', 'rỗng')(w.dir, { repo });
          stop.abort();
          throw new Error('đã huỷ');
        }
        return out;
      },
    };
    const ws = createGitWorkspace({ git: stopped });
    // Tín hiệu huỷ của session đã bật lúc dọn: bước dọn vẫn phải chạy hết.
    await expect(w.create({ ...ws, addWorktree: (req) => ws.addWorktree({ ...req, signal: stop.signal }) })).rejects.toThrow('đã huỷ');
    expect([fs.existsSync(w.dir), fs.existsSync(`${w.dir}.creating`), fs.existsSync(adminOf(repo, w.dir)), await branches()]).toEqual([false, false, false, '']);
    expect((await w.create()).headSha).toBe(startSha);
  });

  it('git mới tạo branch, chưa tạo thư mục → bỏ branch đó, tạo lại cùng tên', async () => {
    const { git, repo, startSha, make, branches } = await setup();
    const w = make('ses_nhanh');
    await w.crash(() => git.run(repo, ['branch', BRANCH, startSha]));
    expect([fs.existsSync(w.dir), await branches()]).toEqual([false, BRANCH]);
    expect(await w.resume()).toBeNull();
    expect((await w.create()).headSha).toBe(startSha);
    expect(await branches()).toBe(BRANCH);
  });

  it.each<[string, (s: Awaited<ReturnType<typeof setup>>) => Promise<unknown>]>([
    ['đã có commit mới', async ({ git, repo, startSha }) => {
      const sha = await git.out(repo, ['commit-tree', '-p', startSha, '-m', 'mới', `${startSha}^{tree}`]);
      await git.run(repo, ['branch', BRANCH, sha]);
    }],
    ['đang được worktree khác dùng', ({ git, repo, startSha }) => git.run(repo, ['worktree', 'add', '-b', BRANCH, path.join(tmp(), 'khác'), startSha])],
  ])('chưa có thư mục mà branch %s → từ chối, không xoá hay dời branch', async (_name, taken) => {
    const s = await setup();
    const w = s.make('ses_nhanh');
    await w.crash(() => taken(s));
    const sha = () => s.git.out(s.repo, ['rev-parse', `refs/heads/${BRANCH}`]);
    const before = await sha();
    await expect(w.resume()).rejects.toThrow(/không nhận lại được/);
    expect(await sha()).toBe(before);
  });

  it.each<[string, string[]]>([
    ['xoá branch', ['update-ref -d']],
    ['gỡ bản ghi worktree', ['worktree remove', 'worktree prune']],
  ])('tạo lỗi mà lệnh %s cũng lỗi → còn dấu, lần chạy lại gỡ nốt và tạo được', async (_name, broken) => {
    const { git, repo, startSha, make, branches } = await setup();
    const w = make('ses_loi');
    const failing: GitClient = {
      ...git,
      run: async (cwd, args, opts) => {
        const line = args.join(' ');
        if (broken.some((b) => line.includes(b))) throw new Error('lệnh dọn lỗi');
        const done = await git.run(cwd, args, opts);
        if (line.includes('worktree add')) throw new Error('tạo lỗi');
        return done;
      },
    };
    await expect(w.create(createGitWorkspace({ git: failing }))).rejects.toThrow('tạo lỗi');
    expect([fs.existsSync(w.dir), fs.existsSync(`${w.dir}.creating`)]).toEqual([false, true]);
    expect(await w.resume()).toBeNull();
    expect((await w.create()).headSha).toBe(startSha);
    expect(await branches()).toBe(BRANCH);
    expect(await git.out(repo, ['worktree', 'list', '--porcelain'])).not.toContain('prunable');
  });

  it('branch cùng tên có sẵn từ trước → tạo lỗi, không để dấu, lần chạy lại không xoá branch đó', async () => {
    const { git, repo, startSha, make, branches } = await setup();
    await git.run(repo, ['branch', BRANCH, startSha]);
    const w = make('ses_san');
    await expect(w.create()).rejects.toThrow(/already exists/);
    expect(fs.existsSync(`${w.dir}.creating`)).toBe(false);
    expect(await w.resume()).toBeNull();
    expect(await branches()).toBe(BRANCH);
  });

  it.each<[string, string]>([
    ['file lạ', 'ghi chú.md'],
    ['repo bên trong', path.join('repo khác', '.git', 'HEAD')],
  ])('%s xuất hiện trong lúc chờ khoá repo → không xoá gì, còn dấu', async (_name, rel) => {
    const w = await halfMade((dir) => fs.rmSync(path.join(dir, first)));
    const late: GitWorkspace = {
      ...w.ws,
      discardHalfWorktree: (h, signal) => {
        write(w.dir, { [rel.replaceAll(path.sep, '/')]: 'x' });
        return w.ws.discardHalfWorktree(h, signal);
      },
    };
    await expect(w.resume(late)).rejects.toThrow(/không nhận lại được/);
    expect([path.join(w.dir, rel), `${w.dir}.creating`].map((f) => fs.existsSync(f))).toEqual([true, true]);
    expect(await w.branches()).toBe(BRANCH);
  });

  /** Như màn "Dọn worktree": tìm theo dấu rồi gỡ. */
  const clean = async (w: Awaited<ReturnType<typeof halfMade>>, idle = () => true) => {
    const [half] = halfWorktreesIn(path.dirname(w.dir), w.repo);
    return half && { result: await w.ws.removeHalfWorktree(half, idle), left: [w.dir, `${w.dir}.creating`].map((f) => fs.existsSync(f)), branches: await w.branches() };
  };

  it('T-10-44: dọn thư mục dở → gỡ thư mục, dấu và branch; chạy lại session sau đó vẫn tạo được', async () => {
    const w = await halfMade((dir) => fs.rmSync(path.join(dir, first)));
    expect(await clean(w)).toEqual({ result: { state: 'removed' }, left: [false, false], branches: '' });
    expect(await w.resume()).toBeNull();
    expect((await w.create()).headSha).toBe(w.startSha);
  });

  it.each<[string, (dir: string, git: GitClient) => unknown, object]>([
    ['file lạ', (dir) => write(dir, { 'ghi chú.md': 'x' }), { reason: 'file', path: 'ghi chú.md' }],
    ['commit mới', (dir, git) => git.run(dir, ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'mới']), { reason: 'commit' }],
    ['repo bên trong', (dir) => write(dir, { 'repo khác/.git/HEAD': 'x' }), { reason: 'repo', path: 'repo khác/.git' }],
  ])('T-10-44: có %s → không gỡ gì, còn dấu, nói rõ thứ đó', async (_name, change, foreign) => {
    const w = await halfMade((dir, { git }) => change(dir, git));
    expect(await clean(w)).toEqual({ result: { state: 'foreign', foreign }, left: [true, true], branches: BRANCH });
  });

  it('T-10-44: session vừa chạy lại trong lúc chờ khoá → không gỡ', async () => {
    const w = await halfMade((dir) => fs.rmSync(path.join(dir, first)));
    expect(await clean(w, () => false)).toEqual({ result: { state: 'busy' }, left: [true, true], branches: BRANCH });
  });

  it('T-10-44: dấu của repo khác, dấu thiếu phần hay sai commit → không liệt kê; chưa có thư mục worktree thì rỗng', async () => {
    const w = await halfMade(() => undefined);
    const mark = JSON.parse(fs.readFileSync(`${w.dir}.creating`, 'utf8')) as object;
    const found = (change: object) => {
      fs.writeFileSync(`${w.dir}.creating`, JSON.stringify({ ...mark, ...change }));
      return halfWorktreesIn(path.dirname(w.dir), w.repo).length;
    };
    expect([found({}), found({ repo: tmp() }), found({ branch: 1 }), found({ startSha: '--help' }), found({ sessionId: 'khac' })]).toEqual([1, 0, 0, 0, 0]);
    expect(halfWorktreesIn(path.join(w.dir, 'không có'), w.repo)).toEqual([]);
  });

  // Chỉ Windows không cho xoá thư mục mà tiến trình khác đang đứng trong đó.
  it.runIf(process.platform === 'win32')('thư mục đang bị tiến trình khác giữ → còn dấu, thả ra thì lần sau gỡ nốt và tạo được', async () => {
    const w = await halfMade((dir) => fs.rmSync(path.join(dir, first)));
    const holder = spawn(process.execPath, ['-e', "console.log('ok'); setInterval(() => {}, 1000)"], {
      cwd: path.join(w.dir, 'thư mục 1'), stdio: ['ignore', 'pipe', 'inherit'],
    });
    const gone = once(holder, 'exit');
    try {
      await once(holder.stdout, 'data');
      await expect(w.resume()).rejects.toThrow(/EBUSY|EPERM|ENOTEMPTY/);
      expect([w.dir, `${w.dir}.creating`].map((f) => fs.existsSync(f))).toEqual([true, true]);
    } finally {
      holder.kill();
      await gone;
    }
    expect(await w.resume()).toBeNull();
    expect((await w.create()).headSha).toBe(w.startSha);
    expect(await w.branches()).toBe(BRANCH);
  });

  it('git tạo xong, engine dừng trước khi xoá dấu → nhận lại worktree và xoá dấu', async () => {
    const w = await halfMade(() => undefined);
    expect(await w.resume()).toMatchObject({ branch: BRANCH, headSha: w.startSha });
    expect(fs.existsSync(`${w.dir}.creating`)).toBe(false);
  });

  it.each<[string, Parameters<typeof halfMade>[0]]>([
    ['file lạ', (dir) => write(dir, { 'ghi chú.md': 'của tôi\n' })],
    ['file lạ, các file khác còn thiếu', (dir) => (fs.rmSync(path.join(dir, 'thư mục 1'), { recursive: true }), write(dir, { 'thư mục 2/ghi chú.md': 'của tôi\n' }))],
    ['file của repo bị sửa', (dir) => fs.appendFileSync(path.join(dir, first), 'thêm\n')],
    ['commit mới', async (dir, { git }) => {
      write(dir, { 'mới.txt': 'x\n' });
      await git.run(dir, ['add', '-A']);
      await git.run(dir, ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'mới']);
    }],
    ['repo bên trong', (dir) => (fs.rmSync(path.join(dir, 'thư mục 1'), { recursive: true }), fs.mkdirSync(path.join(dir, 'thư mục 0', '.git')))],
  ])('còn dấu nhưng có %s → từ chối, không xoá gì', async (_name, change) => {
    const w = await halfMade(change);
    const list = () => fs.readdirSync(w.dir, { recursive: true }).length;
    const before = [list(), await w.branches()];
    await expect(w.resume()).rejects.toThrow(/không nhận lại được/);
    await expect(w.resume()).rejects.toThrow(/không nhận lại được/);
    expect([list(), await w.branches()]).toEqual(before);
  });

  it('dấu của session khác, hay không có dấu → không gỡ', async () => {
    const w = await halfMade((dir) => {
      fs.rmSync(path.join(dir, 'thư mục 1'), { recursive: true });
      const mark = `${dir}.creating`;
      fs.writeFileSync(mark, fs.readFileSync(mark, 'utf8').replace('"ses_do"', '"ses_khac"'));
    });
    await expect(w.resume()).rejects.toThrow(/không nhận lại được/);
    fs.rmSync(`${w.dir}.creating`);
    await expect(w.resume()).rejects.toThrow(/không nhận lại được/);
    expect(fs.existsSync(path.join(w.dir, first))).toBe(true);
  });

  it('thư mục worktree là link trỏ ra ngoài → không gỡ', async () => {
    const outside = path.join(tmp(), 'ngoài');
    const w = await halfMade((dir) => (fs.renameSync(dir, outside), fs.symlinkSync(outside, dir, 'junction')));
    await expect(w.resume()).rejects.toThrow(/không nhận lại được/);
    expect(fs.existsSync(path.join(outside, first))).toBe(true);
  });
});
