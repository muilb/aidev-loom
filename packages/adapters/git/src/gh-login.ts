// Nhớ login `gh` giữa các lần tạo session (F10 R1, T-10-20): mỗi lần hỏi là một process `gh` và một lượt mạng, trong khi câu
// trả lời chỉ đổi khi dev đổi tài khoản. `gh` ghi `hosts.yml` mỗi lần đăng nhập, đăng xuất, đổi tài khoản, nên login nhớ được
// dùng lại đúng tới khi file đó đổi. Có chỗ cất (T-16-66) thì login còn nhớ qua các lần mở app: trả ngay bản đã cất, hỏi lại một lần ở phía sau.
// Login không phụ thuộc repo: `gh api` hỏi host mặc định của `gh`, không xem `cwd`.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { buildChildEnv } from '@aidev/adapter-process';
import { GH_AUTH_ENV, ghLogin, type GhClient } from './gh.ts';

/** Chỗ cất login qua các lần mở app (engine-host: `gh-login.json`). Không được ném lỗi: mất bản cất chỉ là phải hỏi lại. */
export interface GhLoginStore {
  /** Login đã cất cho đúng dấu đăng nhập này; dấu khác → bỏ bản cất, trả null. */
  load(stamp: string): string | null;
  save(stamp: string, login: string): void;
}

export interface GhLoginReader {
  /** Login `gh` đang đăng nhập; chưa đăng nhập / lỗi → null, và lần sau hỏi lại. Các lời gọi cùng lúc dùng chung một lần hỏi. */
  read(cwd: string): Promise<string | null>;
  /** Hỏi trước ở nền để `read` sau đó khỏi chờ. Không ném; mỗi trạng thái đăng nhập chỉ hỏi trước một lần. */
  readAhead(cwd: string): void;
}

/** Thư mục cấu hình của `gh` theo env mà process `gh` nhận; không biết chắc → null. */
function ghConfigDir(env: Readonly<Record<string, string>>): string | null {
  const win = process.platform === 'win32';
  const appData = win ? env['APPDATA'] : undefined;
  const home = env[win ? 'USERPROFILE' : 'HOME'];
  const dir = env['GH_CONFIG_DIR'] || (appData ? path.join(appData, 'GitHub CLI') : home && path.join(home, '.config', 'gh'));
  return dir && path.isAbsolute(dir) ? dir : null;
}

/**
 * Dấu của trạng thái đăng nhập `gh`: đổi khi `hosts.yml` đổi. Chỉ xem thông tin file, không đọc nội dung (có thể chứa token).
 * Kèm mã băm các biến xác thực của `gh`, vì lần mở app sau có thể mang biến khác. Không xem được → null: không nhớ gì.
 */
export function ghAccountStamp(parent: Readonly<Record<string, string | undefined>> = process.env): string | null {
  const env = buildChildEnv(parent, { passEnv: GH_AUTH_ENV });
  const dir = ghConfigDir(env);
  if (dir === null) return null;
  try {
    const s = fs.statSync(path.join(dir, 'hosts.yml'), { bigint: true, throwIfNoEntry: false });
    const auth = createHash('sha256').update(JSON.stringify(GH_AUTH_ENV.map((k) => env[k] ?? null))).digest('hex');
    return `${s ? `${s.ino} ${s.size} ${s.mtimeNs}` : 'chưa có'} ${auth}`;
  } catch {
    return null;
  }
}

/** Một bộ nhớ cho cả engine: login thuộc về máy, không thuộc project. */
export function createGhLoginReader(gh: GhClient, stamp: () => string | null = ghAccountStamp, store?: GhLoginStore): GhLoginReader {
  let known: { at: string; login: Promise<string | null> } | null = null;
  let aheadAt: string | null = null;

  /** Cất login vừa hỏi; đăng nhập đổi trong lúc hỏi thì không biết login này là của ai nên không cất. */
  const keep = (at: string, login: string): void => {
    if (stamp() === at) store?.save(at, login);
  };
  /** Bản đã cất dùng ngay; hỏi lại một lần ở phía sau. Hỏi không ra (mất mạng) thì giữ bản đã cất. */
  const fromStore = (at: string, saved: string, cwd: string): Promise<string | null> => {
    const held = { at, login: Promise.resolve<string | null>(saved) };
    known = held;
    ghLogin(gh, cwd).then(
      (login) => {
        if (login === null || login === saved || known !== held) return;
        known = { at, login: Promise.resolve(login) };
        keep(at, login);
      },
      () => {},
    );
    return held.login;
  };

  const read = (cwd: string): Promise<string | null> => {
    const at = stamp();
    if (at === null) return ghLogin(gh, cwd);
    if (known?.at === at) return known.login;
    const saved = store?.load(at) ?? null;
    if (saved !== null) return fromStore(at, saved, cwd);
    const asked = { at, login: ghLogin(gh, cwd) };
    known = asked;
    const forget = () => {
      if (known === asked) known = null;
    };
    asked.login.then((login) => (login === null ? forget() : keep(at, login)), forget);
    return asked.login;
  };
  return {
    read,
    readAhead(cwd) {
      const at = stamp();
      if (at === null || at === aheadAt) return;
      aheadAt = at;
      // Lỗi đã có `forget` nhận; người đọc sau tự hỏi lại.
      void read(cwd);
    },
  };
}
