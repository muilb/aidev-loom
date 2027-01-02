// `ctx.checks` thật (T-08-05, F08 R1–R5): `createCheckRunners` của adapters/process (T-08-02) với hook làm sạch cây của
// adapters/git (T-08-04) ghim vào `gitDir` / sparse của worktree đã lưu (`workspace_json`, T-10-08); cache kết quả pass
// trong bộ nhớ engine (R5, plan F08 §3); `prepare` đọc `checks.yaml` ở commit cấu hình của session (02 §3.9).
// Thứ tự lớp: `prepare` (ngoài) → kiểm tin cậy (`session-config.ts`, T-08-12) → cache → runner (làm sạch cây, setup, chạy).
import { createHash } from 'node:crypto';
import path from 'node:path';
import type { GitClient, GitWorkspace } from '@aidev/adapter-git';
import { createCheckRunners, createProcessRunner, lockfileHash, pathKey, writeCheckOutput } from '@aidev/adapter-process';
import {
  type CheckGateway, type CheckPrepared, type CheckRunRequest, type CheckRunResult, type ChecksRunner, type ProcessRunner, type StepGatewayAt,
  type StepGateways, type WorkspaceInfo, WorkspaceInfoSchema, pinConfigSha, planChecks,
} from '@aidev/contracts';
import { type KernelServices, pinOf, type SessionWorktreePort, type StepWaits } from '@aidev/kernel';
import { CHECKS_YAML, type ConfigGitPort, parseChecks } from '@aidev/service-config';
import { createProjectStore } from '@aidev/service-project';
import type { ScopeDiffPort } from '@aidev/steps';
import { exclusiveWaits } from './check-waits.ts';
import type { DecisionsWiring } from './decisions.ts';
import { policyPort } from './policy.ts';
import { openFindings, reviewGateway } from './review-source.ts';
import { scopeDiffPort } from './scope-diff.ts';
import { unsupportedStepGateways } from './step-gateways.ts';

/** Số kết quả pass giữ lại (LRU theo project + HEAD + định nghĩa check). */
export const CHECK_CACHE_MAX = 500;

export interface ChecksWiringDeps {
  services: Pick<KernelServices, 'db'>;
  aidevHome: string;
  config: Pick<ConfigGitPort, 'readDoc'>;
  workspace: Pick<GitWorkspace, 'cleanTree'>;
  worktrees: Pick<SessionWorktreePort, 'readHead'>;
  /** git dùng chung: bước `policy` đọc diff / commit qua đây (ghim `gitDir` của worktree). Vắng → không có cổng policy. */
  git?: GitClient;
  /** Mặc định `createProcessRunner()` (cmd.exe theo ADR-006, Job Object). */
  processRunner?: ProcessRunner;
  cacheMax?: number;
  /** Câu trả lời của Jev ở step run này có dùng được không (`false` → bước duyệt không đọc diff; vắng = coi như có), và có lên thẻ không. */
  jev?: Pick<DecisionsWiring, 'willAnswer' | 'showsHint'>;
  /** Nhật ký của engine; vắng = không ghi. */
  onError?: ((err: unknown) => void) | undefined;
  /** Dòng session (`project_id`, `workspace_json`, `workspace_pin_json`); mặc định đọc bảng `sessions`. Test thay. */
  sessionRow?(sessionId: string): WsRow | undefined;
  /** Thư mục project đang hoạt động; mặc định `service-project`. Test thay. */
  projectPath?(projectId: string): string | undefined;
}

export interface ChecksWiring {
  /** Gateway gốc của step run (`checks` thật), truyền cho `sessionConfigWiring` để bọc kiểm tin cậy. */
  base(at: StepGatewayAt): StepGateways;
  /** Gắn `prepare` vào `ctx.checks` đã bọc tin cậy (lớp ngoài cùng); `stepWaits` = session đang chờ khoá `exclusive` nào (F08 R2b, T-08-17). */
  withPrepare<T extends { stepGateways(at: StepGatewayAt): StepGateways }>(sc: T): T & { stepWaits: StepWaits };
  /**
   * Runner cho worktree tạm của Self-test (F08 R7, T-08-09): cùng khoá `exclusive` với check của session, hook làm sạch
   * cây ghim `gitDir` của worktree tạm; không dùng cache kết quả pass. `release` bỏ ghim khi gỡ worktree.
   */
  selfTest(dir: string, pin: { path: string; gitDir: string }): { runner: ChecksRunner; release(): void };
  /** Làm sạch cây của session như trước khi chạy check, chừa `cache_dirs` (F08 R1); không làm sạch được → ném lỗi. */
  cleanSession(sessionId: string, signal: AbortSignal): Promise<void>;
}

