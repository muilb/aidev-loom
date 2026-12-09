// Màn Audit — giữ chỗ (T-16-03). Có ở phase sau (F13; README phase1 §8 Q10).
import { ScreenPlaceholder } from '../../components/ScreenPlaceholder.tsx';
import { tKey } from '../../i18n/keys.ts';

export default function AuditScreen() {
  return <ScreenPlaceholder titleKey={tKey('f16:screen.audit')} kind="laterPhase" />;
}
