// `project.update / remove`, `projects.list`, `projects.health` (F12 R3, R4, R22; F01 R3b).
import type { ApiOutput, Project, ProjectSettingsPatch } from '@aidev/contracts';
import { type KernelServices, redactDeep } from '@aidev/kernel';
import { projectFail } from './register.ts';
import { type ConfigGitPort, type ConfigHealth, configHealthOf, isBranchName, readTeamConstraints } from '@aidev/service-config';
import { originAsk } from './origin-ask.ts';
import { withOriginCheck } from './origin-check.ts';
import { redactRemote } from './remote.ts';
import type { RepoInspector } from './repo-port.ts';
import { patchProjectSettings, settingsChangeEvents } from './settings.ts';
import { healthOf, isUsable, type ProjectRow, type ProjectStore, teamRefOf, toProject, trustOf, withBaseBranch } from './store.ts';
import { type TeamLock, assertTeamAllows } from './team-lock.ts';

/** Số session đang chạy / chờ người của từng project (badge R22). Session lưu trữ không tính. */
const COUNTS_SQL = `SELECT project_id AS projectId,
  SUM(CASE WHEN state = 'running' THEN 1 ELSE 0 END) AS running,
  SUM(CASE WHEN state = 'waiting' THEN 1 ELSE 0 END) AS waiting
FROM sessions WHERE project_id IS NOT NULL AND archived = 0 GROUP BY project_id`;

export function requireActive(store: ProjectStore, projectId: string): ProjectRow {
  const row = store.getActive(projectId);
  if (!row) throw projectFail('not_found', 'Không có project', { reason: 'project_not_found' });
  return row;
}

const listable = (store: ProjectStore): ProjectRow[] => store.active().filter(isUsable).slice(0, 500);

export function listProjects(services: Pick<KernelServices, 'db'>, store: ProjectStore): ApiOutput<'projects.list'> {
  const counts = new Map<string, { running: number; waiting: number }>();
  for (const c of services.db.prepare(COUNTS_SQL).all<{ projectId: string; running: number; waiting: number }>()) {
    counts.set(c.projectId, { running: Number(c.running), waiting: Number(c.waiting) });
  }
  return {
    items: listable(store).map((row) => ({ project: toProject(row), ...(counts.get(row.id) ?? { running: 0, waiting: 0 }) })),
  };
}

/**
 * Tên base phải là tên branch (`git check-ref-format --branch`): `main~1`, `main^`, `main@{1}`, `a..b`, `-x` là biểu thức
 * hay tuỳ chọn git, đọc ra commit khác (commit cha có thể chưa có ràng buộc nhóm → nới được cài đặt bị khoá; review #261).
 * Kiểm trước mọi lần đọc git, không ghi gì.
 */
export function assertBaseBranch(baseBranch: string | undefined): void {
  if (baseBranch === undefined || isBranchName(baseBranch)) return;
  throw projectFail('invalid_input', 'Tên branch base không hợp lệ', {
    reason: 'invalid_branch_name',
    fieldErrors: { baseBranch: 'invalid_branch_name' },
  });
}

export function updateProject(
  services: Pick<KernelServices, 'events'>,
  store: ProjectStore,
  input: { projectId: string; name?: string | undefined; baseBranch?: string | undefined; settings?: ProjectSettingsPatch | undefined },
  /** Ràng buộc nhóm đã đọc (F12 R2c); vắng = chưa nối đọc `.aidev/` → không khoá. */
  team?: TeamLock,
): Project {
  const row = requireActive(store, input.projectId);
  assertBaseBranch(input.baseBranch);
  const changes: Record<string, { before: string | null; after: string }> = {};
  if (input.name !== undefined && input.name !== row.name) changes.name = { before: row.name, after: input.name };
  if (input.baseBranch !== undefined && input.baseBranch !== row.meta.baseBranch) {
    changes.baseBranch = { before: row.meta.baseBranch, after: input.baseBranch };
  }
  // Cấu hình Phase 2 (T-12-14): merge-patch, sai → lỗi tại trường, không ghi gì.
  const settings = input.settings === undefined ? row.meta.settings : patchProjectSettings(row.meta.settings, input.settings);
  if (team) assertTeamAllows(row.meta.settings, settings, team);
  const settingsEvents = settingsChangeEvents(row.id, row.meta.settings, settings);
  const next: ProjectRow = {
    ...row,
    name: input.name ?? row.name,
    meta: { ...withBaseBranch(row.meta, input.baseBranch), settings },
  };
  // Giữ branch đang dùng (T-12-69) chỉ tắt lời nhắc: vẫn ghi, nhưng không có gì để đưa vào Audit.
  const decided = next.meta.suggestedBase !== row.meta.suggestedBase || next.meta.baseUnconfirmed !== row.meta.baseUnconfirmed;
  if (Object.keys(changes).length === 0 && settingsEvents.length === 0 && !decided) return toProject(row);
  services.events.transact((emit) => {
    store.save(next);
    if (Object.keys(changes).length) emit({ type: 'project_updated', actor: 'user', payload: { projectId: row.id, changes: redactDeep(changes) } });
    for (const e of settingsEvents) emit(e);
  });
  return toProject(next);
}

