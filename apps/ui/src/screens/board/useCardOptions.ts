// Người phụ trách và cỡ để chọn cho một thẻ (F17 R5), dùng ở form thẻ và màn Lập sprint. `''` = chưa chọn.
import type { BoardSnapshot, CardSize } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../sessions/common/visibleText.ts';

export type Option<V extends string = string> = readonly [value: V, label: string];

export function useCardOptions(members: BoardSnapshot['members']): { assigneeId: Option[]; size: Option<'' | CardSize>[] } {
  const { t } = useTranslation('f17');
  const none = ['', t('form.choose')] as const;
  return { assigneeId: [none, ...members.map((m) => [m.id, visibleName(m.name)] as const)], size: [none, ['S', 'S'], ['M', 'M'], ['L', 'L']] };
}
