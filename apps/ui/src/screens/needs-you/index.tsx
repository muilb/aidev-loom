// Màn NeedsYou — giữ chỗ (T-16-03). Hàng chờ approval / input có từ Phase 2 (F09).
import { ScreenPlaceholder } from '../../components/ScreenPlaceholder.tsx';
import { tKey } from '../../i18n/keys.ts';

export default function NeedsYouScreen() {
  return <ScreenPlaceholder titleKey={tKey('f16:screen.needsYou')} kind="laterPhase" />;
}
