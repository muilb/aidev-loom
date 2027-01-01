// Cổng `MemoryTreeReader` (F15 R2, 02 §3.9; T-15-03): `.aidev/memory/**/*.md` ở đúng một commit bằng adapter-git
// (`cat-file --batch`, kiểm mã băm từ commit), không đọc working tree, không fetch.
// Khe memory của snapshot (T-15-09): project + commit cấu hình, `.aidev/memory.yaml` ở commit đó, ba nguồn v1.
// Cổng `ctx.memory` (T-15-10): khối đã chèn lưu ở `<AIDEV_HOME>/sessions/<id>/memory/<stepRunId>.json`.
import fs from 'node:fs';
import path from 'node:path';
import { type GitClient, commitOf, configCommitOf, configFileAt, listPathsAt, pathOidAt, readTreeFiles } from '@aidev/adapter-git';
import type { Db, MemoryGateway, StepGatewayAt } from '@aidev/contracts';
import { configRef } from '@aidev/service-config';
import { MEMORY_CONFIG_FILE, MEMORY_CONFIG_MAX_BYTES, MEMORY_DIR, MEMORY_STORE_LIMITS, type MemoryDeps, type MemorySnapshotDeps, type MemoryTreeReader, type WorktreeMemoryFile, createEpisodeSource, createPersonalSource, createReadMeter, createTeamSource, memorySnapshotSlots } from '@aidev/service-memory';
import type { KernelRuntime } from '@aidev/kernel';
import { createProjectStore } from '@aidev/service-project';
import { memoryTotals } from '@aidev/service-views';
import { createMemoryGateway, createMemoryIndexes, createVerifyMarker, type MemoryBlockStore, type StoredBlock } from '@aidev/service-memory-retrieval';
import { gitVerify } from './memory-verify.ts';
import { gitCoreFileSizes } from './memory-core-files.ts';

/** null = không phải UTF-8 (giải mã lỏng sẽ đổi byte lạ thành U+FFFD mà không ai biết). */
function utf8(data: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    return null;
  }
}

export function gitMemoryTree(git: GitClient): MemoryTreeReader {
  return {
    treeHash: (root, sha) => pathOidAt(git, root, sha, MEMORY_DIR),
    async read(root, sha) {
      // `.aidev/memory` là file thường thì cũng đọc, để thành lỗi định dạng thay vì kho rỗng.
      const only = (p: string) => p.endsWith('.md') || p === MEMORY_DIR;
      const t = await readTreeFiles(git, root, sha, [MEMORY_DIR], { ...MEMORY_STORE_LIMITS, only });
      if ('tooLarge' in t) return t;
      const read = t.files.map((f) => ({ path: f.path, text: utf8(f.data) }));
      return {
        files: read.flatMap(({ path, text }) => (text === null ? [] : [{ path, text }])),
        skipped: [...t.skipped.map((s) => ({ path: s.path, reason: s.kind })), ...read.filter((f) => f.text === null).map((f) => ({ path: f.path, reason: 'not_utf8' as const }))],
      };
    },
  };
}

/** File cấu hình memory ở một commit (`.yaml` hay `.yml`, 02 §3.9), cho snapshot (T-15-09) và `memory.tryRetrieve` (T-15-16). */
async function memoryConfigFile(git: GitClient, root: string, sha: string): ReturnType<MemorySnapshotDeps['configFile']> {
  const max = MEMORY_CONFIG_MAX_BYTES;
  const path = (await configFileAt(git, root, sha, MEMORY_CONFIG_FILE))?.path;
  if (path === undefined) return null;
  const t = await readTreeFiles(git, root, sha, [path], { maxFiles: 1, maxBytes: max, maxFileBytes: max, only: (p) => p === path });
  if ('tooLarge' in t) return { skipped: 'too_large', path };
  const [file] = t.files;
  if (file) {
    const text = utf8(file.data);
    return text === null ? { skipped: 'not_utf8', path } : { text, path };
  }
  const [skip] = t.skipped;
  return skip ? { skipped: skip.kind, path } : null;
}

/** Các cổng git của `registerMemoryHandlers`. Commit cấu hình của project lấy như `projectWorkflowSource` (02 §3.9, lần fetch gần nhất). */
export function gitMemoryPorts(git: GitClient, db: Db, onError?: (err: unknown) => void): Required<Pick<MemoryDeps, 'tree' | 'files' | 'commit' | 'configFile' | 'verify' | 'coreFiles'>> {
  const store = createProjectStore(db);
  return {
    tree: gitMemoryTree(git),
    coreFiles: gitCoreFileSizes(git),
    files: (root, sha) => listPathsAt(git, root, sha),
    configFile: (root, sha) => memoryConfigFile(git, root, sha),
    verify: gitVerify(git, onError),
    async commit(projectId) {
      const row = store.getActive(projectId);
      if (!row) return null;
      const { remote, baseBranch, lastFetchAt } = row.meta;
      return { root: row.path, configSha: await configCommitOf(git, row.path, configRef({ remote, baseBranch, lastFetchAt })), settings: row.meta.settings.memory };
    },
  };
}

/**
 * Cổng của `memorySnapshotSlots` (T-15-09). Commit cấu hình như các khe khác (`configRef`: `configAt` của session, vắng →
 * `origin/<base>` đã fetch / branch base / HEAD). Ghi đè memory của project trên máy (`settings.memory`, F12 R3b) đọc lúc tạo session.
 */
