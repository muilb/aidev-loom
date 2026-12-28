// Nhãn "nhóm quy định" dùng chung cho mọi điều khiển bị ràng buộc nhóm khoá (F12 R2c, 02 §12.1; T-12-28). Điều khiển tự
// khoá bằng `isTeamLocked`; engine vẫn kiểm lại lúc lưu (`team_restricted`), UI không phải chỗ chặn.
import type { TeamConstraints, TeamRestrictKey } from '@aidev/contracts';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

export const isTeamLocked = (team: TeamConstraints, item: TeamRestrictKey): boolean => team.restrict[item] !== undefined;

/** Nhãn kèm nơi khai ràng buộc; `item` không bị ràng buộc → không hiện gì. `children`: câu riêng của điều khiển. */
export function TeamLocked({ team, item, children }: { team: TeamConstraints; item: TeamRestrictKey; children?: ReactNode }) {
  const { t } = useTranslation('f12');
  if (!isTeamLocked(team, item)) return null;
  return (
    <p className="pj-warn" role="note">
      <strong>{t('projects.team.locked')}</strong> {t(`projects.team.lockedFrom.${team.source[item] ?? 'both'}`)} {children}
    </p>
  );
}
