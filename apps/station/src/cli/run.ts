// Dòng lệnh của người giữ trạm (plan F17 §7). Chữ in ra là tiếng Việt.
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { request } from 'node:https';
import { parseArgs } from 'node:util';
import { STATION_PATHS } from '@aidev/contracts';
import { joinRoute } from '../access/join-route.ts';
import { type InviteRefusal, createInvite, listDevices, revokeDevice } from '../access/members.ts';
import { createStationServer } from '../http/server.ts';
import { localAddresses, stationUrl } from '../setup/address.ts';
import { SetupError, type SetupProblem, type StationHome, createHome, openHome, renewCert } from '../setup/home.ts';
import { NotPrivateError } from '../setup/private-path.ts';

const VERSION = '0.0.0';
const DEFAULT_PORT = 7443;

export interface CliIo {
  env: NodeJS.ProcessEnv;
  print(line: string): void;
  printError(line: string): void;
  /** Dừng `start`. */
  stop: AbortSignal;
}

const USAGE = `Cách dùng: pnpm --filter @aidev/station station <lệnh> [--data <thư mục>]

  init [--name <tên trạm>] [--host <địa chỉ IP>] [--port <cổng>] [--allow-public-address]
  start                     chạy trạm
  status                    xem trạm có đang chạy không, địa chỉ, dấu nhận dạng
  invite <tên thành viên>   tạo mã mời dùng một lần, hết hạn sau 24 giờ
  devices                   danh sách máy đã vào trạm
  revoke <mã máy>           thu hồi khoá của một máy
  cert show | cert renew    xem dấu nhận dạng, hoặc tạo lại chứng chỉ

Không có --data thì dùng biến AIDEV_STATION_DIR, rồi tới thư mục .aidev-station trong thư mục người dùng.`;

const PROBLEMS: Readonly<Record<SetupProblem, string>> = {
  exists: 'Thư mục này đã có trạm. Chạy "start" để mở trạm đó.',
  not_empty: 'Thư mục này đang có file khác. Hãy chọn một thư mục trống.',
  missing: 'Thư mục này chưa có trạm. Chạy "init" trước.',
  config_invalid: 'Cấu hình không hợp lệ: cần tên trạm một dòng, địa chỉ IP (không phải tên máy) và cổng.',
  cert_invalid: 'Không đọc được chứng chỉ của trạm. Chạy "cert renew" để tạo lại, rồi từng người xác nhận dấu mới.',
  public_address: 'Địa chỉ này nằm ngoài mạng nội bộ nên trạm không chạy. Nếu chủ ý, chạy "init" với --allow-public-address.',
};
const INVITE_REFUSALS: Readonly<Record<InviteRefusal, string>> = {
  name_invalid: 'Tên thành viên phải có chữ, trên một dòng, tối đa 100 ký tự.',
  members_full: 'Trạm đã đủ số thành viên.',
  devices_full: 'Thành viên này đã đủ số máy. Thu hồi một máy cũ trước.',
};

const when = (at: number): string => new Date(at).toLocaleString('sv-SE').slice(0, 16);
const identity = ({ config, cert }: StationHome): string[] => [`Địa chỉ: ${stationUrl(config.host, config.port)}`, `Dấu nhận dạng: ${cert.fingerprint}`];
class UsageError extends Error {}

async function start(home: StationHome, io: CliIo): Promise<number> {
  const { config, cert, db } = home;
  const server = createStationServer({
    cert, name: config.name, version: VERSION, routes: [joinRoute(db)],
    onError: (e) => io.printError(`Lỗi khi trả lời một yêu cầu: ${e instanceof Error ? e.message : String(e)}`),
  });
  await new Promise<void>((ready, failed) => server.once('error', failed).listen(config.port, config.host, ready));
  io.print(`Trạm "${config.name}" đang chạy.`);
  identity({ ...home, config: { ...config, port: (server.address() as AddressInfo).port } }).forEach((line) => io.print(line));
  if (!io.stop.aborted) await new Promise((stopped) => io.stop.addEventListener('abort', stopped, { once: true }));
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
  if ('refused' in made) return io.printError(INVITE_REFUSALS[made.refused]), 1;
  io.print(`Mã mời cho ${name.trim()}: ${made.code}`);
  io.print(`Dùng một lần, tới ${when(made.expiresAt)}. Gửi kèm hai dòng dưới để người đó so dấu:`);
  identity({ db, ...home }).forEach((line) => io.print(line));
  return 0;
}

