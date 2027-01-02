// Thư mục dữ liệu của trạm: cấu hình, chứng chỉ kèm khoá riêng, DB. Mở ra lần nào cũng kiểm quyền trước (F17 R32b).
import fs from 'node:fs';
import { isIP } from 'node:net';
import path from 'node:path';
import type { Db } from '@aidev/adapter-store';
import { StationNameSchema } from '@aidev/contracts';
import { openStationStore } from '@aidev/station-board';
import { openWithCopy, type UpgradeReport } from '../backup/snapshot.ts';
import { type StationCert, certFingerprint, createStationCert } from '../cert/index.ts';
import { isPrivateAddress } from './address.ts';
import { assertPrivate, makePrivateDir } from './private-path.ts';

export interface StationConfig {
  name: string;
  host: string;
  port: number;
  /** Người giữ trạm đã khai báo cho nghe ở địa chỉ ngoài mạng nội bộ (R35). */
  allowPublicAddress: boolean;
  /** Vắng = thư mục cạnh thư mục dữ liệu, thêm đuôi `-backup`. */
  backupDir?: string;
}
export type SetupProblem = 'exists' | 'dir_exists' | 'not_empty' | 'missing' | 'config_invalid' | 'cert_invalid' | 'public_address' | 'backup_dir_invalid' | 'inside_program' | 'db_missing';
export class SetupError extends Error {
  readonly problem: SetupProblem;
  constructor(problem: SetupProblem) {
    super(problem);
    this.name = 'SetupError';
    this.problem = problem;
  }
}

const files = (dir: string) => ({ config: path.join(dir, 'station.json'), cert: path.join(dir, 'cert-and-key.pem'), db: path.join(dir, 'station.db') });

/** Kiểm cả lúc khởi động, vì file cấu hình sửa tay được. */
export function checkConfig(value: unknown): StationConfig {
  const c = (typeof value === 'object' && value !== null ? value : {}) as Partial<Record<keyof StationConfig, unknown>>;
  const name = StationNameSchema.safeParse(c.name);
  const portOk = Number.isInteger(c.port) && (c.port as number) >= 0 && (c.port as number) <= 65_535;
  if (!name.success || typeof c.host !== 'string' || isIP(c.host) === 0 || !portOk) throw new SetupError('config_invalid');
  if (c.allowPublicAddress !== true && !isPrivateAddress(c.host)) throw new SetupError('public_address');
  if (c.backupDir !== undefined && (typeof c.backupDir !== 'string' || !path.isAbsolute(c.backupDir))) throw new SetupError('backup_dir_invalid');
  return {
    name: name.data, host: c.host, port: c.port as number, allowPublicAddress: c.allowPublicAddress === true,
    ...(c.backupDir === undefined ? {} : { backupDir: c.backupDir }),
  };
}

/** Đường dẫn thật: đi hết liên kết, đổi tên ngắn 8.3 của Windows thành tên đầy đủ. Phần cuối chưa có hoặc không đọc được thì giữ nguyên chữ. */
function realPath(target: string): string {
  try {
    return fs.realpathSync.native(target);
  } catch {
    const parent = path.dirname(target);
    return parent === target ? target : path.join(realPath(parent), path.basename(target));
  }
}

function isInside(parent: string, child: string): boolean {
  const inside = path.relative(realPath(parent), realPath(child));
  return inside !== '..' && !inside.startsWith(`..${path.sep}`) && !path.isAbsolute(inside);
}

/** Nằm ngoài thư mục dữ liệu: mất thư mục này thì bản sao lưu vẫn còn (R32). */
function backupDirOf(dir: string, config: StationConfig): string {
  const backupDir = path.resolve(config.backupDir ?? `${dir}-backup`);
  if (isInside(dir, backupDir)) throw new SetupError('backup_dir_invalid');
  return backupDir;
}

/**
 * Bản cài đặt `node` ngay ở thư mục chương trình; lên bản mới là xoá cả thư mục đó, nên dữ liệu và bản sao lưu phải nằm ngoài. Chỉ `init` và
 * `start` kiểm: trạm lỡ đặt sai chỗ vẫn chụp bản sao lưu và xem được bằng các lệnh khác.
 */