export function memorySnapshotDeps(d: { git: GitClient; db: Db; onError?: ((err: unknown) => void) | undefined }): MemorySnapshotDeps {
  const store = createProjectStore(d.db);
  return {
    async project(id, at) {
      const row = store.getActive(id);
      if (!row) return null;
      const { remote, baseBranch, lastFetchAt } = row.meta;
      const sha = await commitOf(d.git, row.path, configRef({ remote, baseBranch, lastFetchAt, ...(at === undefined ? {} : { configAt: at }) }));
      return sha === null ? null : { root: row.path, configSha: sha, settings: row.meta.settings.memory };
    },
    configFile: (root, sha) => memoryConfigFile(d.git, root, sha),
    sources: { team: createTeamSource({ reader: gitMemoryTree(d.git), onError: d.onError }), episodes: createEpisodeSource({ db: d.db }), personal: createPersonalSource({ db: d.db }) },
    onError: d.onError,
  };
}

/** Phiên bản nguồn + cấu hình memory vào snapshot của mọi session tạo sau (F15 R54, T-15-09); gắn sau các khe đã có. */
export function attachMemorySnapshot(runtime: Pick<KernelRuntime, 'snapshotSlots'>, d: Parameters<typeof memorySnapshotDeps>[0]): void {
  runtime.snapshotSlots = [...(runtime.snapshotSlots ?? []), ...memorySnapshotSlots(memorySnapshotDeps(d))];
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,200}$/;

/** Khối memory đã chèn của từng step run, cạnh transcript của session; ghi file tạm rồi đổi tên. */
export function fileBlockStore(aidevHome: string, onError?: (err: unknown) => void): MemoryBlockStore {
  const file = (sessionId: string, stepRunId: string): string => {
    if (!SAFE_ID.test(sessionId) || !SAFE_ID.test(stepRunId)) throw new Error('memory: id session / step run không hợp lệ');
    return path.join(aidevHome, 'sessions', sessionId, 'memory', `${stepRunId}.json`);
  };
  return {
    read(sessionId, stepRunId) {
      const f = file(sessionId, stepRunId);
      let text: string;
      try {
        text = fs.readFileSync(f, 'utf8');
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') onError?.(err);
        return null;
      }
      try {
        const b = JSON.parse(text) as StoredBlock;
        return typeof b.unitsHash === 'string' && (b.text === null || typeof b.text === 'string') && Array.isArray(b.placed) && Array.isArray(b.cut) ? b : null;
      } catch (err) {
        onError?.(err);
        return null;
      }
    },
    write(sessionId, stepRunId, block) {
      const f = file(sessionId, stepRunId);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      const tmp = `${f}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(block));
      fs.renameSync(tmp, f);
    },
  };
}

/**
 * Memory chỉ là ngữ cảnh thêm: đọc git, DB hay ghi file khối lỗi thì ghi log và bước chạy không memory, như lúc tạo session
 * (`memorySnapshotSlots`), không làm bước fail (T-15-23).
 */
function orNoMemory(gateway: MemoryGateway, at: StepGatewayAt, onError?: (err: unknown) => void): MemoryGateway {
  return {
    async select(req) {
      try {
        return await gateway.select(req);
      } catch (err) {
        onError?.(new Error(`memory: không chọn được memory cho step run ${at.stepRunId}, bước chạy không memory`, { cause: err }));
        return { block: null, blockHash: null };
      }
    },
  };
}

/**
 * File memory mà agent vừa đọc trong worktree (T-15-12), để đếm byte: so bằng đường dẫn thật nên tên 8.3, symlink trong worktree hay
 * chữ hoa / thường trên Windows vẫn ra đúng mục, còn file ngoài worktree thì không. Không đọc được, quá trần của kho → null.
 */
export const worktreeMemoryFile: WorktreeMemoryFile = (cwd, file) => {
  try {
    const real = fs.realpathSync.native(path.resolve(cwd, file));
    const rel = path.relative(fs.realpathSync.native(cwd), real).split(path.sep).join('/');
    if (!rel.startsWith(`${MEMORY_DIR}/`) || !rel.endsWith('.md')) return null;
    const st = fs.statSync(real);
    const text = st.isFile() && st.size <= MEMORY_STORE_LIMITS.maxFileBytes ? utf8(fs.readFileSync(real)) : null;
    return text === null ? null : { path: rel, text };
  } catch {
    return null; // file vừa bị xoá hay đổi tên
  }
};

/**
 * Memory của engine: hai khe snapshot (T-15-09), cổng `ctx.memory` của mọi step run (T-15-10), đo lần agent tự đọc kho và
 * `usage.memory` của session (T-15-12).
 */
export function attachMemory(runtime: Pick<KernelRuntime, 'snapshotSlots' | 'stepGateways' | 'onToolDone' | 'memoryUsage'>, d: Parameters<typeof memorySnapshotDeps>[0] & { aidevHome: string }): void {
  const deps = memorySnapshotDeps(d);
  runtime.snapshotSlots = [...(runtime.snapshotSlots ?? []), ...memorySnapshotSlots(deps)];
  // Nhãn "cần xác minh" (R42, T-15-07) đọc file và diff ở commit base qua git.
  const verify = createVerifyMarker({ files: (root, sha) => listPathsAt(d.git, root, sha), git: gitVerify(d.git, d.onError), onError: d.onError });
  const gateway = createMemoryGateway({ db: d.db, indexes: createMemoryIndexes({ db: d.db, onError: d.onError }), sources: deps.sources, blocks: fileBlockStore(d.aidevHome, d.onError), verify, onError: d.onError });
  const base = runtime.stepGateways.bind(runtime);
  runtime.stepGateways = (at) => ({ ...base(at), memory: orNoMemory(gateway(at), at, d.onError) });
  const meter = createReadMeter({ db: d.db, file: worktreeMemoryFile });
  runtime.onToolDone = (at, call) => meter(at.stepRunId, call);
  runtime.memoryUsage = (sessionId) => memoryTotals(d, { sessionId });
}
