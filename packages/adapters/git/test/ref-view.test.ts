// T-10-19: trong một lần tạo session mỗi ref đọc một lần, không lẫn sang lần khác, repo khác, hay qua một lần fetch.
import type { ProcessResult } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { commitOf, createGitClient, type GitClient, withRefView, withSharedReads } from '../src/index.ts';

const REF = 'refs/remotes/origin/main';
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);

/** Client thật trên runner giả: `refs` là kho ref (theo thư mục), `ran` là lệnh đã chạy; `hold` chặn lệnh đang chạy. */
function kit(refs: Record<string, string> = { r1: A }) {
  const ran: string[] = [];
  const ctl: { hold?: (cmd: string) => Promise<void> | undefined; fail?: boolean } = {};
  const answer = (cwd: string, args: readonly string[]): [number, string] => {
    if (ctl.fail) return [3, ''];
    if (args[0] === 'for-each-ref') return [0, refs[cwd] === undefined ? '' : `${String(args.at(-1))}\0\0commit\0${refs[cwd]}\0${refs[cwd]}\n`];
    if (args[0] === 'show-ref') return [1, ''];
    if (args[0] === 'rev-parse' && args[1] === '--git-path') return [0, 'khong-co'];
    if (args[0] === 'rev-parse') return [0, String(args.at(-1)).replace('^{commit}', '')];
    return [args[0] === 'symbolic-ref' ? 1 : 0, ''];
  };
  const make = (): GitClient =>
    createGitClient({
      gitPath: 'git', emptyHooksDir: 'hooks',
      runner: {
        async run(req): Promise<ProcessResult> {
          const args = req.args.slice(req.args.indexOf('core.useReplaceRefs=false') + 1);
          ran.push(args[0] ?? '');
          const [exitCode, stdout] = answer(req.cwd, args);
          await ctl.hold?.(args[0] ?? '');
          return { outcome: 'exited', exitCode, stdout, stderr: '', truncated: false, durationMs: 0 } as ProcessResult;
        },
        runShell: () => Promise.reject(new Error('không dùng')),
      },
    });
  return { git: make(), make, refs, ran, ctl };
}

describe('withRefView (T-10-19)', () => {
  it('đọc lần lượt và cùng lúc đều dùng chung một lần đọc; ngoài phạm vi thì mỗi lần tự đọc', async () => {
    const { git, ran, refs } = kit();
    await withRefView(async () => {
      expect(await Promise.all([commitOf(git, 'r1', REF), commitOf(git, 'r1', REF)])).toEqual([A, A]);
      expect(await commitOf(git, 'r1', REF)).toBe(A);
    });
    expect(ran).toEqual(['for-each-ref']);
    refs['r1'] = B;
    expect(await commitOf(git, 'r1', REF)).toBe(B);
    refs['r1'] = A;
    expect(await commitOf(git, 'r1', REF)).toBe(A);
  });

  it('lần tạo sau không thấy kết quả của lần trước; hai lần chạy chồng nhau không lẫn nhau', async () => {
    const { git, refs } = kit();
    expect(await withRefView(() => commitOf(git, 'r1', REF))).toBe(A);
    refs['r1'] = B;
    expect(await withRefView(() => commitOf(git, 'r1', REF))).toBe(B);
    let go = (): void => {};
    const wait = new Promise<void>((r) => (go = r));
    const early = withRefView(async () => {
      const first = await commitOf(git, 'r1', REF);
      await wait;
      return [first, await commitOf(git, 'r1', REF)];
    });
    await new Promise((r) => setTimeout(r, 5));
    refs['r1'] = A;
    const late = await withRefView(() => commitOf(git, 'r1', REF));
    go();
    // Lần bắt đầu trước giữ một câu trả lời từ đầu tới cuối; lần bắt đầu sau đọc bản mới.
    expect([await early, late]).toEqual([[B, B], A]);
  });

  it('repo khác, ref khác, client khác đọc riêng', async () => {
    const { git, make, refs, ran } = kit({ r1: A, r2: B });
    const other = make();
    await withRefView(async () => {
      expect([await commitOf(git, 'r1', REF), await commitOf(git, 'r2', REF)]).toEqual([A, B]);
      await commitOf(git, 'r1', 'refs/remotes/origin/HEAD');
      refs['r1'] = B;
      expect([await commitOf(git, 'r1', REF), await commitOf(other, 'r1', REF)]).toEqual([A, B]);
    });
    expect(ran.filter((c) => c === 'for-each-ref')).toHaveLength(4);
  });

  it.each(['fetch', 'push', 'update-ref', 'commit'])('sau `git %s` của engine (kể cả lỗi) thì đọc lại', async (cmd) => {
    const { git, refs, ctl } = kit();
    await withRefView(async () => {
      expect(await commitOf(git, 'r1', REF)).toBe(A);
      refs['r1'] = B;
      ctl.fail = true;
      await expect(git.run('r1', [cmd])).rejects.toThrow();
      ctl.fail = false;
      expect(await commitOf(git, 'r1', REF)).toBe(B);
    });
  });

  it('fetch do lần tạo khác chạy cũng làm hết dùng, kể cả lần đọc bắt đầu trước khi fetch xong', async () => {
    const { git, refs, ctl } = kit();
    let release = (): void => {};
    await withRefView(async () => {
      ctl.hold = (cmd) => (cmd === 'for-each-ref' ? new Promise<void>((r) => (release = r)) : undefined);
      const before = commitOf(git, 'r1', REF);
      await new Promise((r) => setTimeout(r, 5));
      delete ctl.hold;
      refs['r1'] = B;
      await git.run('r1', ['fetch', 'origin']);
      const after = commitOf(git, 'r1', REF);
      release();
      expect([await before, await after, await commitOf(git, 'r1', REF)]).toEqual([A, B, B]);
    });
  });

  it('lỗi không được nhớ: bước sau đọc lại', async () => {
    const { git, ctl } = kit();
    await withRefView(async () => {
      ctl.fail = true;
      await expect(commitOf(git, 'r1', REF)).rejects.toThrow();
      ctl.fail = false;
      expect(await commitOf(git, 'r1', REF)).toBe(A);
    });
  });

  it('phạm vi đóng (cả khi ném) thì việc còn chạy bên trong đọc lại như bình thường', async () => {
    const { git, refs } = kit();
    let go = (): void => {};
    const wait = new Promise<void>((r) => (go = r));
    let left: Promise<string | null> | undefined;
    await expect(
      withRefView(async () => {
        await commitOf(git, 'r1', REF);
        left = wait.then(() => commitOf(git, 'r1', REF));
        throw new Error('bị chặn');
      }),
    ).rejects.toThrow('bị chặn');
    refs['r1'] = B;
    go();
    expect(await left).toBe(B);
  });
});

