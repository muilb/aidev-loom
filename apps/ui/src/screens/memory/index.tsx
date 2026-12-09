// Màn Memory — giữ chỗ (T-16-03). Có ở phase sau (F15).
import { ScreenPlaceholder } from '../../components/ScreenPlaceholder.tsx';
import { tKey } from '../../i18n/keys.ts';

export default function MemoryScreen() {
  return <ScreenPlaceholder titleKey={tKey('f16:screen.memory')} kind="laterPhase" />;
}
