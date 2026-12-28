// Command `memory.eval.run` (F15 R13, R50, R51 phần truy xuất; AC-15-31; T-15-15): chạy từng chiến lược trên dataset của project, không
// gọi mạng, không gọi Jev, ghi `memory_eval_runs`. Owner chốt 2026-12-24: phần chạy eval nằm ở engine-host, không trong `service-memory`;
// mỗi dòng dataset đi qua đúng handler `memory.tryRetrieve` mà gói memory đăng ký (cùng index, cùng cấu hình project, cùng cách đóng khối
// như lúc chạy thật), không gọi phần trong của gói.
// Dataset: `.aidev/evals/memory/*.jsonl` ở commit cấu hình (cả nhóm dùng chung, qua review), cộng file cùng thư mục chỉ có trên máy
// (chưa commit, tên chưa có ở commit đó). File ở commit thắng file trên máy cùng tên.
import fs from 'node:fs';
import path from 'node:path';
import { type GitClient, readTreeFiles } from '@aidev/adapter-git';
import type { ApiParsedInput, Db, MemoryEvalRow, MemoryLevel } from '@aidev/contracts';
import { type ApiHandler, type KernelRouter, newId } from '@aidev/kernel';
import { type ConfigCommit, type MemoryDeps, registerMemoryHandlers } from '@aidev/service-memory';
import { clip, fail } from '@aidev/service-memory-retrieval';
import { type DatasetFile, EVAL_LIMITS, evalMetrics, parseDataset, type RowResult } from './memory-eval-metrics.ts';

export const MEMORY_EVAL_DIR = '.aidev/evals/memory';
const IN_DIR = /^\.aidev\/evals\/memory\/[^/]+\.jsonl$/u;
/** Trần của `memory.tryRetrieve` (contracts): yêu cầu 10 000 ký tự, 200 file. */
const TRY_MAX = { request: 10_000, files: 200 } as const;

const tooLarge = () => fail('invalid_input', 'dataset_too_large', `Dataset quá ${EVAL_LIMITS.maxFiles} file hoặc ${EVAL_LIMITS.maxBytes} byte`);

function utf8(file: string, data: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    throw fail('invalid_input', 'dataset_invalid', `${file}: không phải UTF-8`);
  }
}

async function committedFiles(git: GitClient, root: string, sha: string): Promise<DatasetFile[]> {
  const max = EVAL_LIMITS.maxBytes;
  const t = await readTreeFiles(git, root, sha, [MEMORY_EVAL_DIR], { maxFiles: EVAL_LIMITS.maxFiles, maxBytes: max, maxFileBytes: max, only: (p) => IN_DIR.test(p) });
  if ('tooLarge' in t) throw tooLarge();
  if (t.skipped.some((s) => s.kind === 'too_large' && IN_DIR.test(s.path))) throw tooLarge();
  return t.files.map((f) => ({ path: f.path, text: utf8(f.path, f.data) }));
}

const lstat = (p: string): fs.Stats | null => {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
};

/**
 * File `.jsonl` chỉ có trên máy, ngay dưới thư mục dataset của working tree. Không theo symlink (cả thư mục trên đường đi), để dataset
 * không đọc được file ngoài repo. So tên không phân biệt hoa thường như trên Windows.
 */
function localFiles(root: string, committed: readonly DatasetFile[]): DatasetFile[] {
  let dir = root;
  for (const part of MEMORY_EVAL_DIR.split('/')) {
    dir = path.join(dir, part);
    if (!lstat(dir)?.isDirectory()) return [];
  }
  const taken = new Set(committed.map((f) => f.path.toLowerCase()));
  const out: DatasetFile[] = [];
  for (const name of fs.readdirSync(dir).sort()) {
    const rel = `${MEMORY_EVAL_DIR}/${name}`;
    if (!IN_DIR.test(rel) || taken.has(rel.toLowerCase())) continue;
    const st = lstat(path.join(dir, name));
    if (!st?.isFile()) continue;
    if (st.size > EVAL_LIMITS.maxBytes) throw tooLarge();
    out.push({ path: rel, text: utf8(rel, fs.readFileSync(path.join(dir, name))) });
  }
  return out;
}

