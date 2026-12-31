// T-10-20 (F10 R1): login `gh` nhớ giữa các lần tạo session, hỏi lại khi dev đổi tài khoản, không nhớ lần hỏi không ra login.
import fs from 'node:fs';
import path from 'node:path';
import type { ProcessResult } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { createGhLoginReader, ghAccountStamp, type GhClient, type GhLoginStore } from '../src/index.ts';
import { tmp } from './helpers.ts';

/** `gh` giả đọc tài khoản đang dùng từ `hosts.yml` của một thư mục riêng; `asked` = số lần hỏi; `hold` giữ lần hỏi kế tiếp. */
function kit(user: string | null = 'dev-a') {
  const dir = tmp();
  const file = path.join(dir, 'hosts.yml');
  const ctl: { asked: number; down?: boolean; hold?: Promise<void> | undefined } = { asked: 0 };
  let clock = 1_700_000_000;
  /** Như `gh auth login / switch / logout`: ghi lại `hosts.yml`. Đặt giờ file để không phụ thuộc độ mịn của đồng hồ. */
  const signIn = (name: string | null): void => {
    fs.writeFileSync(file, name ?? '');
    fs.utimesSync(file, ++clock, clock);
  };
  if (user !== null) signIn(user);
  const gh: GhClient = {
    async run() {
      ctl.asked++;
      const login = ctl.down || !fs.existsSync(file) ? '' : fs.readFileSync(file, 'utf8');
      const { hold } = ctl;
      ctl.hold = undefined;
      await hold;
      return { outcome: 'exited', exitCode: login === '' ? 1 : 0, stdout: `${login}\n`, stderr: '', truncated: false, durationMs: 1 } as ProcessResult;
    },
  };
  return { ctl, signIn, dir, gh, reader: createGhLoginReader(gh, () => ghAccountStamp({ GH_CONFIG_DIR: dir })) };
}

/** Lần hỏi kế tiếp chờ tới khi gọi hàm trả về. */
function holdNext(ctl: { hold?: Promise<void> | undefined }): () => void {
  let release = (): void => {};
  ctl.hold = new Promise<void>((r) => (release = r));
  return release;
}

describe('createGhLoginReader (T-10-20)', () => {
  it('hỏi một lần cho mọi project, kể cả khi hai session tạo cùng lúc', async () => {
    const { reader, ctl } = kit();
    expect(await Promise.all([reader.read('r1'), reader.read('r2')])).toEqual(['dev-a', 'dev-a']);
    expect(await reader.read('r1')).toBe('dev-a');
    expect(ctl.asked).toBe(1);
  });

  it('đổi tài khoản → login mới ngay lần đọc sau, kể cả khi lần hỏi cũ chưa xong; đăng xuất → null', async () => {
    const { reader, ctl, signIn } = kit();
    const release = holdNext(ctl);
    const early = reader.read('r');
    signIn('dev-b');
    expect(await reader.read('r')).toBe('dev-b');
    release();
    expect(await early).toBe('dev-a');
    expect(await reader.read('r')).toBe('dev-b');
    signIn(null);
    expect(await reader.read('r')).toBeNull();
  });

  it('mất mạng / chưa đăng nhập không được nhớ: lần sau hỏi lại', async () => {
    const { reader, ctl } = kit();
    ctl.down = true;
    expect(await reader.read('r')).toBeNull();
    ctl.down = false;
    expect(await reader.read('r')).toBe('dev-a');
    // Đã biết login thì mất mạng vẫn ra cùng tên branch.
    ctl.down = true;
    expect(await reader.read('r')).toBe('dev-a');
  });

  it('lần hỏi cũ hỏng sau khi đã đổi tài khoản không xoá login mới', async () => {
    const { reader, ctl, signIn } = kit();
    ctl.down = true;
    const release = holdNext(ctl);
    const early = reader.read('r');
    ctl.down = false;
    signIn('dev-b');
    expect(await reader.read('r')).toBe('dev-b');
    release();
    expect(await early).toBeNull();
    expect([await reader.read('r'), ctl.asked]).toEqual(['dev-b', 2]);
  });

  it('không xem được trạng thái đăng nhập → hỏi mỗi lần như trước, không hỏi trước', async () => {
    const { gh, ctl } = kit();
    const reader = createGhLoginReader(gh, () => null);
    reader.readAhead('r');
    expect([await reader.read('r'), await reader.read('r'), ctl.asked]).toEqual(['dev-a', 'dev-a', 2]);
  });

  it('hỏi trước: lần đọc sau dùng luôn kết quả; hỏng thì không hỏi trước lại cho tới khi dev đăng nhập', async () => {
    const { reader, ctl, signIn } = kit(null);
    reader.readAhead('r');
    await new Promise((r) => setImmediate(r));
    reader.readAhead('r');
    expect(ctl.asked).toBe(1);
    signIn('dev-a');
    reader.readAhead('r');
    expect([await reader.read('r'), ctl.asked]).toEqual(['dev-a', 2]);
  });

  it('`gh` không chạy được (process lỗi): lỗi tới người đọc, không tới lần hỏi trước, và không được nhớ', async () => {
    let broken = true;
    const { gh } = kit();
    const reader = createGhLoginReader({ run: (...a) => (broken ? Promise.reject(new Error('không chạy được')) : gh.run(...a)) }, () => 'x');
    reader.readAhead('r');
    await expect(reader.read('r')).rejects.toThrow('không chạy được');
    broken = false;
    expect(await reader.read('r')).toBe('dev-a');
  });
});

