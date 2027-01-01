// Màn Workflows nhận bản nháp mở từ cửa sổ riêng của một session (F05 R12, F16 R12; T-05-62).
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { useAnyScreenTarget } from '../../../shell/context.tsx';
import { parseDraftTarget, readDraft } from './draft-ref.ts';
import { useOpenDraft } from './useOpenDraft.ts';

const noop = () => undefined;

/** Lỗi của lần mở gần nhất; `null` = không có. */
export function useDraftArrival(projectId: string | null): unknown {
  const engine = useEngine();
  const { open, accept, error } = useOpenDraft(projectId ?? '', noop);
  useAnyScreenTarget(projectId === null ? null : 'draft', (id) => {
    const to = parseDraftTarget(id);
    if (to === null) return;
    const read = () => readDraft(engine, to.ref);
    if (to.hash === undefined) open(read);
    else accept(read, { hash: to.hash });
  });
  return error;
}
