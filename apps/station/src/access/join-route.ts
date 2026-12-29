// `POST /v1/join`: đổi mã mời lấy khoá máy. Sai quá nhiều lần từ một địa chỉ thì địa chỉ đó phải chờ (plan F17 §7).
import type { Db } from '@aidev/adapter-store';
import { JoinInputSchema, STATION_PATHS } from '@aidev/contracts';
import { readJson } from '../http/body.ts';
import { HttpRefusal, sendJson } from '../http/replies.ts';
import type { Route } from '../http/server.ts';
import { redactDeep } from './redact.ts';
import { joinStation } from './members.ts';

const MAX_WRONG = 10;
const WINDOW_MS = 15 * 60 * 1000;

/** Đếm lần nhập sai theo địa chỉ, trong 15 phút kể từ lần sai đầu. Chỉ ở bộ nhớ: khởi động lại trạm thì đếm lại. */
class WrongAttempts {
  readonly #byAddress = new Map<string, { count: number; until: number }>();

  isBlocked(address: string, now: number): boolean {
    for (const [key, entry] of this.#byAddress) if (entry.until <= now) this.#byAddress.delete(key);
    return (this.#byAddress.get(address)?.count ?? 0) >= MAX_WRONG;
  }

  add(address: string, now: number): void {
    const entry = this.#byAddress.get(address) ?? { count: 0, until: now + WINDOW_MS };
    this.#byAddress.set(address, { ...entry, count: entry.count + 1 });
  }
}

export function joinRoute(db: Db, clock: () => number = Date.now): Route {
  const wrong = new WrongAttempts();
  return {
    method: 'POST', path: STATION_PATHS.join,
    async handle({ req, res }) {
      const body = JoinInputSchema.safeParse(await readJson(req));
      if (!body.success) throw new HttpRefusal('invalid_input');
      // Từ đây không còn `await`: nhiều yêu cầu gửi cùng lúc cũng không lách được số lần.
      const [address, now] = [req.socket.remoteAddress ?? '', clock()];
      if (wrong.isBlocked(address, now)) throw new HttpRefusal('too_many_attempts');
      const joined = joinStation(db, redactDeep(body.data), now);
      if (!joined) {
        wrong.add(address, now);
        throw new HttpRefusal('invite_invalid');
      }
      sendJson(res, joined);
    },
  };
}
