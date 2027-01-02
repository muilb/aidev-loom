// Tập lệnh cần tin cậy của project (F12 R2b, 02 §7.3, INV-21; T-12-50): lệnh ở commit cấu hình ∪ lệnh guard chỉ có ở bản
// nhóm. Một cách tính duy nhất cho `commandsHash`, `project.register`, `project.trustInfo`, `project.trust` và cổng tạo
// session. Bản nhóm đọc bằng `readTeamDoc`, đúng ref mà session đọc guard để chạy (`readProjectGuards`).
import { type TrustCommand, type TrustDiff, type TrustInfo, configFileInUse, configFileOf } from '@aidev/contracts';
import {
  type ConfigDoc, GUARDS_YAML, type TeamConfigProblem, type TeamProjectRef, commandsHash, configRef, readTeamDoc, sortCommands, teamRef,
  trustInfoDiff,
} from '@aidev/service-config';
import { type ConfigGitPort, type TrustReview, extractCommands, reviewOf } from './trust-config.ts';

/** Không đọc được `guards.yaml` của bản nhóm: ref mất (fetch lại base) hay file hỏng / quá lớn / git lỗi. */
export type TeamUnreadable = 'team_ref_missing' | 'team_config_invalid';

export interface ProjectTrustReview extends TrustReview {
  /** Tên guard lấy từ bản nhóm (không có, hoặc khác lệnh, ở commit cấu hình). */
  teamGuards: string[];
  /** Commit bản nhóm đã đọc. */
  teamSha: string | null;
  /** Khác null → không biết nhóm khai lệnh gì: tập lệnh ở đây chưa đủ, coi như chưa tin cậy. */
  teamUnreadable: TeamUnreadable | null;
}

/** Trần số lệnh của contracts (`TrustInfo.commands`); chạm trần thì UI không cho tin cậy. */
const MAX_COMMANDS = 500;

const readable = (data: unknown): boolean => typeof data === 'object' && data !== null && !Array.isArray(data);

async function teamGuardDoc(config: ConfigGitPort, project: TeamProjectRef): Promise<{ doc: ConfigDoc | null; unreadable: TeamUnreadable | null }> {
  const problems: TeamConfigProblem[] = [];
  try {
    const doc = await readTeamDoc(config, project, GUARDS_YAML, problems);
    if (problems.length > 0) return { doc: null, unreadable: 'team_ref_missing' };
    return { doc, unreadable: doc?.present && !readable(doc.data) ? 'team_config_invalid' : null };
  } catch {
    return { doc: null, unreadable: 'team_config_invalid' };
  }
}

/**
 * Hợp như `mergeGuards` lúc chạy: guard trùng tên thì bản nhóm thắng, vì đó là lệnh sẽ chạy. `at` (commit đã chốt của
 * session) thay commit cấu hình của project; bản nhóm vẫn là `origin/<baseBranch>`.
 */
export async function readTrustReview(config: ConfigGitPort | undefined, project: TeamProjectRef, at?: string): Promise<ProjectTrustReview> {
  if (!config) return { ...reviewOf(null), teamGuards: [], teamSha: null, teamUnreadable: null };
  const ref = at ?? configRef(project);
  const snap = await config.read(project.path, ref);
  const own = reviewOf(snap);
  // Commit cấu hình chính là bản nhóm → đã có đủ trong snapshot, không đọc lần hai (hai lần đọc có thể rơi vào hai commit).
  if (snap && ref === teamRef(project)) {
    // `files` bị cắt khi `.aidev/` có quá nhiều file, nên hỏi `configFiles` trước.
    const used = snap.configFiles ? snap.configFiles.find((f) => configFileOf(f.path) === GUARDS_YAML) : configFileInUse(GUARDS_YAML, (p) => snap.files.includes(p));
    const file = used?.path;
    const broken = file !== undefined && !readable(snap.documents.find((d) => d.path === file)?.data);
    return { ...own, teamGuards: [], teamSha: own.configSha, teamUnreadable: broken ? 'team_config_invalid' : null };
  }
  const { doc, unreadable } = await teamGuardDoc(config, project);
  const base = { ...own, teamGuards: [], teamSha: doc?.sha ?? null, teamUnreadable: unreadable };
  if (!doc?.present || unreadable !== null || doc.sha === own.configSha) return base;
  const team = extractCommands([{ path: doc.path ?? GUARDS_YAML, data: doc.data }]);
  const names = new Set(team.map((c) => c.name));
  const sameAsOwn = (c: TrustCommand) => own.commands.some((o) => o.kind === 'guard.run' && o.name === c.name && o.run === c.run);
  const commands = sortCommands([...own.commands.filter((c) => c.kind !== 'guard.run' || !names.has(c.name)), ...team]).slice(0, MAX_COMMANDS);
  return { ...base, commands, commandsHash: commandsHash(commands), teamGuards: team.filter((c) => !sameAsOwn(c)).map((c) => c.name) };
}

/**
 * Diff của `project.trustInfo` kèm commit gần nhất đổi file: guard lấy từ bản nhóm thì hỏi ở commit bản nhóm, còn lại ở
 * commit cấu hình (hỏi nhầm commit sẽ hiện sai tác giả của lệnh). `removedTeam`: guard bị bỏ mà lúc tin cậy lấy từ bản nhóm.
 */
export async function trustDiffWithCommits(
  git: Pick<ConfigGitPort, 'lastCommit'>,
  root: string,
  diff: TrustDiff,
  from: { configSha: string; teamSha: string | null; teamGuards: readonly string[]; removedTeam: readonly string[] },
): Promise<NonNullable<TrustInfo['diff']>> {
  const isTeam = (c: TrustCommand, names: readonly string[]) => c.kind === 'guard.run' && names.includes(c.name);
  const side = (team: boolean): TrustDiff => ({
    projectId: diff.projectId,
    added: diff.added.filter((c) => isTeam(c, from.teamGuards) === team),
    changed: diff.changed.filter((c) => isTeam(c.after, from.teamGuards) === team),
    removed: diff.removed.filter((c) => isTeam(c, from.removedTeam) === team),
  });
  const [own, team] = await Promise.all([
    trustInfoDiff(git, root, from.configSha, side(false)),
    trustInfoDiff(git, root, from.teamSha ?? from.configSha, side(true)),
  ]);
  return { added: [...own.added, ...team.added], changed: [...own.changed, ...team.changed], removed: [...own.removed, ...team.removed] };
}
