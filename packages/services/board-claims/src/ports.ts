// Cổng mà `service-board` nối vào (ADR-026).
import type { StationCommandInput } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';

/** Cổng 1: xin trạm giữ thẻ bằng đúng mã lệnh này, trả mã giữ. */
export type AskStation = (input: StationCommandInput<'card.claim'>, commandId: string) => Promise<string>;
/** Cổng 2: có người trả lại thẻ (R11). Gọi trong transaction ghi việc thôi giữ. */
export type Returned = (cardId: string) => void;

export type ClaimServices = Pick<KernelRouter['services'], 'db' | 'events' | 'now' | 'bus'>;
