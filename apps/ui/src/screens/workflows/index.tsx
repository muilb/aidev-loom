// Màn Workflows — giữ chỗ (T-16-03). Phase 1: trang trống "có ở phase sau" như Memory / Audit (F16 §7, AC-16-10;
// T-16-14). Màn chỉ đọc (F05 R1 danh sách, R5 xem trước) làm ở Phase 2: F05 §4, AC-05-15 (Owner chốt 2026-12-15).
import { ScreenPlaceholder } from '../../components/ScreenPlaceholder.tsx';
import { tKey } from '../../i18n/keys.ts';

export default function WorkflowsScreen() {
  return <ScreenPlaceholder titleKey={tKey('f16:screen.workflows')} kind="laterPhase" />;
}
