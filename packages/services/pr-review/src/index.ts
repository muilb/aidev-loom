// @aidev/service-pr-review — bắt đầu session từ một PR đang mở (F10 R17–R20; ADR-036): nguồn đã che khoá cho màn chọn, và điều kiện bắt
// đầu cho `session.create`. Không gọi mạng, không gọi git, không giữ file: đọc GitHub, thẻ và bản nháp đính kèm đi qua cổng do `engine-host` nối.
import { createPrSources, type PrCardPort, type PrReadPort } from './source.ts';
import type { KernelRouter as Router, PrSourcePort } from '@aidev/kernel';
import { createPrStart, type PrFilePort } from './start.ts';

export const PACKAGE_NAME = '@aidev/service-pr-review';
export { createPrSources, maskPrSource, prContentHash, type PrCard, type PrCardPort, type PrRead, type PrReadPort, type PrSourceRef, type PrSources } from './source.ts';
export {
  createPrStart, PR_WORKFLOW_BLOCKS, prFileName, prRunsChecks, prWorkflowBlock, type PrFilePort, type PrWorkflowBlock,
} from './start.ts';

export interface PrReviewDeps {
  pr: PrReadPort;
  /** Vắng = chưa nối bảng việc: `cardId` nào cũng báo không có thẻ. */
  card?: PrCardPort | undefined;
  file: PrFilePort;
}

/** Đăng ký `pr.open`, `pr.source`; trả cổng `prSource` của lõi, cho `session.create` có `fromPr`. */
export function registerPrReviewHandlers(router: Router, { pr, card, file }: PrReviewDeps): PrSourcePort {
  const sources = createPrSources({ pr, card });
  router.handle('pr.open', ({ projectId }) => sources.open(projectId));
  router.handle('pr.source', (ref) => sources.view(ref));
  return createPrStart({ sources, file });
}
