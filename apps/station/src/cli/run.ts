// Dòng lệnh của người giữ trạm (plan F17 §7). Mọi chữ in ra nằm ở `text.ts`.
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { request } from 'node:https';
import { parseArgs } from 'node:util';
import { EngineLockedError, acquireEngineLock } from '@aidev/adapter-store';
import { redactSecrets, STATION_PATHS } from '@aidev/contracts';
import { createInvite, listDevices, revokeDevice } from '@aidev/station-board';
import { startLogTrim } from '../backup/log-trim.ts';
import { NotABackupError, restoreBackup } from '../backup/restore.ts';
import { listBackups, startDailyBackup, type UpgradeReport, writeBackup } from '../backup/snapshot.ts';
import { ChangeStreams } from '../http/change-streams.ts';
import { stationRoutes } from '../http/routes.ts';
import { createStationServer } from '../http/server.ts';
import { localAddresses, stationUrl } from '../setup/address.ts';
import { SetupError, type StationConfig, type StationHome, assertOutsideProgram, createHome, openHome, readBackupDir, renewCert } from '../setup/home.ts';
import type { Launch } from '../setup/last-launch.ts';
import { appendLog } from '../setup/log-file.ts';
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
  /** Lần gần nhất Windows tự gọi trạm; vắng hoặc null = không biết. */
  lastLaunch?(dataDir: string): Launch | null;
}

/** Câu của một lỗi, đã che khoá: các dòng lỗi còn vào `station.log`. */
const messageOf = (e: unknown): string => redactSecrets(e instanceof Error ? e.message : String(e));
const when = (at: number): string => new Date(at).toLocaleString('sv-SE').slice(0, 16);
const identity = ({ config, cert }: StationHome): string[] => [TEXT.address(stationUrl(config.host, config.port)), TEXT.fingerprint(cert.fingerprint)];
class UsageError extends Error {}
const upgradeTo = (io: CliIo): UpgradeReport => (r) => ('file' in r ? io.print(TEXT.upgradeCopied(r.file)) : io.printError(TEXT.upgradeNotCopied(explain(r.error))));

function explain(e: unknown): string {
  if (e instanceof SetupError) return TEXT.problems[e.problem];
  if (e instanceof NotPrivateError) return TEXT.notPrivate(redactSecrets(e.target), process.platform === 'win32');
  if (e instanceof NotABackupError) return TEXT.notABackup(messageOf(e));
  if (e instanceof EngineLockedError) return TEXT.alreadyRunning;
  return (e as NodeJS.ErrnoException).code === 'EADDRINUSE' ? TEXT.portInUse : TEXT.failed(messageOf(e));
}

/** Chạy bằng Task Scheduler thì không có chỗ nào khác giữ lại các dòng này. */
function loggedTo(file: string, io: CliIo): CliIo {
  const keep = (line: string) => appendLog(file, line, Date.now());
  return { ...io, print: (line) => (keep(line), io.print(line)), printError: (line) => (keep(line), io.printError(line)) };
}

