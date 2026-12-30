// Tên hãng nhận đính kèm, kèm công ty (F18 R3).
import { useTranslation } from 'react-i18next';
import { tKey } from '../../i18n/keys.ts';

const NAMES: Record<string, string> = { claude: tKey('f18:receiver.claude'), codex: tKey('f18:receiver.codex') };

/** Provider lạ hiện mã của nó, để không bao giờ thiếu một bên nhận. */
export function useReceiverName(): (provider: string) => string {
  const { t } = useTranslation('f18');
  return (id) => (NAMES[id] ? t(NAMES[id]) : id);
}