describe('withSharedReads (T-16-61)', () => {
  const later = () => new Promise((r) => setTimeout(r, 5));

  it('các lệnh chỉ đọc cùng lúc dùng chung một lần đọc; lần mở sau đọc git mới', async () => {
    const { git, refs, ran } = kit();
    const query = () => withSharedReads(() => withRefView(() => commitOf(git, 'r1', REF)));
    expect(await Promise.all([query(), query(), query()])).toEqual([A, A, A]);
    expect(ran).toEqual(['for-each-ref']);
    refs['r1'] = B;
    expect(await query()).toBe(B);
    expect(ran).toHaveLength(2);
  });

  it('một lệnh đọc lại lần hai trong lúc lệnh khác bắt đầu: lệnh mới vẫn đọc git mới', async () => {
    const { git, refs } = kit();
    let go = (): void => {};
    const wait = new Promise<void>((r) => (go = r));
    const early = withSharedReads(async () => {
      const first = await commitOf(git, 'r1', REF);
      await wait;
      return [first, await commitOf(git, 'r1', REF)];
    });
    await later();
    refs['r1'] = B;
    expect(await withSharedReads(() => commitOf(git, 'r1', REF))).toBe(B);
    go();
    expect(await early).toEqual([A, A]);
  });

  it('chỗ ghi (không vào phạm vi chung) luôn tự đọc, kể cả khi một lệnh chỉ đọc đang chờ git', async () => {
    const { git, refs, ctl, ran } = kit();
    let release = (): void => {};
    ctl.hold = () => new Promise<void>((r) => (release = r));
    const query = withSharedReads(() => commitOf(git, 'r1', REF));
    await later();
    delete ctl.hold;
    refs['r1'] = B;
    expect(await commitOf(git, 'r1', REF)).toBe(B);
    expect(await withRefView(() => commitOf(git, 'r1', REF))).toBe(B);
    release();
    expect(await query).toBe(A);
    expect(ran).toHaveLength(3);
  });

  it('engine vừa fetch thì lệnh chỉ đọc sau đó không dùng lần đọc đang chạy từ trước', async () => {
    const { git, refs, ctl } = kit();
    let release = (): void => {};
    ctl.hold = () => new Promise<void>((r) => (release = r));
    const before = withSharedReads(() => commitOf(git, 'r1', REF));
    await later();
    delete ctl.hold;
    refs['r1'] = B;
    await git.run('r1', ['fetch', 'origin']);
    expect(await withSharedReads(() => commitOf(git, 'r1', REF))).toBe(B);
    release();
    expect(await before).toBe(A);
  });

  it('lần đọc chung bị lỗi: mọi bên nhận lỗi, lần sau đọc lại', async () => {
    const { git, ctl } = kit();
    const query = () => withSharedReads(() => commitOf(git, 'r1', REF));
    ctl.fail = true;
    expect((await Promise.allSettled([query(), query()])).map((r) => r.status)).toEqual(['rejected', 'rejected']);
    ctl.fail = false;
    expect(await query()).toBe(A);
  });
});
