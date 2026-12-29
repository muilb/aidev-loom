// Khoá máy để nối trạm, phía engine (F17 R31): giữ trong bộ nhớ, xin main cất hoặc xoá qua kênh điều khiển
// (contracts/engine-wire.ts). Không ghi khoá ra đĩa, log hay env.
import type { StationKeyOutcome, StationKeyRequest, StationKeyResult } from '@aidev/contracts';
import { newId } from '@aidev/kernel';

export interface StationKeyPort {
  /** Khoá đang dùng; `null` = chưa nối trạm. */
  current(): string | null;
  /** Xin main cất. `current()` chỉ đổi khi main báo đã cất xong, nên chỉ khi đó mới được coi là đã nối. */
  save(key: string): Promise<StationKeyOutcome>;
  /** Ngắt trạm hoặc bị thu hồi: ngừng dùng ngay, rồi xin main xoá. */
  clear(): Promise<StationKeyOutcome>;
}

export type StationKeyChannel = StationKeyPort & { onResult(msg: StationKeyResult): void };

/** Quá hạn chờ main → coi là không cất được. */
export const STATION_KEY_TIMEOUT_MS = 10_000;

export function stationKeyChannel(initial: string | null, send: (msg: StationKeyRequest) => void): StationKeyChannel {
  let current = initial;
  /** Tăng mỗi lần đổi: `save` xong muộn hơn một `clear` thì không được đưa khoá trở lại. */
  let turn = 0;
  const waiting = new Map<string, (r: StationKeyOutcome) => void>();

  function ask(key: string | null): Promise<StationKeyOutcome> {
    const requestId = newId();
    return new Promise((resolve) => {
      const done = (r: StationKeyOutcome): void => (clearTimeout(timer), waiting.delete(requestId), resolve(r));
      const timer = setTimeout(() => {
        done({ ok: false, reason: 'write_failed' });
        // Main có thể cất xong muộn: xin xoá để không còn khoá mà engine đã báo là không nối được.
        if (key !== null) send({ type: 'station_key', requestId: newId(), key: null });
      }, STATION_KEY_TIMEOUT_MS);
      timer.unref();
      waiting.set(requestId, done);
      send({ type: 'station_key', requestId, key });
    });
  }

  return {
    current: () => current,
    async save(key) {
      const mine = ++turn;
      const r = await ask(key);
      if (r.ok && mine === turn) current = key;
      return r;
    },
    clear() {
      turn++;
      current = null;
      return ask(null);
    },
    onResult: (msg) => waiting.get(msg.requestId)?.(msg.ok ? { ok: true } : { ok: false, reason: msg.reason }),
  };
}
