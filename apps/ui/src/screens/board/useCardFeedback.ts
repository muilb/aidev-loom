// Góp ý mới trên PR của các thẻ (F17 R23c, AC-17-43; T-10-41). Engine chỉ trả PR do máy này tạo, nên máy khác không hiện gì. Đọc lại
// khi bảng đổi hoặc PR có bản đọc mới (`useBoard.ts`).
import type { ApiOutput } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEngine } from '../../engine/EngineProvider.tsx';

export type CardFeedback = ApiOutput<'pr.feedbackSummary'>['items'][number];

/** Tra theo đúng link PR đã lưu trên thẻ. */
export function useCardFeedback(projectId: string): (prUrl: string | null) => CardFeedback | undefined {
  const engine = useEngine();
  const { data } = useQuery({ queryKey: ['pr.feedbackSummary', { projectId }], queryFn: () => engine.call('pr.feedbackSummary', { projectId }) });
  return (prUrl) => (prUrl === null ? undefined : data?.items.find((i) => i.prUrl === prUrl));
}