interface CacheEntry {
  lock: string;
  result: CheckRunResult;
  /** Thời điểm lần chạy gốc xong (ms). */
  at: number;
}

interface WsRow {
  projectId: string | null;
  ws: string | null;
  workspacePinJson: string | null;
}

interface SessionWs {
  projectId: string | null;
  info: WorkspaceInfo | null;
  /** Commit cấu hình của session (02 §3.9). */
  configSha: string;
}

/** Định nghĩa check + `cache_dirs` + `shared_cache` (R5: "cùng định nghĩa check"). */
function defHash(req: CheckRunRequest): string {
  const { name, run, setup, timeoutSec, retryOnFlaky } = req.def;
  const shared = Object.entries(req.sharedCache).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return createHash('sha256').update(JSON.stringify([name, run, setup ?? null, timeoutSec, retryOnFlaky, [...req.cacheDirs], shared])).digest('hex');
}

/** `workspace_json` đọc được → thông tin worktree; không có / hỏng → null (không chạy check). */
function sessionWs(row: WsRow | undefined): SessionWs {
  const none = { projectId: row?.projectId ?? null, info: null, configSha: '' };
  if (!row?.ws) return none;
  try {
    const info = WorkspaceInfoSchema.parse(JSON.parse(row.ws));
    const pin = pinOf(row);
    return { projectId: row.projectId, info, configSha: pin ? pinConfigSha(pin) : info.baseSha };
  } catch {
    return none;
  }
}

/** `checks.yaml` ở commit cấu hình `configSha` (02 §3.9) → định nghĩa của các tên trong `with.checks`, đúng thứ tự. */
async function prepareChecks(config: ChecksWiringDeps['config'], root: string, configSha: string, names: readonly string[]): Promise<CheckPrepared> {
  const read = parseChecks(await config.readDoc(root, configSha, CHECKS_YAML));
  if (!read.file) return { ok: false, message: `${read.path} ở commit cấu hình ${configSha.slice(0, 12)}: ${read.message ?? read.problem ?? ''}` };
  return planChecks(read.file, names, read.path);
}

/** `cache_dirs` khai ở commit cấu hình; project không có `checks.yaml` đọc được → không chừa gì. */
const cacheDirsAt = async (config: ChecksWiringDeps['config'], root: string, configSha: string): Promise<readonly string[]> =>
  parseChecks(await config.readDoc(root, configSha, CHECKS_YAML)).file?.cache_dirs ?? [];

/**
 * Log của lần dùng cache (R5) ghi vào thư mục của session hiện tại: không trỏ `outputPath` về log của lần chạy gốc (có
 * thể thuộc session khác cùng project), không chép log đó; chỉ ghi commit, hash lockfile, thời điểm và tóm tắt đã trả.
 */
function cachedLog(dir: string, head: string, hit: CacheEntry): string {
  const lines = [
    '# cache: dùng lại kết quả pass của một lần chạy trước (F08 R5), không chạy lại lệnh',
    `# commit ${head}, hash lockfile ${hit.lock.slice(0, 12) || '-'}, lần chạy gốc lúc ${new Date(hit.at).toISOString()}`,
    `# summary: ${hit.result.summary ?? '-'}`,
  ];
  return writeCheckOutput(dir, hit.result.name, `${lines.join('\n')}\n`);
}

function treeCleaner(workspace: ChecksWiringDeps['workspace']) {
  /** Worktree (pathKey) → thông tin đã lưu lúc tạo: hook làm sạch cây ghim `gitDir` / sparse theo đây. */
  const pins = new Map<string, Pick<WorkspaceInfo, 'gitDir' | 'sparse'>>();
  const cleanTree = (r: { worktree: string; keepDirs: readonly string[]; signal?: AbortSignal | undefined }): Promise<void> => {
    const pin = pins.get(pathKey(r.worktree));
    // Không có `gitDir` → adapters/git từ chối (không tin file `.git` trong cây).
    return workspace.cleanTree({
      worktree: r.worktree, keepDirs: r.keepDirs,
      ...(pin?.gitDir ? { gitDir: pin.gitDir } : {}), ...(pin?.sparse ? { sparse: pin.sparse } : {}), ...(r.signal ? { signal: r.signal } : {}),
    });
  };
  return { pins, cleanTree };
}

