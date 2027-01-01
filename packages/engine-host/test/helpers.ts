import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EngineTransport } from '@aidev/contracts';
import { type PushTimers, type ServerTransport, startEngine } from '../src/index.ts';

/** Thư mục tạm có khoảng trắng (đường dẫn Windows thật hay gặp). */
export function tempHome(prefix = 'aidev home '): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** Thư mục dữ liệu của máy đã tham gia trạm (F17): engine mở lại ở đây coi khoá trạm là đang dùng. */
export function joinedHome(board: object = {}): string {
  const home = tempHome();
  const engine = startEngine({ aidevHome: home, keyring: null, workflowsDir: null });
  const id = '01J0000000000000000000000A';
  const joined = { stationName: 'Trạm', memberId: id, memberName: 'An', deviceId: id };
  engine.services.db.prepare('INSERT INTO settings (key, value_json) VALUES (?, ?)').run('board', JSON.stringify({ joined, ...board }));
  engine.close();
  return home;
}

/** Cặp transport trong bộ nhớ: message đi qua structuredClone + microtask như MessagePort. */
export function transportPair(): { server: ServerTransport; client: EngineTransport; sentToClient: unknown[] } {
  const toServer = new Set<(m: unknown) => void>();
  const toClient = new Set<(m: unknown) => void>();
  const sentToClient: unknown[] = [];
  const post = (set: Set<(m: unknown) => void>, msg: unknown) => {
    const copy = structuredClone(msg);
    queueMicrotask(() => set.forEach((h) => h(copy)));
  };
  return {
    sentToClient,
    server: {
      send: (msg) => {
        sentToClient.push(msg);
        post(toClient, msg);
      },
      onMessage: (h) => (toServer.add(h), () => void toServer.delete(h)),
    },
    client: {
      send: (msg) => post(toServer, msg),
      onMessage: (h) => (toClient.add(h), () => void toClient.delete(h)),
    },
  };
}

/** Đồng hồ + hẹn giờ giả cho push batcher. */
export function manualTimers(): PushTimers & { advance(ms: number): void; pending(): number } {
  let t = 0;
  let seq = 0;
  const jobs = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => t,
    setTimeout(fn, ms) {
      const id = ++seq;
      jobs.set(id, { at: t + ms, fn });
      return id;
    },
    clearTimeout: (h) => void jobs.delete(h as number),
    advance(ms) {
      const end = t + ms;
      for (;;) {
        const next = [...jobs].filter(([, j]) => j.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        jobs.delete(next[0]);
        t = next[1].at;
        next[1].fn();
      }
      t = end;
    },
    pending: () => jobs.size,
  };
}

export const flush = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * File đã đổi trong worktree do app tạo, hỏi bằng cấu hình git của máy như app. Đặt riêng `core.autocrlf` như các hàm `git` khác của test
 * thì máy Windows (mặc định `true`) báo mọi file chữ là đã đổi, dù không ai sửa.
 */
export const worktreeStatus = (cwd: string): string => execFileSync('git', ['status', '--porcelain'], { cwd, encoding: 'utf8' }).trim();
