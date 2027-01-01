// Nhãn "nhóm quy định" dùng chung cho mọi điều khiển bị ràng buộc nhóm khoá (F12 R2c, 02 §12.1; T-12-28). Điều khiển tự
// khoá bằng `isTeamLocked`; engine vẫn kiểm lại lúc lưu (`team_restricted`), UI không phải chỗ chặn.
import { CONFIG_FILES, type ProjectConfigOutput, type TeamConstraints, type TeamRestrictKey } from '@aidev/contracts';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { configFileAt } from './config-file-model.ts';

export const isTeamLocked = (team: TeamConstraints, item: TeamRestrictKey): boolean => team.restrict[item] !== undefined;

type Config = Pick<ProjectConfigOutput, 'teamConstraints' | 'configFiles'>;

/** Nói ràng buộc khai ở file nào để người dùng biết sửa file nào. Không biết tên file thì nói chung, không đoán đuôi. */
function Where({ config, item }: { config: Config; item: TeamRestrictKey }) {
  const { t } = useTranslation('f12');
  const source = config.teamConstraints.source[item] ?? 'both';
  const [team, local] = (['team', 'local'] as const).map((at) => configFileAt(config, CONFIG_FILES.project, at));
  if (source === 'both' && team !== undefined && local !== undefined && team !== local) return t('projects.team.lockedFrom.bothFiles', { team, local });
  const file = source === 'team' ? team : source === 'local' ? local : team === local ? team : undefined;
  return t(`projects.team.lockedFrom.${source}`, { file: file ?? t('projects.team.lockedFrom.someFile') });
}

/** Nhãn kèm nơi khai ràng buộc; `item` không bị ràng buộc → không hiện gì. `children`: câu riêng của điều khiển. */
export function TeamLocked({ config, item, children }: { config: Config; item: TeamRestrictKey; children?: ReactNode }) {
  const { t } = useTranslation('f12');
  if (!isTeamLocked(config.teamConstraints, item)) return null;
  return (
    <p className="pj-warn" role="note">
      <strong>{t('projects.team.locked')}</strong> <Where config={config} item={item} /> {children}
    </p>
  );
}
