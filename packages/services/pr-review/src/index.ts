// @aidev/service-pr-review — bắt đầu session từ một PR đang mở (F10 R17–R20; ADR-036): nguồn đã che khoá cho màn chọn, và điều kiện bắt
// đầu cho `session.create`. Không gọi mạng, không gọi git, không giữ file: đọc GitHub, thẻ và bản nháp đính kèm đi qua cổng do `engine-host` nối.
import type { KernelRouter } from '@aidev/kernel';
import { createPrSources, type PrCardPort, type PrReadPort } from './source.ts';
import { createPrStart, type PrFilePort, type PrStartPort } from './start.ts';

export const PACKAGE_NAME = '@aidev/service-pr-review';
export { createPrSources, maskPrSource, prContentHash, type PrCard, type PrCardPort, type PrRead, type PrReadPort, type PrSourceRef, type PrSources } from './source.ts';
export {
  createPrStart, PR_WORKFLOW_BLOCKS, prFileName, prRunsChecks, prWorkflowBlock, type PrFilePort, type PrStarted, type PrStartInput, type PrStartPort, type PrWorkflowBlock,
} from './start.ts';

export interface PrReviewDeps {
  pr: PrReadPort;
  /** Vắng = chưa nối bảng việc: `cardId` nào cũng báo không có thẻ. */
  card?: PrCardPort | undefined;
  file: PrFilePort;
}

/** Đăng ký `pr.open`, `pr.source`; trả phần `session.create` gọi khi có `fromPr`. */
export function registerPrReviewHandlers(router: KernelRouter, { pr, card, file }: PrReviewDeps): { start: PrStartPort } {
  const sources = createPrSources({ pr, card });
  router.handle('pr.open', ({ projectId }) => sources.open(projectId));
  router.handle('pr.source', (ref) => sources.view(ref));
  return { start: createPrStart({ sources, file }) };
}
