// Chú thích "project X đang ghi đè" dưới một vai trò ở Settings › Agent (F12 R6b, AC-12-29; T-12-34): từ `roles.list({})`
// (`overriddenBy` xét mọi project). Chỉ chữ: giá trị theo project sửa ở Projects › tab Agent, Settings không có ô sửa nào.
import type { RoleListItem } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../sessions/common/visibleText.ts';

/** Số tên project hiện ra; còn lại gộp thành "và N project khác". */
const SHOWN = 3;

export function OverriddenBy({ projects }: { projects: RoleListItem['overriddenBy'] }) {
  const { t } = useTranslation('f12');
  if (projects.length === 0) return null;
  const names = projects
    .slice(0, SHOWN)
    .map((p) => visibleName(p.name))
    .join(', ');
  const more = projects.length - SHOWN;
  return <p className="st-hint">{more > 0 ? t('agentSettings.overriddenByMore', { names, count: more }) : t('agentSettings.overriddenBy', { names })}</p>;
}
