// Dấu nhận tài khoản Claude (F12 R6): đổi đăng nhập thì danh sách model đã nhớ không còn dùng được. Chỉ đọc mã tài khoản trong
// `.claude.json`, không mở file đăng nhập; trả mã băm, không trả giá trị.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CLAUDE_AUTH_ENV } from './manifest.ts';

const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);

export function claudeAccountMark(env: Readonly<Record<string, string | undefined>>, home: string): () => string | null {
  const custom = env['CLAUDE_CONFIG_DIR']?.trim();
  const login = path.join(custom || path.join(home, '.claude'), '.credentials.json');
  const profile = path.join(custom || home, '.claude.json');
  let seen: { stamp: string; account: string } | undefined;

  /** File này có thể lớn: chỉ đọc lại khi đổi. Đang bị ghi dở → giữ mã đã đọc. */
  function account(): string {
    const s = fs.statSync(profile, { throwIfNoEntry: false });
    if (!s) return '';
    const stamp = `${s.mtimeMs}/${s.size}`;
    if (seen?.stamp === stamp) return seen.account;
    try {
      const uuid = (JSON.parse(fs.readFileSync(profile, 'utf8')) as { oauthAccount?: { accountUuid?: unknown } }).oauthAccount?.accountUuid;
      seen = { stamp, account: typeof uuid === 'string' ? uuid : '' };
    } catch {
      return seen?.account ?? '';
    }
    return seen.account;
  }

  return () => {
    const key = CLAUDE_AUTH_ENV.find((k) => (env[k] ?? '').trim() !== '');
    if (key) return hash(`${key}:${env[key]}`);
    return fs.existsSync(login) ? hash(`login:${account()}`) : null;
  };
}
