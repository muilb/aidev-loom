// @aidev/service-diagnostics — gói chẩn đoán (F12 R12, 01 §11; INV-12, AC-12-39): `diagnostics.export({targetDir, includeTranscripts})`
// ghi `aidev-diagnostics-<thời điểm>.zip`: log kỹ thuật + phiên bản + cấu hình, transcript khi người dùng chọn — mọi file
// đã che secret (mẫu chung + giá trị đã biết ở dạng nguyên văn / hex / base64). Không bao giờ gồm mã nguồn, DB, file `.env`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ApiFailure, REDACTED, apiError, redactArgs } from '@aidev/contracts';
import { type KernelRouter, type KernelServices, listTurnFiles, readTurnText } from '@aidev/kernel';
import { createSettingsStore } from '@aidev/service-settings';
import { collectSecrets, makeScrubber } from './secrets.ts';
import { buildZip } from './zip.ts';

export { AUDIT_KEY_ENV, collectSecrets, envFileValues, makeScrubber, secretForms } from './secrets.ts';
export { buildZip, type ZipEntry } from './zip.ts';

/** Thư mục `<AIDEV_HOME>` (01 §5.1). */
export interface DiagnosticsHome {
  /**
   * `<AIDEV_HOME>`; log ở `logs/main-YYYYMMDD.log` (main, gồm stdout / stderr của engine) và `logs/engine-YYYYMMDD.log`
   * (01 §5.1), transcript ở `sessions/<id>/transcript/`.
   */
  root: string;
}

export interface DiagnosticsOptions {
  /** Vắng = `AIDEV_HOME` của tiến trình; không có → gói không có log / transcript. */
  home?: DiagnosticsHome | undefined;
  /** Phiên bản app / engine / SDK… do engine-host điền. */
  versions?: Readonly<Record<string, string>>;
  /** Số ngày log gần nhất đưa vào gói (mặc định 7); mỗi ngày lấy mọi file log của ngày đó. */
  logDays?: number;
  /** Tên biến env chứa khoá (provider `envKeys`): giá trị của chúng bị che. */
  secretEnvKeys?: readonly string[];
  env?: Readonly<Record<string, string | undefined>>;
}

export interface DiagnosticsFile {
  /** Đường dẫn tương đối trong gói, dấu `/`. */
  name: string;
  text: string;
}

/**
 * Log kỹ thuật (01 §5.1, §11): `main-YYYYMMDD.log` do main ghi — Phase 1 engine không có file riêng, stdout / stderr của
 * engine vào log main (`engine:stdout`, `engine:stderr`) — và `engine-YYYYMMDD.log`. `audit-anchors.log` không phải log
 * kỹ thuật nên không vào gói. Trước đây chỉ nhận `engine-*` nên gói chạy thật không có log nào (B2, trial-findings).
 */
const LOG_RE = /^(?:main|engine)-(\d{8})\.log$/;
const MAX_LOG_BYTES = 5 * 1024 * 1024;
const MAX_TRANSCRIPT_BYTES = 5 * 1024 * 1024;
const SECRET_KEY_RE = /(?:api[_-]?key|token|secret|password|passwd|credential|authorization|cookie)/i;

/** Che secret trong text: giá trị đã biết (mọi dạng) + mẫu chung (02 §5). */
export function scrubText(text: string, secretValues: readonly string[]): string {
  return makeScrubber(secretValues)(text);
}

function scrubJsonWith(value: unknown, scrub: (s: string) => string): unknown {
  if (typeof value === 'string') return scrub(value);
  if (Array.isArray(value)) return redactArgs(value).map((v) => scrubJsonWith(v, scrub));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, SECRET_KEY_RE.test(k) && typeof v === 'string' ? REDACTED : scrubJsonWith(v, scrub)]),
    );
  }
  return value;
}

/** Che sâu một giá trị JSON: khoá có tên giống secret mang chuỗi → `[REDACTED]`; chuỗi qua `scrubText`. */
export function scrubJson(value: unknown, secretValues: readonly string[]): unknown {
  return scrubJsonWith(value, makeScrubber(secretValues));
}

function logDate(name: string): string | null {
  return LOG_RE.exec(name)?.[1] ?? null;
}

/** File log của `days` ngày gần nhất (theo ngày trong tên file), sắp theo ngày rồi theo tên. */
function recentLogs(root: string, days: number): string[] {
  const dir = path.join(root, 'logs');
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((n) => logDate(n) !== null);
  } catch {
    return [];
  }
  const keep = new Set([...new Set(names.map(logDate))].sort().slice(-days));
  return names
    .filter((n) => keep.has(logDate(n)))
    .map((n) => `${logDate(n) ?? ''}/${n}`)
    .sort()
    .map((k) => path.join(dir, k.slice(k.indexOf('/') + 1)));
}

/** Đuôi `max` byte của tệp lượt đã nén (F13 R9): giải nén rồi cắt như `readTail`. */
function gzTail(file: string, max: number): string {
  const buf = Buffer.from(readTurnText(file), 'utf8');
  if (buf.length <= max) return buf.toString('utf8');
  const text = buf.subarray(buf.length - max).toString('utf8');
  return text.slice(text.indexOf('\n') + 1); // bỏ dòng cắt dở
}

function readTail(file: string, max: number): string {
  const size = fs.statSync(file).size;
  if (size <= max) return fs.readFileSync(file, 'utf8');
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(max);
    fs.readSync(fd, buf, 0, max, size - max);
    const text = buf.toString('utf8');
    return text.slice(text.indexOf('\n') + 1); // bỏ dòng cắt dở
  } finally {
    fs.closeSync(fd);
  }
}

