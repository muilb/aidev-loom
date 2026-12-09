// Spike S5 — chạy kịch bản cho từng driver, gom số đo + cảnh báo runtime. Dùng chung cho Node thuần và utilityProcess.
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { runBench, type BenchResult } from './bench.ts';
import { loadDriver, type DriverName } from './driver.ts';

export interface SuiteOptions {
  rows: number;
  txCount: number;
  drivers: DriverName[];
  /** Số lượt chạy (lấy trung vị). */
  repeat: number;
  /** Thư mục gốc; mặc định là thư mục tạm có khoảng trắng + Unicode (NFR-08). */
  baseDir?: string;
  label: string;
}

export interface DriverReport {
  driver: DriverName;
  loadMs: number;
  ok: boolean;
  error?: string;
  result?: BenchResult;
}

export interface SuiteReport {
  label: string;
  runtime: { node: string; electron: string | null; modules: string; napi: string | null; processType: string | null };
  rows: number;
  txCount: number;
  repeat: number;
  warnings: string[];
  medians: Record<string, Record<string, number>>;
  drivers: DriverReport[];
}

export const DEFAULT_BASE = path.join(os.tmpdir(), 'aidev s5 thử nghiệm 日本語');

const MEDIAN_KEYS = [
  'openColdMs', 'openWarmMs', 'txAvgMsNormal', 'txAvgMsFull', 'bulkInsertMs', 'bulkInsertRowsPerSec', 'fullScanMs', 'pagedReadMs',
] as const;

/** Trung vị các số đo chính qua nhiều lần chạy, theo driver. */
export function medians(reports: readonly DriverReport[]): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const name of new Set(reports.map((r) => r.driver))) {
    const runs = reports.filter((r) => r.driver === name && r.result).map((r) => r.result as BenchResult);
    const pick = (f: (b: BenchResult) => number): number => {
      const xs = runs.map(f).sort((a, b) => a - b);
      return xs[Math.floor(xs.length / 2)] ?? Number.NaN;
    };
    const m: Record<string, number> = {};
    for (const k of MEDIAN_KEYS) m[k] = pick((b) => b[k]);
    m['ftsInsertMs'] = pick((b) => b.fts.insertMs);
    m['ftsQueryAvgMs'] = pick((b) => b.fts.queryAvgMs);
    out[name] = m;
  }
  return out;
}

async function runOne(name: DriverName, opts: SuiteOptions): Promise<DriverReport> {
  const t0 = performance.now();
  try {
    const driver = await loadDriver(name);
    const loadMs = Math.round((performance.now() - t0) * 1000) / 1000;
    const dir = path.join(opts.baseDir ?? DEFAULT_BASE, opts.label, name.replace(':', '-'));
    const result = runBench(driver, { dir, rows: opts.rows, txCount: opts.txCount });
    return { driver: name, loadMs, ok: true, result };
  } catch (e) {
    return { driver: name, loadMs: performance.now() - t0, ok: false, error: e instanceof Error ? (e.stack ?? e.message) : String(e) };
  }
}

export async function runSuite(opts: SuiteOptions): Promise<SuiteReport> {
  const warnings: string[] = [];
  const onWarning = (w: Error): void => void warnings.push(`${w.name}: ${w.message}`);
  process.on('warning', onWarning);
  const drivers: DriverReport[] = [];
  for (let i = 0; i < opts.repeat; i++) {
    // Đảo thứ tự driver mỗi lượt để giảm thiên lệch do cache đĩa / JIT.
    const order = i % 2 === 0 ? opts.drivers : [...opts.drivers].reverse();
    for (const name of order) drivers.push(await runOne(name, opts));
  }
  // Cảnh báo được phát qua process.nextTick → chờ một vòng trước khi gỡ listener.
  await new Promise((r) => setTimeout(r, 0));
  process.off('warning', onWarning);
  const versions = process.versions as NodeJS.ProcessVersions & { electron?: string };
  return {
    label: opts.label,
    runtime: {
      node: versions.node,
      electron: versions.electron ?? null,
      modules: versions.modules,
      napi: versions.napi ?? null,
      processType: (process as NodeJS.Process & { type?: string }).type ?? null,
    },
    rows: opts.rows,
    txCount: opts.txCount,
    repeat: opts.repeat,
    warnings,
    medians: medians(drivers),
    drivers,
  };
}

export function parseArgs(argv: readonly string[]): Pick<SuiteOptions, 'rows' | 'txCount' | 'drivers' | 'repeat'> {
  const get = (k: string): string | undefined => {
    const i = argv.indexOf(`--${k}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const drivers = (get('drivers') ?? 'better-sqlite3,node:sqlite').split(',') as DriverName[];
  return { rows: Number(get('rows') ?? 100_000), txCount: Number(get('tx') ?? 2_000), drivers, repeat: Number(get('repeat') ?? 1) };
}
