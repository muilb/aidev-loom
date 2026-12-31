// `<AIDEV_HOME>/gh-login.json` (01 §5.1): tên đăng nhập `gh` của lần hỏi gần nhất (F10 R1, T-16-66), để lần mở app sau có ngay tên branch.
// Chỉ có tên và mã băm của dấu đăng nhập, không có token.
import path from 'node:path';
import type { GhLoginStore } from '@aidev/adapter-git';
import { isSalt, newSalt, readRemembered, sealWith, writeRemembered } from './remembered-file.ts';

export const GH_LOGIN_FILE = 'gh-login.json';

interface Saved {
  salt: string;
  account?: string;
  login?: string;
}

function parse(value: unknown): Saved {
  const raw = value as { salt?: unknown; account?: unknown; login?: unknown } | null | undefined;
  if (!isSalt(raw?.salt)) return { salt: newSalt() };
  const { salt, account, login } = raw;
  return typeof account === 'string' && typeof login === 'string' && /^[\w-]{1,100}$/.test(login) ? { salt, account, login } : { salt };
}

export function createGhLoginStore(aidevHome: string, onError: (err: unknown) => void = () => {}): GhLoginStore {
  const file = path.join(aidevHome, GH_LOGIN_FILE);
  let saved: Saved | undefined;
  const all = (): Saved => (saved ??= parse(readRemembered(file, onError)));
  const write = (next: Saved): void => writeRemembered(file, (saved = next), onError);
  return {
    load(stamp) {
      const { salt, account, login } = all();
      if (login === undefined) return null;
      if (account === sealWith(salt, stamp)) return login;
      write({ salt });
      return null;
    },
    save: (stamp, login) => write({ salt: all().salt, account: sealWith(all().salt, stamp), login }),
  };
}
