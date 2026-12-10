// kernel/diagnostics — gói chẩn đoán (F12 R12, 01 §11; INV-12): log kỹ thuật + phiên bản + cấu hình, đã che secret.
// Không gồm mã nguồn, transcript, nội dung DB / event (01 §11: "trừ khi người dùng chọn" — Phase 1 không có lựa chọn đó).
// Chưa có endpoint trong contracts (`diagnostics.export`) → chỉ export hàm; engine-host / desktop gọi trực tiếp khi có.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ApiFailure, REDACTED, apiError, redactSecrets } from '@aidev/contracts';
import type { KernelRouter, KernelServices } from '../services.ts';
import { createSettingsStore } from '../settings/index.ts';

/** Thư mục `<AIDEV_HOME>` (01 §5.1). Luồng A thêm `KernelServices.home`; tới lúc đó truyền qua tham số. */
export interface DiagnosticsHome {
  /** `<AIDEV_HOME>`; log ở `logs/engine-YYYYMMDD.log`. */
  root: string;
}

export interface DiagnosticsOptions {
  home: DiagnosticsHome;
  /** Phiên bản app / engine / SDK… do engine-host điền. */
  versions: Readonly<Record<string, string>>;
  /** Số ngày log gần nhất đưa vào gói (mặc định 7). */
  logDays?: number;
  /** Tên biến env chứa khoá (provider `envKeys`): giá trị của chúng bị gỡ khỏi mọi text. */
  secretEnvKeys?: readonly string[];
  env?: Readonly<Record<string, string | undefined>>;
}

export interface DiagnosticsFile {
  /** Đường dẫn tương đối trong gói, dấu `/`. */
  name: string;
  text: string;
}

const LOG_RE = /^engine-\d{8}\.log$/;
const MAX_LOG_BYTES = 5 * 1024 * 1024;
const SECRET_KEY_RE = /(?:api[_-]?key|token|secret|password|passwd|credential|authorization|cookie)/i;

/** Che secret trong text: mẫu chung (02 §5) + giá trị thật của biến env chứa khoá (nếu đủ dài để không che nhầm). */
export function scrubText(text: string, secretValues: readonly string[]): string {
  let out = redactSecrets(text);
  for (const v of secretValues) if (v.length >= 8) out = out.split(v).join(REDACTED);
  return out;
}

/** Che sâu một giá trị JSON: khoá có tên giống secret mang chuỗi → `[REDACTED]`; chuỗi qua `scrubText`. */
export function scrubJson(value: unknown, secretValues: readonly string[]): unknown {
  if (typeof value === 'string') return scrubText(value, secretValues);
  if (Array.isArray(value)) return value.map((v) => scrubJson(v, secretValues));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, SECRET_KEY_RE.test(k) && typeof v === 'string' ? REDACTED : scrubJson(v, secretValues)]),
    );
  }
  return value;
}

function recentLogs(root: string, days: number): string[] {
  const dir = path.join(root, 'logs');
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((n) => LOG_RE.test(n));
  } catch {
    return [];
  }
  return names.sort().slice(-days).map((n) => path.join(dir, n));
}

function readTail(file: string): string {
  const size = fs.statSync(file).size;
  if (size <= MAX_LOG_BYTES) return fs.readFileSync(file, 'utf8');
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(MAX_LOG_BYTES);
    fs.readSync(fd, buf, 0, MAX_LOG_BYTES, size - MAX_LOG_BYTES);
    const text = buf.toString('utf8');
    return text.slice(text.indexOf('\n') + 1); // bỏ dòng cắt dở
  } finally {
    fs.closeSync(fd);
  }
}

function projectsSummary(services: Pick<KernelServices, 'db'>) {
  return services.db
    .prepare("SELECT id, created_at AS createdAt, json_extract(settings_json, '$.removedAt') IS NOT NULL AS removed FROM projects ORDER BY created_at")
    .all<{ id: string; createdAt: number; removed: number }>()
    .map((r) => ({ id: r.id, createdAt: r.createdAt, removed: r.removed === 1 }));
}

function sessionCounts(services: Pick<KernelServices, 'db'>) {
  return Object.fromEntries(
    services.db
      .prepare('SELECT state, COUNT(*) AS n FROM sessions GROUP BY state ORDER BY state')
      .all<{ state: string; n: number }>()
      .map((r) => [r.state, r.n]),
  );
}

/** Nội dung gói chẩn đoán (chưa nén). Mọi file đã qua che secret. */
export function buildDiagnosticsBundle(services: Pick<KernelServices, 'db' | 'events' | 'now'>, o: DiagnosticsOptions): DiagnosticsFile[] {
  const env = o.env ?? process.env;
  const secrets = (o.secretEnvKeys ?? []).map((k) => env[k]).filter((v): v is string => typeof v === 'string');
  const json = (name: string, v: unknown): DiagnosticsFile => ({ name, text: `${JSON.stringify(scrubJson(v, secrets), null, 2)}\n` });
  const files: DiagnosticsFile[] = [
    json('manifest.json', {
      createdAt: new Date(services.now()).toISOString(),
      versions: o.versions,
      platform: { os: process.platform, release: os.release(), arch: process.arch, node: process.versions.node },
    }),
    json('settings.json', createSettingsStore(services).get()),
    json('projects.json', projectsSummary(services)),
    json('sessions.json', sessionCounts(services)),
  ];
  for (const f of recentLogs(o.home.root, o.logDays ?? 7)) {
    files.push({ name: `logs/${path.basename(f)}`, text: scrubText(readTail(f), secrets) });
  }
  return files;
}

/** Kết quả khớp contract dự kiến `diagnostics.export({targetDir, includeTranscripts?}) → {path, bytes}` (chờ Owner chốt). */
export interface DiagnosticsExportResult {
  path: string;
  bytes: number;
}

/** Ghi gói ra thư mục mới `targetDir/aidev-diagnostics-<ts>/`; trả đường dẫn + tổng số byte đã ghi. */
export function writeDiagnosticsBundle(targetDir: string, files: readonly DiagnosticsFile[], now: number): DiagnosticsExportResult {
  const out = path.join(targetDir, `aidev-diagnostics-${new Date(now).toISOString().replace(/[:.]/g, '-')}`);
  let bytes = 0;
  for (const f of files) {
    const p = path.join(out, ...f.name.split('/'));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const buf = Buffer.from(f.text, 'utf8');
    fs.writeFileSync(p, buf);
    bytes += buf.length;
  }
  return { path: out, bytes };
}

/**
 * Xuất gói chẩn đoán theo chữ ký dự kiến của `diagnostics.export`. `includeTranscripts` (01 §11 "trừ khi người dùng chọn")
 * chưa hỗ trợ ở Phase 1: `true` → `unsupported`.
 */
export function exportDiagnostics(
  services: Pick<KernelServices, 'db' | 'events' | 'now'>,
  input: { targetDir: string; includeTranscripts?: boolean | undefined },
  o: DiagnosticsOptions,
): DiagnosticsExportResult {
  if (input.includeTranscripts === true) {
    throw new ApiFailure(apiError('unsupported', 'Chưa hỗ trợ kèm transcript trong gói chẩn đoán', { reason: 'transcripts_not_supported' }));
  }
  return writeDiagnosticsBundle(input.targetDir, buildDiagnosticsBundle(services, o), services.now());
}

/** Chưa có endpoint trong contracts → không đăng ký handler nào (giữ chữ ký cho engine-host). */
export function registerDiagnosticsHandlers(_router: KernelRouter): void {}
