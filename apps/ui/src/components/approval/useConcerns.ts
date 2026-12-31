// Vấn đề của thẻ duyệt cho kiểu nút Duyệt và dòng lý do (F09 R15): kết quả check của từng bước và finding còn mở.
import { SESSION_FINDINGS_PAGE_MAX, type FindingView } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { whileOpen } from '../../engine/while-open.ts';
import { approvalConcerns, CONCERN_FINDING_STATES, type ApprovalConcern } from './model.ts';
import { useStepResults } from './useStepResults.ts';

/** `concerns` undefined = chưa biết (đang tải hoặc lỗi): không được coi là không có vấn đề. */
export interface ConcernsState {
  concerns: ApprovalConcern[] | undefined;
  error: unknown;
}

export function useConcerns(sessionId: string, approvalId: string, headSha: string | null): ConcernsState {
  const engine = useEngine();
  const { results, error } = useStepResults(sessionId, approvalId);
  const input = { sessionId, states: [...CONCERN_FINDING_STATES], limit: SESSION_FINDINGS_PAGE_MAX };
  const findings = useQuery({
    queryKey: ['session.findings', input, approvalId],
    // Đọc hết các trang: finding lớn có thể nằm sau nhiều finding nhỏ.
    // Đổi được ở cửa sổ khác lúc thẻ không hiện; quyết theo số liệu cũ là sai.
    ...whileOpen(async () => {
      const all: FindingView[] = [];
      let cursor: string | null = null;
      do {
        const page: { items: FindingView[]; nextCursor: string | null } = await engine.call('session.findings', { ...input, ...(cursor === null ? {} : { cursor }) });
        all.push(...page.items);
        cursor = page.nextCursor;
      } while (cursor !== null);
      return all;
    }),
  });
  const failed = error ?? findings.error;
  if (failed !== null || results === undefined || findings.data === undefined) return { concerns: undefined, error: failed };
  return { concerns: approvalConcerns({ results, findings: findings.data, headSha }), error: null };
}
