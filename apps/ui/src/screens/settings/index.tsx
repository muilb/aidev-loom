// Màn Settings — giữ chỗ (T-16-03). Luồng D điền (F12 §4.2–4.5).
import { ScreenPlaceholder } from '../../components/ScreenPlaceholder.tsx';
import { tKey } from '../../i18n/keys.ts';

export default function SettingsScreen() {
  return <ScreenPlaceholder titleKey={tKey('f16:screen.settings')} kind="building" />;
}
