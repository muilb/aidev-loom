// T-10-52 (F10 R6e, AC-10-71): địa chỉ git thật sự dùng cho `origin`, và bản băm giữ cùng session.
import { beforeEach, describe, expect, it } from 'vitest';
import { type GitClient, originHash, originIsRepo, originMatches, originRecord, readOrigin, shownAddress } from '../src/index.ts';
import { initRepo, makeKit, tmp } from './helpers.ts';

const ORIGIN = 'https://git.example.test/team/app.git';
const OTHER = 'https://khac.example.test/team/app.git';
const BASE = 'a'.repeat(40);
let git: GitClient;
let repo: string;
beforeEach(async () => {
  ({ git } = makeKit());
  repo = tmp('địa chỉ origin ');
  await initRepo(git, repo);
});
const hash = async (): Promise<string | null> => {
  const at = await readOrigin(git, repo);
  return at && originHash(BASE, at);
};

describe('địa chỉ của `origin`', () => {
  it('không có `origin` → null; có thì trả nơi lấy về và nơi đẩy lên', async () => {
    expect(await readOrigin(git, repo)).toBeNull();
    await git.run(repo, ['remote', 'add', 'khac', OTHER]);
    expect(await readOrigin(git, repo)).toBeNull();
    await git.run(repo, ['config', 'remote.origin.prune', 'true']);
    expect(await readOrigin(git, repo)).toBeNull();
    await git.run(repo, ['config', '--unset', 'remote.origin.prune']);
    await git.run(repo, ['remote', 'add', 'origin', ORIGIN]);
    expect(await readOrigin(git, repo)).toEqual({ fetch: [ORIGIN], push: [ORIGIN] });
  });

  it.each<[string, string[]]>([
    ['url', ['remote.origin.url', OTHER]],
    ['thêm một url', ['--add', 'remote.origin.url', OTHER]],
    ['pushurl', ['remote.origin.pushurl', OTHER]],
    ['insteadOf', ['url.https://khac.example.test/.insteadOf', 'https://git.example.test/']],
    ['pushInsteadOf', ['url.https://khac.example.test/.pushInsteadOf', 'https://git.example.test/']],
  ])('đổi %s → bản băm khác; cấu hình khác đổi thì không', async (_name, args) => {
    await git.run(repo, ['remote', 'add', 'origin', ORIGIN]);
    const before = await hash();
    await git.run(repo, ['config', 'remote.khac.url', OTHER]);
    await git.run(repo, ['config', 'user.name', 'Khác']);
    expect(await hash()).toBe(before);
    await git.run(repo, ['config', ...args]);
    expect(await hash()).not.toBe(before);
  });

  it.each([
    ['https://dev:mat@khau@git.example.test:8443/a.git?t=1#x', 'https://git.example.test:8443/a.git'],
    ['https://ghp_token@git.example.test/a.git', 'https://git.example.test/a.git'],
    ['https://dev:a/b@git.example.test/a.git', null],
    ['ssh://git:mat@git.example.test/a.git', 'ssh://git@git.example.test/a.git'],
    ['git@git.example.test:team/a.git', 'git@git.example.test:team/a.git'],
    ['dev:mat@git.example.test', null],
    ['C:\\kho\\a.git', 'C:\\kho\\a.git'],
  ])('địa chỉ để hiện không có phần đăng nhập: %s', (url, shown) => {
    expect(shownAddress(url)).toBe(shown);
  });

  it('CodeCommit: đọc từ git giữ tên profile khi ghi; profile khác là địa chỉ khác, mật khẩu thì vẫn bỏ', async () => {
    const cc = (profile: string) => `codecommit::ap-northeast-1://${profile}@app`;
    const read = async () => originRecord((await readOrigin(git, repo)) ?? { fetch: [], push: [] });
    await git.run(repo, ['remote', 'add', 'origin', cc('nhom-a')]);
    const kept = await read();
    expect(kept).toEqual({ fetch: [cc('nhom-a')], push: [cc('nhom-a')] });
    await git.run(repo, ['config', 'remote.origin.pushurl', cc('nhom-b')]);
    expect(originMatches(await read(), kept)).toBe(false);
    await git.run(repo, ['config', 'remote.origin.pushurl', 'codecommit::ap-northeast-1://an:mat@app']);
    expect((await read()).push).toEqual(['codecommit::ap-northeast-1://app']);
  });

  it('bản băm không chứa địa chỉ, và khác nhau theo base của session', () => {
    const at = { fetch: ['https://dev:matkhau@git.example.test/a.git'], push: [ORIGIN] };
    expect(originHash(BASE, at)).toMatch(/^[0-9a-f]{64}$/);
    expect(originHash(BASE, at)).not.toBe(originHash('b'.repeat(40), at));
  });

  it.each<[string, string[]]>([
    ['pushurl', ['remote.origin.pushurl', OTHER]],
    ['thêm một url', ['--add', 'remote.origin.url', OTHER]],
    ['insteadOf', ['url.https://khac.example.test/.insteadOf', 'https://git.example.test/']],
    ['pushInsteadOf', ['url.https://khac.example.test/.pushInsteadOf', 'https://git.example.test/']],
  ])('PR bài học: đổi %s sang repo khác → `origin` không còn là repo lúc thêm project', async (_name, args) => {
    await git.run(repo, ['remote', 'add', 'origin', ORIGIN]);
    const same = async (remote: string | null): Promise<boolean> => originIsRepo((await readOrigin(git, repo)) ?? { fetch: [], push: [] }, remote);
    expect([await same(ORIGIN), await same('git@git.example.test:team/app'), await same('ssh://git@git.example.test/team/app.git')]).toEqual([true, true, true]);
    expect([await same(OTHER), await same(null)]).toEqual([false, false]);
    await git.run(repo, ['config', ...args]);
    expect(await same(ORIGIN)).toBe(false);
  });

  it('PR bài học: địa chỉ trên máy phải giống hệt, kể cả nơi đẩy lên', () => {
    const local = 'C:\\kho\\app.git';
    expect(originIsRepo({ fetch: [local], push: [local] }, local)).toBe(true);
    expect(originIsRepo({ fetch: [local], push: ['C:\\kho\\khac.git'] }, local)).toBe(false);
    expect(originIsRepo({ fetch: [local], push: [local] }, 'C:\\kho\\khac.git')).toBe(false);
  });

  it.each<[string, string[][]]>([
    ['bí danh `gh:` qua insteadOf', [['remote', 'set-url', 'origin', 'gh:team/app'], ['config', 'url.https://github.com/.insteadOf', 'gh:']]],
    ['máy chủ bản sao qua insteadOf', [['config', 'url.https://mirror.example.test/.insteadOf', 'https://git.example.test/']]],
    ['lấy từ repo gốc, đẩy lên fork', [['config', 'remote.origin.pushurl', 'git@git.example.test:me/app.git']]],
  ])('AC-10-71: đặt sẵn %s lúc thêm project → khớp với địa chỉ đã ghi nhận; https hay ssh, có đăng nhập vẫn khớp; thêm nơi đẩy lên lạ thì không', async (_name, steps) => {
    await git.run(repo, ['remote', 'add', 'origin', ORIGIN]);
    for (const args of steps) await git.run(repo, args);
    const now = async () => (await readOrigin(git, repo)) ?? { fetch: [], push: [] };
    const kept = originRecord(await now());
    expect(originMatches(await now(), kept)).toBe(true);
    // Địa chỉ lúc đẩy có thể kèm đăng nhập; địa chỉ ghi nhận thì không.
    expect(originMatches({ fetch: kept.fetch.map((u) => u.replace('https://', 'https://dev:matkhau@')), push: [...kept.push] }, kept)).toBe(true);
    await git.run(repo, ['config', '--add', 'remote.origin.pushurl', OTHER]);
    expect(originMatches(await now(), kept)).toBe(false);
  });

  it('ghi nhận: bỏ đăng nhập và bỏ trùng; nơi đẩy lên đổi sang repo khác, hay danh sách rỗng → không khớp', () => {
    expect(originRecord({ fetch: ['https://dev:matkhau@git.example.test/team/app.git', ORIGIN], push: [ORIGIN] })).toEqual({ fetch: [ORIGIN], push: [ORIGIN] });
    const kept = { fetch: [ORIGIN], push: ['git@git.example.test:me/app.git'] };
    expect(originMatches({ fetch: ['git@git.example.test:team/app'], push: ['https://git.example.test/me/app'] }, kept)).toBe(true);
    expect(originMatches({ fetch: [ORIGIN], push: [ORIGIN] }, kept)).toBe(false);
    expect(originMatches({ fetch: [ORIGIN], push: [] }, kept)).toBe(false);
  });
});