function devices({ db }: StationHome, io: CliIo): number {
  const list = listDevices(db);
  if (list.length === 0) io.print('Chưa có máy nào vào trạm.');
  for (const d of list) {
    const state = d.revokedAt === null ? `nối lần cuối ${d.lastSeenAt === null ? 'chưa có' : when(d.lastSeenAt)}` : `đã thu hồi ${when(d.revokedAt)}`;
    io.print(`${d.id}  ${d.memberName} · ${d.name} · ${state}`);
  }
  return 0;
}

async function status(home: StationHome, io: CliIo): Promise<number> {
  const active = listDevices(home.db).filter((d) => d.revokedAt === null);
  io.print(`Trạm "${home.config.name}": ${(await isRunning(home)) ? 'đang chạy' : 'không chạy, hoặc đang chạy với chứng chỉ cũ'}.`);
  identity(home).forEach((line) => io.print(line));
  io.print(`Thành viên: ${new Set(active.map((d) => d.memberId)).size} · Máy: ${active.length}`);
  return 0;
}

function init(dir: string, values: { name?: string; host?: string; port?: string; 'allow-public-address'?: boolean }, io: CliIo): number {
  const host = values.host ?? localAddresses(os.networkInterfaces())[0];
  if (host === undefined) return io.printError('Không tìm thấy địa chỉ mạng nội bộ của máy này. Hãy ghi rõ bằng --host.'), 1;
  const config = { name: values.name ?? 'Trạm của nhóm', host, port: Number(values.port ?? DEFAULT_PORT), allowPublicAddress: values['allow-public-address'] === true };
  createHome(dir, config, Date.now());
  io.print(`Đã tạo trạm ở ${dir}. Chạy "start" để mở.`);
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
    io.print(`Dấu nhận dạng mới: ${renewCert(dir, Date.now()).fingerprint}`);
    io.print('Khởi động lại trạm để dùng. Từng người phải xác nhận dấu mới ở Settings › Trạm; khoá của máy giữ nguyên.');
    return 0;
  }
  const run = {
    start: (home: StationHome) => start(home, io),
    status: (home: StationHome) => status(home, io),
    devices: (home: StationHome) => devices(home, io),
    invite: target === undefined ? undefined : (home: StationHome) => invite(home, target, io),
    revoke: target === undefined ? undefined : ({ db }: StationHome) => {
      if (revokeDevice(db, target, Date.now())) return io.print('Đã thu hồi. Máy đó không đọc hay ghi được nữa.'), 0;
      return io.printError('Không có máy này, hoặc máy đã bị thu hồi. Xem mã máy bằng "devices".'), 1;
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
    if (e instanceof UsageError || code.startsWith('ERR_PARSE_ARGS')) return io.printError(USAGE), 2;
    if (e instanceof SetupError) return io.printError(PROBLEMS[e.problem]), 1;
    if (e instanceof NotPrivateError) return io.printError(privateHelp(e)), 1;
    io.printError(code === 'EADDRINUSE' ? 'Cổng này đang có chương trình khác dùng. Có thể trạm đã chạy rồi.' : `Không làm được: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

function privateHelp({ message, target }: NotPrivateError): string {
  const fix = process.platform === 'win32'
    ? `Mở Properties › Security của mục đó, chỉ để lại tài khoản của bạn, SYSTEM và Administrators.`
    : `Chạy: chmod go= "${target}" (và chown về tài khoản chạy trạm nếu cần).`;
  return `${message}. Trạm không khởi động khi dữ liệu mở cho người khác.\n${fix}`;
}
