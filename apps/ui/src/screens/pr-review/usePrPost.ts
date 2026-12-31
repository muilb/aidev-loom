// Đọc bản nháp và gửi (F10 R21–R23; T-10-65). Chỉ đọc PR khi mở màn, khi bấm "Đọc lại" và sau khi gửi không xong. Không bao giờ tự gửi lại.
import { type Id, prReviewHashInput, type PrReviewItem, type PrReviewPost } from '@aidev/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { sha256 } from '../../components/sha256.ts';
import { useEngine } from '../../engine/EngineProvider.tsx';

export interface PostInput {
  items: readonly PrReviewItem[];
  summary: string;
  postId: string;
  /** Bản đang hiện trên màn hình: engine soạn lại, khác bản này thì không gửi. */
  shown: PrReviewPost;
  allowNewCommits: boolean;
}

export function usePrPost(sessionId: Id, onPosted: () => void) {
  const engine = useEngine();
  const draft = useQuery({
    queryKey: ['pr.review.draft', sessionId], queryFn: () => engine.call('pr.review.draft', { sessionId }),
    staleTime: 0, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false, retry: false,
  });
  const post = useMutation({
    mutationFn: async ({ items, summary, postId, shown, allowNewCommits }: PostInput) =>
      engine.call('pr.review.post', {
        sessionId, items: items.map(({ id, text }) => ({ id, text })), summary, postId, previewHash: await sha256(prReviewHashInput(shown)), ...(allowNewCommits && { allowNewCommits: true as const }),
      }),
    // `found`: bản đã lên PR là của lần trước; chữ vừa sửa thì chưa đăng, nên giữ lại.
    onSuccess: ({ result }) => void (result === 'posted' && onPosted()),
    onError: () => void draft.refetch(),
  });
  return { draft, post };
}
