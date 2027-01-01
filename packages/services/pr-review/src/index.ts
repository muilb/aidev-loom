// @aidev/service-pr-review — bắt đầu session từ một PR đang mở (F10 R17–R23; ADR-036): nguồn đã che khoá cho màn chọn, điều kiện bắt
// đầu cho `session.create`, và đăng nhận xét lên PR. Không gọi mạng, không gọi git, không giữ file: đọc GitHub, thẻ và bản nháp đính kèm đi qua cổng do `engine-host` nối.
import type { Locale } from '@aidev/contracts';
import { createPrPost } from './post.ts';
import type { PrPostPort } from './post-draft.ts';
import { createPrSources, type PrCardPort, type PrReadPort } from './source.ts';
import type { KernelRouter as Router, PrSourcePort } from '@aidev/kernel';
import { createPrStart, type PrBaseBranch, type PrFilePort } from './start.ts';

export const PACKAGE_NAME = '@aidev/service-pr-review';
export { createPrSources, maskPrSource, prContentHash, type PrCard, type PrCardPort, type PrRead, type PrReadPort, type PrSourceRef, type PrSources } from './source.ts';
export { createPrPost, UNSEEN_MS } from './post.ts';
export type { PrPostPort } from './post-draft.ts';
export { createPrStart, type PrBaseBranch, type PrFilePort } from './start.ts';

export interface PrReviewDeps {
  pr: PrReadPort;
  /** Vắng = chưa nối bảng việc: `cardId` nào cũng báo không có thẻ. */
  card?: PrCardPort | undefined;
  file: PrFilePort;
  baseBranch: PrBaseBranch;
  post: PrPostPort;
  /** Ngôn ngữ app, cho câu mở đầu của bản đăng (R21). */
  locale(): Locale;
}

/** Đăng ký `pr.open`, `pr.source`, `pr.review.draft`, `pr.review.post`; trả cổng `prSource` của lõi, cho `session.create` có `fromPr`. */
export function registerPrReviewHandlers(router: Router, { pr, card, file, baseBranch, post, locale }: PrReviewDeps): PrSourcePort {
  const sources = createPrSources({ pr, card });
  router.handle('pr.open', ({ projectId }) => sources.open(projectId));
  router.handle('pr.source', (ref) => sources.view(ref));
  const poster = createPrPost(router.services, post, locale);
  poster.recover();
  router.handle('pr.review.draft', ({ sessionId }) => poster.draft(sessionId));
  router.handle('pr.review.post', poster.post);
  return createPrStart({ sources, file, baseBranch });
}
