// "Nhờ AI review" trên thẻ (F17 R21b): mở hộp Session mới với PR của thẻ, workflow `review-pr`, và nội dung thẻ để đối chiếu.
import type { TFunction } from 'i18next';
import type { OpenNewSessionOptions } from '../NewSessionProvider.tsx';
import { FIRST_PR_WORKFLOW, prNumberOf } from './model.ts';

/** Ô yêu cầu là đúng câu app tự điền, nên đổi PR thì câu này đổi theo. */
export const prReviewOptions = (t: TFunction<'f17'>, { projectId, cardId, prUrl }: { projectId: string; cardId: string; prUrl: string }): OpenNewSessionOptions => ({
  projectId, workflowId: FIRST_PR_WORKFLOW, prUrl, cardId, request: t('f10:start.request', { number: prNumberOf(prUrl) }),
});