/** Chỗ cất trong bộ nhớ, sống qua các lần "mở app" (mỗi lần một reader mới). */
function shelf() {
  const kept: { at?: string; login?: string; saves: number } = { saves: 0 };
  const store: GhLoginStore = {
    load: (at) => (kept.at === at ? (kept.login ?? null) : null),
    save(at, login) {
      Object.assign(kept, { at, login });
      kept.saves++;
    },
  };
  return { kept, store };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('createGhLoginReader nhớ qua các lần mở app (T-16-66)', () => {
  function app() {
    const k = kit();
    const s = shelf();
    return { ...k, ...s, open: () => createGhLoginReader(k.gh, () => ghAccountStamp({ GH_CONFIG_DIR: k.dir }), s.store) };
  }

  it('mở lại app → có tên ngay khi `gh` chưa trả lời, hỏi lại đúng một lần ở phía sau; tên không đổi thì không cất lại', async () => {
    const { open, ctl, kept } = app();
    expect(await open().read('r')).toBe('dev-a');
    expect([ctl.asked, kept.saves]).toEqual([1, 1]);
    const again = open();
    const release = holdNext(ctl);
    again.readAhead('r');
    expect([await again.read('r'), await again.read('r'), ctl.asked]).toEqual(['dev-a', 'dev-a', 2]);
    release();
    await settle();
    expect([await again.read('r'), ctl.asked, kept.saves]).toEqual(['dev-a', 2, 1]);
  });

  it('đổi tài khoản lúc app đóng → không dùng tên cũ', async () => {
    const { open, signIn, kept } = app();
    await open().read('r');
    signIn('dev-b');
    expect(await open().read('r')).toBe('dev-b');
    expect(kept.login).toBe('dev-b');
  });

  it('hỏi lại ra tên khác (đổi tên trên GitHub) → dùng và cất tên mới; hỏi lại hỏng → giữ tên đã cất', async () => {
    const { open, ctl, kept } = app();
    await open().read('r');
    kept.login = 'ten-cu';
    const reader = open();
    expect(await reader.read('r')).toBe('ten-cu');
    await settle();
    expect([await reader.read('r'), kept.login]).toEqual(['dev-a', 'dev-a']);
    ctl.down = true;
    const offline = open();
    expect(await offline.read('r')).toBe('dev-a');
    await settle();
    expect([await offline.read('r'), kept.login]).toEqual(['dev-a', 'dev-a']);
  });

  it('đăng nhập đổi trong lúc hỏi → không cất tên vừa hỏi cho tài khoản mới; hỏi không ra tên → không cất', async () => {
    const { open, ctl, signIn, kept } = app();
    const release = holdNext(ctl);
    const early = open().read('r');
    signIn('dev-b');
    release();
    await early;
    await settle();
    expect(kept.saves).toBe(0);
    ctl.down = true;
    expect(await open().read('r')).toBeNull();
    expect(kept.saves).toBe(0);
  });
});

describe('ghAccountStamp (T-10-20)', () => {
  it('biến xác thực của `gh` khác → dấu khác; giá trị của biến không nằm trong dấu', () => {
    const dir = tmp();
    const of = (env: Record<string, string>) => ghAccountStamp({ GH_CONFIG_DIR: dir, ...env });
    expect(of({ GH_TOKEN: 'gia-tri-gia' })).not.toBe(of({}));
    expect(of({ GH_TOKEN: 'gia-tri-gia' })).not.toBe(of({ GH_TOKEN: 'gia-tri-khac' }));
    expect(of({ GH_TOKEN: 'gia-tri-gia' })).not.toContain('gia-tri-gia');
  });

  it('theo `hosts.yml` ở thư mục `gh` dùng: GH_CONFIG_DIR, không có thì thư mục mặc định của hệ điều hành', () => {
    const [own, home] = [tmp(), tmp()];
    const base = process.platform === 'win32' ? { APPDATA: home } : { HOME: home };
    const dflt = process.platform === 'win32' ? path.join(home, 'GitHub CLI') : path.join(home, '.config', 'gh');
    const none = ghAccountStamp(base);
    expect(none).not.toBeNull();
    fs.mkdirSync(dflt, { recursive: true });
    fs.writeFileSync(path.join(dflt, 'hosts.yml'), 'a');
    const signedIn = ghAccountStamp(base);
    expect(signedIn).not.toBe(none);
    // Thư mục riêng chưa có `hosts.yml`: không lẫn với bản đã đăng nhập ở thư mục mặc định.
    const ownNone = ghAccountStamp({ ...base, GH_CONFIG_DIR: own });
    expect(ownNone).toMatch(/^chưa có /);
    fs.writeFileSync(path.join(own, 'hosts.yml'), 'ab');
    expect(ghAccountStamp(base)).toBe(signedIn);
    expect(ghAccountStamp({ ...base, GH_CONFIG_DIR: own })).not.toBe(ownNone);
  });

  it('không biết chắc thư mục (đường dẫn tương đối, thiếu biến) → null', () => {
    expect(ghAccountStamp({ GH_CONFIG_DIR: 'gh' })).toBeNull();
    expect(ghAccountStamp({})).toBeNull();
  });
});