/** Chỉ gỡ khỏi app (F12 R4): giữ dòng để session cũ vẫn xem được; không đụng repo / worktree. */
export function removeProject(services: Pick<KernelServices, 'events' | 'now'>, store: ProjectStore, projectId: string): void {
  const row = requireActive(store, projectId);
  services.events.transact((emit) => {
    store.save({ ...row, meta: { ...row.meta, removedAt: services.now() } });
    emit({ type: 'project_removed', actor: 'user', payload: redactDeep({ projectId: row.id, name: row.name, path: row.path }) });
  });
}

/** Đọc lại danh tính (cổng repo); repo không đọc được (đã xoá / di chuyển) → giữ giá trị cũ. */
export async function freshIdentity(repo: Pick<RepoInspector, 'identity'> | undefined, row: ProjectRow): Promise<ProjectRow['meta']['identity']> {
  if (!repo) return row.meta.identity;
  try {
    return await repo.identity(row.path);
  } catch {
    return row.meta.identity;
  }
}

/**
 * Remote `origin` thêm sau khi đăng ký (F12 R3): lưu lại, từ lần fetch được kế tiếp cấu hình và quy tắc của nhóm đọc ở `origin/<base>`.
 * Chỉ theo chiều thêm: đã có remote rồi thì gỡ hay đổi `origin` trong repo không làm app quay về đọc branch trên máy. Sau đó kiểm địa chỉ `origin` (F10 R5).
 */
export const withNewRemote = async (db: KernelServices['db'], store: ProjectStore, repo: Pick<RepoInspector, 'remote' | 'origin'> | undefined, row: ProjectRow): Promise<ProjectRow> =>
  withOriginCheck(db, store, repo, await addNewRemote(db, store, repo, row));

async function addNewRemote(db: KernelServices['db'], store: ProjectStore, repo: Pick<RepoInspector, 'remote'> | undefined, row: ProjectRow): Promise<ProjectRow> {
  if (!repo || row.meta.remote !== null) return row;
  const remote = redactRemote(await repo.remote(row.path).catch(() => null));
  return remote === null ? row : (db.tx(() => store.patch(row.id, ({ meta }) => ({ remote: meta.remote ?? remote }))) ?? row);
}

/** Phần sức khoẻ của `service-config` (`requires`, major lạ, local khác bản nhóm; T-12-44); đọc lỗi → giữ giá trị cũ. */
async function freshConfigHealth(deps: HealthDeps, row: ProjectRow): Promise<ConfigHealth | null> {
  if (!deps.config) return row.meta.configHealth;
  try {
    return configHealthOf(await readTeamConstraints(deps.config, teamRefOf(row), deps.appVersion));
  } catch {
    return row.meta.configHealth;
  }
}

export interface HealthDeps {
  repo?: RepoInspector | undefined;
  config?: ConfigGitPort | undefined;
  appVersion?: string | undefined;
}

/**
 * Badge sức khoẻ (F12 R22, F01 R3b). Có cổng → đọc lại danh tính và phần cấu hình nhóm, lưu khi đổi (để `projects.list`
 * và cây session cùng thấy); không có cổng → dùng giá trị đã lưu.
 */
/** Số project đọc git cùng lúc trong `projects.health`. */
const HEALTH_CONCURRENCY = 8;

export async function projectsHealth(
  services: Pick<KernelServices, 'db'>,
  store: ProjectStore,
  deps: HealthDeps,
  projectId: string | undefined,
): Promise<ApiOutput<'projects.health'>> {
  const rows = projectId === undefined ? listable(store) : [requireActive(store, projectId)];
  const one = async (saved: ProjectRow): Promise<ApiOutput<'projects.health'>['items'][number]> => {
    const row = await addNewRemote(services.db, store, deps.repo, saved);
    // Kiểm địa chỉ `origin` (F10 R5) cùng lúc với phần còn lại, không chờ nối tiếp.
    const [identity, configHealth, checked] = await Promise.all([freshIdentity(deps.repo, row), freshConfigHealth(deps, row), withOriginCheck(services.db, store, deps.repo, row)]);
    let current = checked;
    if (JSON.stringify([identity, configHealth]) !== JSON.stringify([row.meta.identity, row.meta.configHealth])) {
      // Chỉ ghi hai khoá này lên dòng đọc lại: không ghi đè thay đổi xen giữa lúc chờ git.
      current = services.db.tx(() => store.patch(row.id, () => ({ identity, configHealth }))) ?? current;
    }
    return { projectId: row.id, health: healthOf(current), trust: trustOf(current), ...originAsk(current.meta) };
  };
  // Tới 500 project, mỗi project vài lần gọi git: chạy song song có giới hạn, giữ thứ tự kết quả theo danh sách.
  const items = new Array<ApiOutput<'projects.health'>['items'][number]>(rows.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < rows.length) {
      const i = next++;
      const row = rows[i];
      if (row) items[i] = await one(row);
    }
  };
  await Promise.all(Array.from({ length: Math.min(HEALTH_CONCURRENCY, rows.length) }, worker));
  return { items };
}