function projectRows(services: Pick<KernelServices, 'db'>) {
  return services.db
    .prepare("SELECT id, path, created_at AS createdAt, json_extract(settings_json, '$.removedAt') IS NOT NULL AS removed FROM projects ORDER BY created_at")
    .all<{ id: string; path: string; createdAt: number; removed: number }>();
}

function sessionCounts(services: Pick<KernelServices, 'db'>) {
  return Object.fromEntries(
    services.db
      .prepare('SELECT state, COUNT(*) AS n FROM sessions GROUP BY state ORDER BY state')
      .all<{ state: string; n: number }>()
      .map((r) => [r.state, r.n]),
  );
}

function homeOf(o: DiagnosticsOptions, env: Readonly<Record<string, string | undefined>>): string | null {
  if (o.home) return o.home.root;
  const h = env['AIDEV_HOME']?.trim();
  return h ? path.resolve(h) : null;
}

/** Transcript mọi session (khi người dùng chọn), mỗi lượt một file, đã che. */
function transcriptFiles(services: Pick<KernelServices, 'db'>, home: string, scrub: (s: string) => string): DiagnosticsFile[] {
  const out: DiagnosticsFile[] = [];
  for (const { id } of services.db.prepare('SELECT id FROM sessions ORDER BY id').all<{ id: string }>()) {
    for (const t of listTurnFiles(home, id)) {
      const text = t.file.endsWith('.gz') ? gzTail(t.file, MAX_TRANSCRIPT_BYTES) : readTail(t.file, MAX_TRANSCRIPT_BYTES);
      out.push({ name: `transcripts/${id}/${path.basename(t.file, '.gz')}`, text: scrub(text) });
    }
  }
  return out;
}

/** Nội dung gói chẩn đoán (chưa nén). Mọi file đã qua che secret. */
export function buildDiagnosticsBundle(
  services: Pick<KernelServices, 'db' | 'events' | 'now'>,
  o: DiagnosticsOptions,
  includeTranscripts = false,
): DiagnosticsFile[] {
  const env = o.env ?? process.env;
  const projects = projectRows(services);
  const secrets = collectSecrets({ env, secretEnvKeys: o.secretEnvKeys ?? [], projectRoots: projects.map((p) => p.path) });
  const scrub = makeScrubber(secrets);
  const json = (name: string, v: unknown): DiagnosticsFile => ({ name, text: `${JSON.stringify(scrubJsonWith(v, scrub), null, 2)}\n` });
  const home = homeOf(o, env);
  const files: DiagnosticsFile[] = [
    json('manifest.json', {
      createdAt: new Date(services.now()).toISOString(),
      versions: o.versions ?? {},
      platform: { os: process.platform, release: os.release(), arch: process.arch, node: process.versions.node },
      includeTranscripts,
    }),
    json('settings.json', createSettingsStore(services).get()),
    // Chỉ id / thời điểm — không đường dẫn, không tên.
    json('projects.json', projects.map((p) => ({ id: p.id, createdAt: p.createdAt, removed: p.removed === 1 }))),
    json('sessions.json', sessionCounts(services)),
  ];
  if (home) {
    for (const f of recentLogs(home, o.logDays ?? 7)) files.push({ name: `logs/${path.basename(f)}`, text: scrub(readTail(f, MAX_LOG_BYTES)) });
    if (includeTranscripts) files.push(...transcriptFiles(services, home, scrub));
  }
  return files;
}

export interface DiagnosticsExportResult {
  path: string;
  bytes: number;
}

const notWritable = () => new ApiFailure(apiError('invalid_input', 'Không ghi được vào thư mục đã chọn', { reason: 'target_not_writable' }));

/** Ghi gói thành `targetDir/aidev-diagnostics-<ts>.zip`; thư mục không có / không ghi được → `invalid_input`. */
export function writeDiagnosticsBundle(targetDir: string, files: readonly DiagnosticsFile[], now: number): DiagnosticsExportResult {
  const out = path.join(targetDir, `aidev-diagnostics-${new Date(now).toISOString().replace(/[:.]/g, '-')}.zip`);
  const zip = buildZip(files.map((f) => ({ name: f.name, data: Buffer.from(f.text, 'utf8') })), new Date(now));
  try {
    if (!fs.statSync(targetDir).isDirectory()) throw notWritable();
    fs.writeFileSync(out, zip, { flag: 'wx' });
  } catch {
    throw notWritable();
  }
  return { path: out, bytes: zip.length };
}

/** `diagnostics.export` (01 §11, F12 R12). */
export function exportDiagnostics(
  services: Pick<KernelServices, 'db' | 'events' | 'now'>,
  input: { targetDir: string; includeTranscripts?: boolean | undefined },
  o: DiagnosticsOptions = {},
): DiagnosticsExportResult {
  if (!path.isAbsolute(input.targetDir)) throw notWritable();
  return writeDiagnosticsBundle(input.targetDir, buildDiagnosticsBundle(services, o, input.includeTranscripts === true), services.now());
}

/** Đăng ký `diagnostics.export`. engine-host truyền `home` / `versions` / `secretEnvKeys`; vắng → `AIDEV_HOME` của tiến trình. */
export function registerDiagnosticsHandlers(router: KernelRouter, o: DiagnosticsOptions = {}): void {
  router.handle('diagnostics.export', (input) => exportDiagnostics(router.services, input, o));
}