export function checksWiring(d: ChecksWiringDeps): ChecksWiring {
  const store = createProjectStore(d.services.db as Parameters<typeof createProjectStore>[0]);
  const projectPath = d.projectPath ?? ((id: string) => store.getActive(id)?.path);
  const sessionRow =
    d.sessionRow ??
    ((id: string) =>
      d.services.db.prepare('SELECT project_id AS projectId, workspace_json AS ws, workspace_pin_json AS workspacePinJson FROM sessions WHERE id = ?').get<WsRow>(id));
  const { pins, cleanTree } = treeCleaner(d.workspace);
  const { locks, waits } = exclusiveWaits((seq) => d.services.db.prepare('SELECT id FROM sessions WHERE seq = ?').get<{ id: string }>(seq)?.id);
  const runners = createCheckRunners({ aidevHome: d.aidevHome, processRunner: d.processRunner ?? createProcessRunner(), cleanTree, locks });
  /** `project \0 HEAD \0 hash định nghĩa` → kết quả pass + hash lockfile lúc đó (R5). */
  const cache = new Map<string, CacheEntry>();
  const readSession = (sessionId: string): SessionWs => sessionWs(sessionRow(sessionId));

  async function run(info: WorkspaceInfo | null, dir: string, runner: ChecksRunner, req: CheckRunRequest, signal?: AbortSignal): Promise<CheckRunResult> {
    if (!info) throw new Error('ctx.checks: session không có worktree');
    if (pathKey(req.worktree) !== pathKey(info.path)) throw new Error('ctx.checks: chỉ chạy check trong worktree của session');
    const head = info.gitDir ? await d.worktrees.readHead({ path: info.path, gitDir: info.gitDir }) : null;
    const key = head ? `${req.projectId}\0${head}\0${defHash(req)}` : null;
    const hit = key ? cache.get(key) : undefined;
    if (head && key && hit) {
      // Cây vẫn phải sạch (R1, INV-07) trước khi dùng lại kết quả; hash lockfile đọc sau khi làm sạch.
      await cleanTree({ worktree: req.worktree, keepDirs: req.cacheDirs, signal });
      if (lockfileHash(req.worktree) === hit.lock) {
        cache.delete(key);
        cache.set(key, hit);
        return { ...hit.result, cached: true, durationMs: 0, outputPath: cachedLog(dir, head, hit) };
      }
    }
    const r = await runner.run(req, signal);
    if (key && r.status === 'passed' && !r.cached) {
      cache.delete(key);
      cache.set(key, { lock: lockfileHash(req.worktree), result: r, at: Date.now() });
      if (cache.size > (d.cacheMax ?? CHECK_CACHE_MAX)) cache.delete(cache.keys().next().value as string);
    }
    return r;
  }

  async function prepare(sessionId: string, names: readonly string[]): Promise<CheckPrepared> {
    const s = readSession(sessionId);
    if (!s.info || s.projectId === null) return { ok: false, message: 'Session không có worktree' };
    const root = projectPath(s.projectId);
    return root === undefined ? { ok: false, message: 'Không có project của session' } : prepareChecks(d.config, root, s.configSha, names);
  }

  async function cleanSession(sessionId: string, signal: AbortSignal): Promise<void> {
    const { info, projectId, configSha } = readSession(sessionId);
    const root = projectId === null ? undefined : projectPath(projectId);
    if (!info || root === undefined) throw new Error('Session không có worktree');
    pins.set(pathKey(info.path), info);
    await cleanTree({ worktree: info.path, keepDirs: await cacheDirsAt(d.config, root, configSha), signal });
  }

  return {
    cleanSession,
    base(at) {
      const { info } = readSession(at.sessionId);
      if (info) pins.set(pathKey(info.path), info);
      const dir = path.join(d.aidevHome, 'sessions', at.sessionId, 'artifacts', 'checks');
      const runner = runners.at(dir);
      const checks: ChecksRunner = { run: (req, signal) => run(info, dir, runner, req, signal as AbortSignal | undefined) };
      return { ...unsupportedStepGateways(at), checks };
    },
    selfTest: (dir, pin) => (pins.set(pathKey(pin.path), { gitDir: pin.gitDir }), { runner: runners.at(dir), release: () => void pins.delete(pathKey(pin.path)) }),
    withPrepare(sc) {
      return {
        ...sc, stepWaits: waits,
        stepGateways(at: StepGatewayAt): StepGateways {
          const g = sc.stepGateways(at);
          const inner = g.checks as ChecksRunner;
          const checks: CheckGateway & { scopeDiff?: ScopeDiffPort } = {
            run: (req, signal) => inner.run(req, signal), prepare: (names) => prepare(at.sessionId, names),
            ...(d.git ? { policy: policyPort(d.services.db, d.git, at.sessionId), scopeDiff: scopeDiffPort(d.services.db, d.git, at.sessionId, { onError: d.onError, willAnswer: () => d.jev?.willAnswer(at) ?? true, showsHint: () => d.jev?.showsHint(at) ?? false }) } : {}), // T-08-08, T-14-10
          };
          return { ...g, checks, review: d.git ? reviewGateway(d.services.db, d.git, at) : { ...g.review, open: openFindings(d.services.db, at) } }; // T-07-09
        },
      };
    },
  };
}
