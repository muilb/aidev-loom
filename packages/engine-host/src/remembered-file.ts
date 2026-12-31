// File nhớ nhỏ ở `<AIDEV_HOME>` (01 §5.1): bản nhớ để lần mở app sau khỏi phải hỏi lại, xoá lúc nào cũng được. File thiếu, hỏng hay không ghi
// được thì coi như chưa có bản nhớ. Dấu tài khoản băm thêm chuỗi ngẫu nhiên riêng của máy trước khi ghi.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';

export type OnError = (err: unknown) => void;

/** Nội dung JSON; thiếu / hỏng → undefined (thiếu file thì không báo lỗi). */
export function readRemembered(file: string, onError: OnError): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') onError(err);
    return undefined;
  }
}

/** Ghi qua file tạm rồi đổi tên. */
export function writeRemembered(file: string, value: unknown, onError: OnError): void {
  const tmp = `${file}.tmp`;
  try {
    // File tạm sót lại của lần trước thì bỏ; chỉ ghi vào file vừa tạo.
    fs.rmSync(tmp, { force: true });
    fs.writeFileSync(tmp, JSON.stringify(value), { flag: 'wx' });
    fs.renameSync(tmp, file);
  } catch (err) {
    onError(err);
  }
}

export const newSalt = (): string => randomBytes(16).toString('hex');
export const isSalt = (salt: unknown): salt is string => typeof salt === 'string' && salt.length >= 16;
export const sealWith = (salt: string, account: string): string => createHash('sha256').update(`${salt}:${account}`).digest('hex');
