// Màn Workflows — giữ chỗ (T-16-03). Phase 1: danh sách built-in qua `workflow.list` (README phase1 §8 Q8).
import { ScreenPlaceholder } from '../../components/ScreenPlaceholder.tsx';
import { tKey } from '../../i18n/keys.ts';

export default function WorkflowsScreen() {
  return <ScreenPlaceholder titleKey={tKey('f16:screen.workflows')} kind="building" />;
}
