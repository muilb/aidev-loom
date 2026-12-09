// Màn Sessions — giữ chỗ (T-16-03). Luồng C2 điền (F01, F03, F04).
import { ScreenPlaceholder } from '../../components/ScreenPlaceholder.tsx';
import { tKey } from '../../i18n/keys.ts';

export default function SessionsScreen() {
  return <ScreenPlaceholder titleKey={tKey('f16:screen.sessions')} kind="building" />;
}