async function start(dir: string, home: StationHome, io: CliIo): Promise<number> {
  const { config, cert, db, backupDir } = home;
  assertOutsideProgram(dir, backupDir);
  const onError = (e: unknown) => io.printError(TEXT.requestFailed(messageOf(e)));
  const streams = new ChangeStreams(db, onError);
  const server = createStationServer({
    cert, name: config.name, version: VERSION, routes: stationRoutes(db, streams),
    onError,
  });
  await new Promise<void>((ready, failed) => server.once('error', failed).listen(config.port, config.host, ready));
  io.print(TEXT.started(config.name));
  identity({ ...home, config: { ...config, port: (server.address() as AddressInfo).port } }).forEach((line) => io.print(line));
  const stopBackup = startDailyBackup(db, backupDir, (e) => io.printError(TEXT.backupFailed(explain(e))));
  const stopTrim = startLogTrim(db, onError);
  if (!io.stop.aborted) await new Promise((stopped) => io.stop.addEventListener('abort', stopped, { once: true }));
  stopBackup();
  stopTrim();
  streams.close();
  await server.shutdown();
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

async function status(dir: string, home: StationHome, io: CliIo): Promise<number> {
  const active = listDevices(home.db).filter((d) => d.revokedAt === null);
  const running = await isRunning(home);
  io.print(TEXT.running(home.config.name, running));
  const launch = running ? null : (io.lastLaunch?.(dir) ?? null);
  if (launch) io.print(launch.failedCode === null ? TEXT.launched(when(launch.at)) : TEXT.launchFailed(when(launch.at), launch.failedCode));
  identity(home).forEach((line) => io.print(line));
  io.print(TEXT.lastBackup(listBackups(home.backupDir)[0], home.backupDir));
  io.print(TEXT.counts(new Set(active.map((d) => d.memberId)).size, active.length));
  return 0;
}

/** Hai trạm trên cùng dữ liệu, hoặc khôi phục khi trạm đang chạy, đều làm hỏng dữ liệu. Hệ điều hành tự nhả khoá khi tiến trình dừng. */
async function whileLocked<T>(dir: string, run: () => T | Promise<T>): Promise<T> {
  const lock = acquireEngineLock(path.join(dir, 'station.lock'), 0);
  try {
    return await run();
  } finally {
    lock.release();
  }
}

function backupNow({ db, backupDir }: StationHome, io: CliIo): number {
  io.print(TEXT.backupSaved(writeBackup(db, backupDir, 'manual', Date.now())));
  return 0;
}

function restore(dir: string, target: string | undefined, io: CliIo): Promise<number> | number {
  const backupDir = readBackupDir(dir);
  if (target === undefined) {
    const backups = listBackups(backupDir);
    [backups.length === 0 ? TEXT.noBackups(backupDir) : TEXT.backups(backupDir), ...backups].forEach((line) => io.print(line));
    return 0;
  }
  // Tên trong danh sách, hoặc đường dẫn tới một file ở chỗ khác.
  const source = listBackups(backupDir).includes(target) ? path.join(backupDir, target) : path.resolve(target);
  return whileLocked(dir, () => {
    const { previous, toInviteAgain } = restoreBackup(dir, source, Date.now(), upgradeTo(io));
    io.print(TEXT.restored);
    if (previous !== null) io.print(TEXT.previousKept(previous));
    if (toInviteAgain === null) io.print(TEXT.accessUnknown);
    else toInviteAgain.forEach((device) => io.print(TEXT.inviteAgain(device)));
    return 0;
  });
}

function init(dir: string, values: { name?: string; host?: string; port?: string; 'backup-dir'?: string; 'allow-public-address'?: boolean }, io: CliIo): number {
  const host = values.host ?? localAddresses(os.networkInterfaces())[0];
  if (host === undefined) return io.printError(TEXT.noLocalAddress), 1;
  const config: StationConfig = {
    name: values.name ?? TEXT.defaultName, host, port: Number(values.port ?? DEFAULT_PORT), allowPublicAddress: values['allow-public-address'] === true,
    ...(values['backup-dir'] === undefined ? {} : { backupDir: path.resolve(values['backup-dir']) }),
  };
  const { fingerprint } = createHome(dir, config, Date.now());
  io.print(TEXT.created(dir));
  io.print(TEXT.fingerprint(fingerprint));
  return 0;
}

async function dispatch(args: readonly string[], io: CliIo): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args], allowPositionals: true,
    options: { data: { type: 'string' }, name: { type: 'string' }, host: { type: 'string' }, port: { type: 'string' }, 'backup-dir': { type: 'string' }, log: { type: 'string' },
      'allow-public-address': { type: 'boolean' } },
  });
  const dir = path.resolve(values.data ?? io.env['AIDEV_STATION_DIR'] ?? path.join(os.homedir(), '.aidev-station'));
  const [command, target] = positionals;
  if (command === 'init') return init(dir, values, io);
  if (command === 'restore') return restore(dir, target, io);
  if (command === 'cert' && target === 'renew') {
    io.print(TEXT.newFingerprint(renewCert(dir, Date.now()).fingerprint));
    io.print(TEXT.renewNote);
    return 0;
  }
  const startIo = values.log === undefined || command !== 'start' ? io : loggedTo(path.resolve(values.log), io);
  const run = {
    start: async (home: StationHome) => {
      // Báo ở đây để lý do không chạy được cũng vào file log.
      return whileLocked(dir, () => start(dir, home, startIo)).catch((e: unknown) => (startIo.printError(explain(e)), 1));
    },
    backup: target !== 'now' ? undefined : (home: StationHome) => backupNow(home, io),
    status: (home: StationHome) => status(dir, home, io),
    devices: (home: StationHome) => devices(home, io),
    invite: target === undefined ? undefined : (home: StationHome) => invite(home, target, io),
    revoke: target === undefined ? undefined : ({ db }: StationHome) => {
      if (revokeDevice(db, target, Date.now())) return io.print(TEXT.revoked), 0;
      return io.printError(TEXT.revokeFailed), 1;
    },
    cert: target !== 'show' ? undefined : (home: StationHome) => (identity(home).forEach((line) => io.print(line)), 0),
  }[command ?? ''];
  if (!run) throw new UsageError();
  const home = openHome(dir, Date.now(), upgradeTo(startIo));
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
    io.printError(explain(e));
    return 1;
  }
}
