// Khoá giá trị project mâu thuẫn ràng buộc nhóm (F12 R2c, AC-12-26; T-12-16): `project.update` từ chối đặt giá trị
// mà `.aidev/project.yaml` (bản nhóm hợp commit cấu hình) cấm. Phép so nằm ở `service-config` (`settingsConflicts`).
import { ApiFailure, apiError, type ProjectSettingsV2, type TeamRestrict } from '@aidev/contracts';
import { type ConfigGitPort, readTeamConstraints, settingsConflicts } from '@aidev/service-config';
import type { ProjectRow } from './store.ts';

/** Ràng buộc đã đọc cho một lần `project.update`; `unreadable` = file sai schema / major lạ / git lỗi. */
export interface TeamLock {
  restrict: TeamRestrict;
  unreadable: boolean;
}

/** Ràng buộc chặt nhất mà `project.update` kiểm được: dùng khi không đọc được file nhóm (không nới cái mình không hiểu). */
const STRICTEST: TeamRestrict = { decisions: 'deny', minReadScope: 'worktree', allowUnscopedProviders: false };

/** Đọc ràng buộc ở bản nhóm + commit cấu hình. Lỗi git hay file không đọc được → `unreadable` (02 §3.9b). */
export async function readTeamLock(config: ConfigGitPort, row: ProjectRow): Promise<TeamLock> {
  try {
    const { constraints, problems } = await readTeamConstraints(config, {
      path: row.path,
      remote: row.meta.remote,
      baseBranch: row.meta.baseBranch,
      lastFetchAt: row.meta.lastFetchAt,
    });
    return { restrict: constraints.restrict, unreadable: problems.length > 0 };
  } catch {
    return { restrict: {}, unreadable: true };
  }
}

type Lockable = Pick<ProjectSettingsV2, 'decisions' | 'readScope' | 'allowUnscopedProviders'>;

function valueOf(s: Lockable, key: string): unknown {
  if (key === 'decisions.mode') return s.decisions.mode;
  if (key === 'readScope') return s.readScope;
  return s.allowUnscopedProviders;
}

/**
 * Từ chối khi bản vá ĐỔI một khoá sang giá trị ràng buộc cấm. Giá trị mâu thuẫn đã lưu từ trước (file nhóm thêm sau)
 * không chặn các thay đổi khác; nó vẫn bị ràng buộc khi resolve agent / tạo session. Không đọc được file nhóm →
 * từ chối mọi thay đổi theo hướng nới (so với ràng buộc chặt nhất), siết thêm vẫn được.
 */
export function assertTeamAllows(before: Lockable, after: Lockable, lock: TeamLock): void {
  const changed = (key: string) => valueOf(before, key) !== valueOf(after, key);
  const denied = settingsConflicts(after, lock.restrict).filter(changed);
  const reason = denied.length > 0 ? 'team_restricted' : 'team_config_invalid';
  const keys = denied.length > 0 ? denied : lock.unreadable ? settingsConflicts(after, STRICTEST).filter(changed) : [];
  if (keys.length === 0) return;
  throw new ApiFailure(
    apiError('invalid_input', reason === 'team_restricted' ? 'Ràng buộc nhóm không cho đặt giá trị này' : 'Không đọc được ràng buộc nhóm (.aidev/project.yaml)', {
      reason,
      fieldErrors: Object.fromEntries(keys.map((k) => [`settings.${k}`, reason])),
    }),
  );
}