export async function datasetFiles(git: GitClient, root: string, sha: string): Promise<DatasetFile[]> {
  const committed = await committedFiles(git, root, sha);
  const all = [...committed, ...localFiles(root, committed)];
  if (all.length > EVAL_LIMITS.maxFiles || all.reduce((n, f) => n + Buffer.byteLength(f.text), 0) > EVAL_LIMITS.maxBytes) throw tooLarge();
  if (all.length === 0) throw fail('not_found', 'dataset_not_found', `Không có dataset ${MEMORY_EVAL_DIR}/*.jsonl ở commit cấu hình hay trên máy`);
  return all;
}

/**
 * Đầu vào `memory.tryRetrieve` của một dòng. `findings` (chữ) nối vào yêu cầu: `score@1` tìm chữ trên yêu cầu + tiêu đề finding như
 * lúc chạy thật. Quá trần của query thì cắt (yêu cầu 10 000 ký tự, 200 file đầu).
 */
export function retrieveInput(projectId: string, row: MemoryEvalRow, strategies: ApiParsedInput<'memory.tryRetrieve'>['strategies'], level: MemoryLevel | undefined): ApiParsedInput<'memory.tryRetrieve'> {
  const request = clip([row.request, ...(row.findings ?? [])].join('\n'), TRY_MAX.request);
  return { projectId, request, files: row.files.slice(0, TRY_MAX.files), ...(strategies ? { strategies } : {}), ...(level ? { level } : {}) };
}

export interface MemoryEvalDeps {
  /** Handler `memory.tryRetrieve` của gói memory; vắng = engine chưa nối memory. */
  tryRetrieve: ApiHandler<'memory.tryRetrieve'> | undefined;
  commit: ConfigCommit | undefined;
  git: GitClient | undefined;
  db: Db;
  now?: () => number;
}

export function memoryEvalHandler(d: MemoryEvalDeps): ApiHandler<'memory.eval.run'> {
  return async (input, ctx) => {
    const { tryRetrieve, commit, git } = d;
    if (!tryRetrieve || !commit || !git) throw fail('unsupported', 'not_configured', 'Engine chưa nối git cho memory');
    const at = await commit(input.projectId);
    if (at === null) throw fail('not_found', 'project_not_found', 'Không có project');
    if (at.configSha === null) throw fail('not_found', 'config_commit_not_found', 'Không có commit cấu hình của project ở máy này');
    const { rows, hash } = parseDataset(await datasetFiles(git, at.root, at.configSha));
    const strategies = [...new Set(input.strategies)];
    const levels: (MemoryLevel | undefined)[] = input.levels ? [...new Set(input.levels)] : [undefined];
    const results: RowResult[][] = [];
    for (const row of rows) {
      const out: RowResult[] = [];
      for (const level of levels) {
        const r = await tryRetrieve(retrieveInput(input.projectId, row, strategies, level), ctx);
        for (const s of r.results) out.push({ strategy: s.strategy, level: r.level, selected: s.items.filter((i) => !i.cut).map((i) => i.unitId), tokensEst: s.tokensEst });
      }
      results.push(out);
    }
    const metrics = evalMetrics(rows, results);
    const now = (d.now ?? Date.now)();
    const runId = newId(now);
    d.db.prepare('INSERT INTO memory_eval_runs (id, project_id, strategies_json, dataset_hash, metrics_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(runId, input.projectId, JSON.stringify(strategies), hash, JSON.stringify(metrics), now);
    return { runId, datasetHash: hash, rows: rows.length, metrics };
  };
}

/** Handler của `service-memory` + `memory.eval.run`; lấy handler `memory.tryRetrieve` lúc gói đăng ký, không đổi gì của gói. */
export function registerMemoryWithEval(router: KernelRouter, deps: MemoryDeps, git: GitClient | undefined): void {
  let tryRetrieve: ApiHandler<'memory.tryRetrieve'> | undefined;
  const watch: KernelRouter = {
    services: router.services,
    publish: (topic, events) => router.publish(topic, events),
    handle(name, handler) {
      if (name === 'memory.tryRetrieve') tryRetrieve = handler as unknown as ApiHandler<'memory.tryRetrieve'>;
      router.handle(name, handler);
    },
  };
  registerMemoryHandlers(watch, deps);
  router.handle('memory.eval.run', memoryEvalHandler({ tryRetrieve, commit: deps.commit, git, db: router.services.db, ...(deps.now ? { now: deps.now } : {}) }));
}
