// Màn Workflows — giữ chỗ (T-16-03). Phase 1: trang trống "có ở phase sau" như Memory / Audit (F16 §7, AC-16-10;
// T-16-14). Danh sách built-in (kế hoạch Phase 1 §8 Q8) chờ phiên spec / Owner chốt.
import { ScreenPlaceholder } from '../../components/ScreenPlaceholder.tsx';
import { tKey } from '../../i18n/keys.ts';

export default function WorkflowsScreen() {
  return <ScreenPlaceholder titleKey={tKey('f16:screen.workflows')} kind="laterPhase" />;
}
