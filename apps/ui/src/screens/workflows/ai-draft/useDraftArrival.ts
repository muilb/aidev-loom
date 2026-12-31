// Màn Workflows nhận bản nháp mở từ cửa sổ riêng của một session (F05 R12, F16 R12; T-05-62).
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { useAnyScreenTarget } from '../../../shell/context.tsx';
import { parseDraftTarget, readDraft } from './draft-ref.ts';
import { useOpenDraft } from './useOpenDraft.ts';

const noop = () => undefined;

/** Lỗi của lần mở gần nhất; `null` = không có. */
export function useDraftArrival(projectId: string | null): unknown {
  const engine = useEngine();
  const { open, error } = useOpenDraft(projectId ?? '', noop);
  useAnyScreenTarget(projectId === null ? null : 'draft', (id) => {
    const ref = parseDraftTarget(id);
    if (ref !== null) open(() => readDraft(engine, ref));
  });
  return error;
}
