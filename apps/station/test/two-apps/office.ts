// Bộ dựng "một trạm thật, nhiều app thật" cho test nhiều máy (F17: T-17-24, T-17-32, T-17-40). Trạm: thư mục dữ liệu trên đĩa, HTTPS
// thật. Mỗi app: một engine với DB riêng; chỉ phần cất khoá máy (việc của main) là giả. App và trạm chỉ gặp nhau qua mạng.
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:https';
import path from 'node:path';
import type { ApiError, BoardStatus } from '@aidev/contracts';
import { type Engine, type EngineOptions, type StationKeyPort, startEngine } from '@aidev/engine-host';
import { createInvite } from '@aidev/station-board';
import { newId } from '@aidev/station-board/testing';
import { afterEach, expect } from 'vitest';
import { ChangeStreams } from '../../src/http/change-streams.ts';
import { stationRoutes } from '../../src/http/routes.ts';
import { type Route, type StationRequest, type StationServer, createStationServer } from '../../src/http/server.ts';
import { type StationHome, createHome, openHome, renewCert } from '../../src/setup/home.ts';
import { tempPath } from '../setup/temp.ts';

const closing: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  // App đóng trước trạm, để không app nào còn nối lại.
  for (const close of closing.splice(0).reverse()) await close();
});

export async function twoApps(): Promise<{ station: Station; an: App; binh: App }> {
  const station = await openStation();
  const [an, binh] = [openApp('An'), openApp('Bình')];
  await an.join(station);
  await binh.join(station);
  return { station, an, binh };
}
/** Project có sẵn trên trạm, như do một thành viên khác tạo. */
export function stationProject(station: Station, key: string, repoUrl: string | null): string {
  const id = newId(station.now());
  station.db().prepare('INSERT INTO projects VALUES (?, ?, ?, ?, ?)').run(id, key, key, repoUrl, station.now());
  return id;
}

/** Mở lại đúng cổng cũ: hệ điều hành có thể chưa nhả cổng ngay, nên báo bận thì thử lại. */
async function listen(server: Server, port: number): Promise<void> {
  for (let left = 50; ; left--) {
    const failed = await new Promise<NodeJS.ErrnoException | null>((done) => {
      server.once('error', done).listen(port, '127.0.0.1', () => (server.off('error', done), done(null)));
    });
    if (!failed) return;
    if (failed.code !== 'EADDRINUSE' || left === 0) throw failed;
    await new Promise((later) => setTimeout(later, 100));
  }
}

export async function openStation() {
  const dir = tempPath();
  createHome(dir, { name: 'Trạm thử', host: '127.0.0.1', port: 0, allowPublicAddress: false }, Date.now());
  /** Mỗi yêu cầu trạm đã đọc được, dạng `POST /v1/commands`. Bắt tay TLS hỏng thì không có dòng nào. */
  const requests: string[] = [];
  const errors: unknown[] = [];
  const onError = (e: unknown): void => void errors.push(e);
  const clock = { skewMs: 0 };
  const now = (): number => Date.now() + clock.skewMs;
  /** Đứng trước mọi đường dẫn trừ `hello`: test cắt mạng, làm mất câu trả lời, hay chen việc khác vào đúng lúc. Không gọi `next` = trạm không nhận gì. */
  const gate: { pass: (request: StationRequest, next: () => Promise<void>) => Promise<void> } = { pass: (_request, next) => next() };
  const gated = (route: Route): Route => ({ ...route, handle: (request) => gate.pass(request, async () => route.handle(request)) });
  let port = 0;
  let running: { home: StationHome; server: StationServer; streams: ChangeStreams } | undefined;

  async function start(): Promise<void> {
    const home = openHome(dir, now());
    const streams = new ChangeStreams(home.db, onError, now);
    const server = createStationServer({ cert: home.cert, name: home.config.name, version: '1', routes: stationRoutes(home.db, streams, now).map(gated), onError });
    server.on('request', (req) => requests.push(`${req.method} ${req.url}`));
    running = { home, server, streams };
    await listen(server, port);
    ({ port } = server.address() as AddressInfo);
  }
  async function stop(): Promise<void> {
    if (!running) return;
    const { home, server, streams } = running;
    running = undefined;
    streams.close();
    await server.shutdown();
    home.db.close();
  }
  const up = () => {
    if (!running) throw new Error('trạm đang dừng');
    return running;
  };
  await start();
  closing.push(stop);

  return {
    dir, requests, errors, clock, gate, now, start, stop,
    address: `https://127.0.0.1:${port}`,
    db: () => up().home.db,
    running: () => running !== undefined,
    fingerprint: () => up().home.cert.fingerprint,
    /** Như `station invite <tên>`. */
    invite(name: string): string {
      const made = createInvite(up().home.db, name, now());
      if ('refused' in made) throw new Error(made.refused);
      return made.code;
    },
    /** Như `station cert renew` rồi khởi động lại trạm; cổng giữ nguyên. */
    async renewCert(): Promise<void> {
      await stop();
      renewCert(dir, now());
      await start();
    },
  };
}
export type Station = Awaited<ReturnType<typeof openStation>>;

