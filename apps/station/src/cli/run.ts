// Dòng lệnh của người giữ trạm (plan F17 §7). Mọi chữ in ra nằm ở `text.ts`.
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { request } from 'node:https';
import { parseArgs } from 'node:util';
import { STATION_PATHS } from '@aidev/contracts';
import { createInvite, listDevices, revokeDevice } from '../access/members.ts';
import { ChangeStreams } from '../http/change-streams.ts';
import { stationRoutes } from '../http/routes.ts';
import { createStationServer } from '../http/server.ts';
import { localAddresses, stationUrl } from '../setup/address.ts';
import { SetupError, type StationHome, createHome, openHome, renewCert } from '../setup/home.ts';
import { NotPrivateError } from '../setup/private-path.ts';
import { TEXT } from './text.ts';

const VERSION = '0.0.0';
const DEFAULT_PORT = 7443;

export interface CliIo {
  env: NodeJS.ProcessEnv;
  print(line: string): void;
  printError(line: string): void;
  /** Dừng `start`. */
  stop: AbortSignal;
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const when = (at: number): string => new Date(at).toLocaleString('sv-SE').slice(0, 16);
const identity = ({ config, cert }: StationHome): string[] => [TEXT.address(stationUrl(config.host, config.port)), TEXT.fingerprint(cert.fingerprint)];
class UsageError extends Error {}

async function start(home: StationHome, io: CliIo): Promise<number> {
  const { config, cert, db } = home;
  const onError = (e: unknown) => io.printError(TEXT.requestFailed(messageOf(e)));
  const streams = new ChangeStreams(db, onError);
  const server = createStationServer({
    cert, name: config.name, version: VERSION, routes: stationRoutes(db, streams),
    onError,
  });
  await new Promise<void>((ready, failed) => server.once('error', failed).listen(config.port, config.host, ready));
  io.print(TEXT.started(config.name));
  identity({ ...home, config: { ...config, port: (server.address() as AddressInfo).port } }).forEach((line) => io.print(line));
  if (!io.stop.aborted) await new Promise((stopped) => io.stop.addEventListener('abort', stopped, { once: true }));
  streams.close();
  const closed = new Promise((done) => server.close(done));
  server.closeAllConnections();
  await closed;
  return 0;
}

/** Hỏi `hello` đúng như app: chỉ tin chứng chỉ của trạm này. */
function isRunning({ config, cert }: StationHome): Promise<boolean> {
  const host = { '0.0.0.0': '127.0.0.1', '::': '::1' }[config.host] ?? config.host;
  return new Promise((resolve) => {
    const options = { host, port: config.port, path: STATION_PATHS.hello, ca: cert.certPem, checkServerIdentity: () => undefined, agent: false, timeout: 3000 };
    const req = request(options, (res) => (res.resume(), resolve(res.statusCode === 200)));
    req.on('timeout', () => req.destroy()).on('error', () => resolve(false)).end();
  });
}

function invite({ db, ...home }: StationHome, name: string, io: CliIo): number {
  const made = createInvite(db, name, Date.now());
  if ('refused' in made) return io.printError(TEXT.inviteRefused[made.refused]), 1;
  io.print(TEXT.invite(name.trim(), made.code));
  io.print(TEXT.inviteNote(when(made.expiresAt)));
  identity({ db, ...home }).forEach((line) => io.print(line));
  return 0;
}

function devices({ db }: StationHome, io: CliIo): number {
  const list = listDevices(db);
  if (list.length === 0) io.print(TEXT.noDevices);
  for (const d of list) {
    const state = d.revokedAt === null ? TEXT.lastSeen(d.lastSeenAt === null ? null : when(d.lastSeenAt)) : TEXT.revokedAt(when(d.revokedAt));
    io.print(`${d.id}  ${d.memberName} · ${d.name} · ${state}`);
  }
  return 0;
}

async function status(home: StationHome, io: CliIo): Promise<number> {
  const active = listDevices(home.db).filter((d) => d.revokedAt === null);
  io.print(TEXT.running(home.config.name, await isRunning(home)));
  identity(home).forEach((line) => io.print(line));
  io.print(TEXT.counts(new Set(active.map((d) => d.memberId)).size, active.length));
  return 0;
}

function init(dir: string, values: { name?: string; host?: string; port?: string; 'allow-public-address'?: boolean }, io: CliIo): number {
  const host = values.host ?? localAddresses(os.networkInterfaces())[0];
  if (host === undefined) return io.printError(TEXT.noLocalAddress), 1;
  const config = { name: values.name ?? TEXT.defaultName, host, port: Number(values.port ?? DEFAULT_PORT), allowPublicAddress: values['allow-public-address'] === true };
  createHome(dir, config, Date.now());
  io.print(TEXT.created(dir));
  return 0;
}

async function dispatch(args: readonly string[], io: CliIo): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args], allowPositionals: true,
    options: { data: { type: 'string' }, name: { type: 'string' }, host: { type: 'string' }, port: { type: 'string' }, 'allow-public-address': { type: 'boolean' } },
  });
  const dir = path.resolve(values.data ?? io.env['AIDEV_STATION_DIR'] ?? path.join(os.homedir(), '.aidev-station'));
  const [command, target] = positionals;
  if (command === 'init') return init(dir, values, io);
  if (command === 'cert' && target === 'renew') {
    io.print(TEXT.newFingerprint(renewCert(dir, Date.now()).fingerprint));
    io.print(TEXT.renewNote);
    return 0;
  }
  const run = {
    start: (home: StationHome) => start(home, io),
    status: (home: StationHome) => status(home, io),
    devices: (home: StationHome) => devices(home, io),
    invite: target === undefined ? undefined : (home: StationHome) => invite(home, target, io),
    revoke: target === undefined ? undefined : ({ db }: StationHome) => {
      if (revokeDevice(db, target, Date.now())) return io.print(TEXT.revoked), 0;
      return io.printError(TEXT.revokeFailed), 1;
    },
    cert: target !== 'show' ? undefined : (home: StationHome) => (identity(home).forEach((line) => io.print(line)), 0),
  }[command ?? ''];
  if (!run) throw new UsageError();
  const home = openHome(dir, Date.now());
  try {
    return await run(home);
  } finally {
    home.db.close();
  }
}

/** Trả mã thoát: 0 đạt, 1 không làm được, 2 gõ sai lệnh. */
export async function runCli(args: readonly string[], io: CliIo): Promise<number> {
  try {
    return await dispatch(args, io);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? '';
    if (e instanceof UsageError || code.startsWith('ERR_PARSE_ARGS')) return io.printError(TEXT.usage), 2;
    if (e instanceof SetupError) return io.printError(TEXT.problems[e.problem]), 1;
    if (e instanceof NotPrivateError) return io.printError(TEXT.notPrivate(e.target, process.platform === 'win32')), 1;
    io.printError(code === 'EADDRINUSE' ? TEXT.portInUse : TEXT.failed(messageOf(e)));
    return 1;
  }
}
