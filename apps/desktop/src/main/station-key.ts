// Khoá máy để nối trạm tin (F17 R31, AC-17-16): tệp `<AIDEV_HOME>/station-key.json`, mã hoá bằng `safeStorage` như khoá audit.
// Trạm cấp khoá cho engine; engine xin main cất hoặc xoá qua kênh điều khiển (contracts/engine-wire.ts). Không lưu khoá rõ, không
// ghi khoá vào log. Không import electron: `Cipher` được tiêm vào (test chạy bằng Vitest).
import fs from 'node:fs';
import path from 'node:path';
import { DeviceKeySchema, type StationKeyOutcome } from '@aidev/contracts';
import { type Cipher, NoSafeStorageError, recoverPrev, writeAtomic } from './audit-keys.ts';
import type { Log } from './log.ts';

export const STATION_KEY_FILE = 'station-key.json';

export interface StationKeyStore {
  /** Khoá gửi kèm `init` mỗi lần mở engine; `null` = chưa nối trạm, hoặc không đọc được khoá. */
  current(): string | null;
  /** Cất khoá, hoặc xoá khi `null`. Xếp hàng theo thứ tự gọi; không bao giờ reject. */
  save(key: string | null): Promise<StationKeyOutcome>;
}

async function seal(cipher: Cipher, file: string, key: string): Promise<void> {
  writeAtomic(file, { version: 1, blob: (await cipher.encryptStringAsync(key)).toString('base64') });
}

/** `null` = chưa có tệp. Tệp hỏng hoặc không giải mã được → ném lỗi. */
async function open(cipher: Cipher, file: string): Promise<string | null> {
  recoverPrev(file);
  if (!fs.existsSync(file)) return null;
  const { blob } = JSON.parse(fs.readFileSync(file, 'utf8')) as { blob: string };
  const out = await cipher.decryptStringAsync(Buffer.from(blob, 'base64'));
  const key = DeviceKeySchema.parse(out.result);
  if (out.shouldReEncrypt) await seal(cipher, file, key).catch(() => undefined);
  return key;
}

/** Mở trước khi fork engine. Không đọc được khoá → coi như chưa nối, người dùng nối lại bằng mã mời mới. */
export async function openStationKey({ home, cipher, log }: { home: string; cipher: Cipher; log: Log }): Promise<StationKeyStore> {
  const file = path.join(home, STATION_KEY_FILE);
  let key: string | null = null;
  try {
    if (await cipher.isAsyncEncryptionAvailable()) key = await open(cipher, file);
    log('station-key:open', { stored: key !== null });
  } catch {
    log('station-key:unreadable'); // Không ghi nội dung lỗi: có thể kèm một phần dữ liệu.
  }

  async function write(next: string | null): Promise<StationKeyOutcome> {
    try {
      if (next === null) {
        // Chưa đọc được khoá cũ vì chưa có chỗ cất: giữ nguyên tệp cho lần mở app sau.
        if (key === null && !(await cipher.isAsyncEncryptionAvailable())) return { ok: true };
        key = null;
        // `.prev` trước: tắt máy giữa hai bước thì `recoverPrev` không đưa khoá đã xoá trở lại.
        for (const f of [`${file}.prev`, file]) fs.rmSync(f, { force: true });
      } else {
        if (!(await cipher.isAsyncEncryptionAvailable())) return { ok: false, reason: 'no_safe_storage' };
        await seal(cipher, file, next);
        key = next;
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: err instanceof NoSafeStorageError ? 'no_safe_storage' : 'write_failed' };
    }
  }

  let queue: Promise<unknown> = Promise.resolve();
  return {
    current: () => key,
    save(next) {
      const run = queue.then(() => write(next));
      // Ghi log hỏng không được làm hỏng các lần cất sau.
      queue = run.then((r) => log(next === null ? 'station-key:clear' : 'station-key:save', r)).catch(() => undefined);
      return run;
    },
  };
}