export function assertOutsideProgram(dir: string, backupDir: string, programDir = path.dirname(process.execPath)): void {
  if ([dir, backupDir].some((d) => isInside(programDir, d))) throw new SetupError('inside_program');
}

/** Ghi rồi mới đổi tên: tắt máy giữa chừng không để lại chứng chỉ của lần này với khoá của lần trước. */
function writeCert(dir: string, cert: StationCert): void {
  const { cert: file } = files(dir);
  fs.writeFileSync(`${file}.new`, `${cert.keyPem.trim()}\n${cert.certPem.trim()}\n`, { mode: 0o600 });
  fs.renameSync(`${file}.new`, file);
}

function readCert(dir: string): StationCert {
  const { cert: file } = files(dir);
  if (!fs.existsSync(file)) throw new SetupError('cert_invalid');
  assertPrivate(file);
  const [keyPem, certPem] = fs.readFileSync(file, 'utf8').split(/(?=-----BEGIN CERTIFICATE-----)/);
  if (keyPem === undefined || certPem === undefined) throw new SetupError('cert_invalid');
  return { keyPem, certPem, fingerprint: certFingerprint(certPem) };
}

/**
 * Tạo trạm mới. Windows: chỉ nhận thư mục do chính lệnh này tạo ra, nên chủ thư mục luôn là tài khoản đang chạy. Linux: thư mục có sẵn
 * phải trống, để không siết quyền nhầm một thư mục đang dùng việc khác; `assertPrivate` kiểm cả chủ thư mục.
 * Trả chứng chỉ vừa tạo, để in dấu nhận dạng.
 */
export function createHome(dir: string, config: StationConfig, now: number, programDir?: string): StationCert {
  const checked = checkConfig(config);
  assertOutsideProgram(dir, backupDirOf(dir, checked), programDir);
  if (fs.existsSync(files(dir).config)) throw new SetupError('exists');
  const requireEmpty = (): void => {
    if (fs.readdirSync(dir).length > 0) throw new SetupError('not_empty');
  };
  const madeHere = fs.mkdirSync(dir, { recursive: true, mode: 0o700 }) !== undefined;
  requireEmpty();
  if (!madeHere && process.platform === 'win32') throw new SetupError('dir_exists');
  makePrivateDir(dir);
  assertPrivate(dir);
  // Kiểm lại sau khi đã siết quyền: từ đây không ai khác thêm file được nữa.
  requireEmpty();
  const cert = createStationCert(now);
  writeCert(dir, cert);
  openStationStore(files(dir).db, now).close();
  // Ghi cuối cùng: có file này nghĩa là đã tạo xong.
  fs.writeFileSync(files(dir).config, `${JSON.stringify(checked, null, 2)}\n`, { mode: 0o600 });
  return cert;
}

export interface StationHome {
  config: StationConfig;
  cert: StationCert;
  backupDir: string;
  db: Db;
}

export const stationDbFile = (dir: string): string => files(dir).db;

export function requireHome(dir: string): void {
  if (!fs.existsSync(files(dir).config)) throw new SetupError('missing');
  assertPrivate(dir);
}

function readConfig(dir: string): StationConfig {
  requireHome(dir);
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(files(dir).config, 'utf8'));
  } catch {
    throw new SetupError('config_invalid');
  }
  return checkConfig(raw);
}

/** Không mở DB, vì cần nhất khi DB đã hỏng hoặc mất. */
export const readBackupDir = (dir: string): string => backupDirOf(dir, readConfig(dir));

export function openHome(dir: string, now: number, onUpgrade: UpgradeReport = () => undefined): StationHome {
  const config = readConfig(dir);
  const { db } = files(dir);
  const home = { config, cert: readCert(dir), backupDir: backupDirOf(dir, config) };
  // Không tự tạo DB mới: một trạm trống trông như mọi thẻ đã mất.
  if (!fs.existsSync(db)) throw new SetupError('db_missing');
  return { ...home, db: openWithCopy(db, home.backupDir, now, onUpgrade) };
}

/** Tạo lại chứng chỉ (R2b): mọi app phải xác nhận dấu mới, khoá của từng máy giữ nguyên. */
export function renewCert(dir: string, now: number): StationCert {
  requireHome(dir);
  const cert = createStationCert(now);
  writeCert(dir, cert);
  return cert;
}