type Reply = { ok: true; output: unknown } | { ok: false; error: ApiError };
export interface AppOptions {
  /** Thêm vào `startEngine`: provider giả, git, workflow. Mặc định engine không chạy agent. */
  engine?: Partial<EngineOptions>;
}

/** Một máy: một `AIDEV_HOME`, một engine. `name` là tên thành viên. */
export function openApp(name: string, options: AppOptions = {}) {
  const aidevHome = tempPath(`app ${name}`);
  const keyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
  const errors: unknown[] = [];
  let stored: string | null = null;
  /** Như main: khoá còn nguyên khi engine khởi động lại. */
  const stationKey: StationKeyPort = {
    current: () => stored,
    check: () => Promise.resolve({ ok: true }),
    save: (key) => ((stored = key), Promise.resolve({ ok: true })),
    clear: () => ((stored = null), Promise.resolve({ ok: true })),
  };
  const boot = (): Engine => startEngine({ aidevHome, keyring, stationKey, workflowsDir: null, onError: (e) => errors.push(e), ...options.engine });
  let engine = boot();
  let open = true;
  const close = (): void => void (open && ((open = false), engine.close()));
  closing.push(close);
  let seq = 0;
  const send = (kind: 'query' | 'command', method: string, input: object): Promise<Reply> =>
    engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name: method, input } as never) as Promise<Reply>;
  const must = async <T>(kind: 'query' | 'command', method: string, input: object): Promise<T> => {
    const reply = await send(kind, method, input);
    if (!reply.ok) throw new Error(`${name}: ${method}: ${JSON.stringify(reply.error)}`);
    return reply.output as T;
  };
  const app = {
    name, errors,
    engine: () => engine,
    key: () => stored,
    query: <T>(method: string, input: object = {}) => must<T>('query', method, input),
    command: <T>(method: string, input: object = {}) => must<T>('command', method, input),
    /** `reason` của lỗi; lệnh lại đạt thì test hỏng. */
    async refused(kind: 'query' | 'command', method: string, input: object = {}): Promise<unknown> {
      const reply = await send(kind, method, input);
      if (reply.ok) throw new Error(`${name}: ${method} phải bị từ chối`);
      return reply.error.reason;
    },
    async untilConnection(expected: BoardStatus['connection']): Promise<void> {
      await expect.poll(async () => (await app.query<BoardStatus>('board.status')).connection, { timeout: 10_000 }).toBe(expected);
    },
    /** Đọc dấu, xác nhận dấu, nhập mã mời: đúng ba bước của người dùng. */
    async join(station: Station): Promise<void> {
      const { fingerprint } = await app.command<{ fingerprint: string }>('board.probe', { address: station.address });
      await app.command('board.confirmCert', { address: station.address, fingerprint });
      await app.command('board.join', { code: station.invite(name), deviceName: `Máy ${name}` });
      await app.untilConnection('online');
    },
    /** Ghi thẳng một project vào DB của app: `project.register` cần git thật, mà lõi chỉ tìm git theo kiểu Windows. */
    addProject(projectName: string, remote: string | null, stationProjectId?: string): string {
      const id = newId(Date.now());
      const row = [id, projectName, path.join(aidevHome, projectName), Date.now(), JSON.stringify({ remote, baseBranch: 'main', ...(stationProjectId && { settings: { board: { stationProjectId } } }) })];
      engine.services.db.prepare('INSERT INTO projects (id, name, path, created_at, settings_json) VALUES (?, ?, ?, ?, ?)').run(...row);
      return id;
    },
    close,
    /** Tắt rồi mở lại app, hoặc mở lại app đã tắt. */
    restart(): void {
      close();
      engine = boot();
      open = true;
    },
  };
  return app;
}
export type App = ReturnType<typeof openApp>;
