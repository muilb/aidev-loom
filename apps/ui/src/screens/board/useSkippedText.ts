// Vì sao máy này bỏ qua thẻ khi tự lấy việc (F17 R12, R14, AC-17-37; T-17-39). Lý do ít gặp thì dùng câu chung.
import type { BoardCard } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import type { CardLocal } from './card-model.ts';

const KNOWN = ['transition_not_allowed', 'card_claimed', 'card_changed', 'not_accepted', 'project_not_linked'] as const;

/** `null` = không bị bỏ qua. Thẻ đã rời "Sẵn sàng" thì lý do cũ không còn nghĩa. */
export function useSkippedText(card: BoardCard['card'], local: CardLocal | undefined): string | null {
  const { t } = useTranslation('f17');
  const reason = card.state === 'ready' ? local?.startRefused : undefined;
  if (reason === undefined) return null;
  return t(`skipped.${KNOWN.find((r) => r === reason) ?? 'other'}`);
}
