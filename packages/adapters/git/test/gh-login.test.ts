// T-10-20 (F10 R1): login `gh` nhớ giữa các lần tạo session, hỏi lại khi dev đổi tài khoản, không nhớ lần hỏi không ra login.
import fs from 'node:fs';
import path from 'node:path';
import type { ProcessResult } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { createGhLoginReader, ghAccountStamp, type GhClient } from '../src/index.ts';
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

describe('ghAccountStamp (T-10-20)', () => {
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
    expect(ghAccountStamp({ ...base, GH_CONFIG_DIR: own })).toBe(none);
    fs.writeFileSync(path.join(own, 'hosts.yml'), 'ab');
    expect(ghAccountStamp(base)).toBe(signedIn);
    expect(ghAccountStamp({ ...base, GH_CONFIG_DIR: own })).not.toBe(none);
  });

  it('không biết chắc thư mục (đường dẫn tương đối, thiếu biến) → null', () => {
    expect(ghAccountStamp({ GH_CONFIG_DIR: 'gh' })).toBeNull();
    expect(ghAccountStamp({})).toBeNull();
  });
});
