// Phần chung của Self-test và Chạy thử (F08 R7, R15; T-08-32): danh sách kết quả, nút Dừng.
import type { CheckRunResult } from '@aidev/contracts';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { CheckRow } from '../../sessions/checks/ChecksTab.tsx';

/** Hiện bằng dòng kết quả của tab Kiểm tra (F03 R6): API không trả đuôi output, chỉ đường dẫn file log. */
const asView = ({ outputPath: _path, ...r }: CheckRunResult) => ({ ...r, outputTail: null, outputTruncated: false });

export function RunResults({ results }: { results: readonly CheckRunResult[] }) {
  return (
    <ul className="ck-list">
      {results.map((r) => (
        <CheckRow key={r.name} r={asView(r)} />
      ))}
    </ul>
  );
}

/** Dừng cả cây tiến trình; lần chạy tự kết thúc sau đó, nên nút khoá tới lúc ấy. */
export function StopRun({ projectId }: { projectId: string }) {
  const { t } = useTranslation('f12');
  const engine = useEngine();
  const stop = useMutation({ mutationFn: () => engine.call('project.cancelSelfTest', { projectId }) });
  const stopping = stop.isPending || stop.data?.cancelled === true;
  return (
    <>
      <button type="button" className="sh-btn" aria-disabled={stopping} onClick={() => !stopping && stop.mutate()}>
        {t(stopping ? 'projects.checks.stopping' : 'projects.checks.stop')}
      </button>
      {stop.isError && <span className="pj-error" role="alert"> {t('projects.checks.stopError', { code: toApiError(stop.error).code })}</span>}
    </>
  );
}
