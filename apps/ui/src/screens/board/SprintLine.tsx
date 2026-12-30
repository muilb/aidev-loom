// Dòng đầu bảng (F17 §5): sprint đang xem và ngày kết thúc. Xem mọi sprint thì không có dòng này.
import type { Sprint } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { shortDay } from '../../i18n/day.ts';
import { visibleName } from '../sessions/common/visibleText.ts';

export function SprintLine({ sprint }: { sprint: Sprint | undefined }) {
  const { t, i18n } = useTranslation('f17');
  if (!sprint) return null;
  return <p className="sh-hint bd-notice">{t('sprint.line', { name: visibleName(sprint.name), day: shortDay(sprint.endsOn, i18n.language) })}</p>;
}
