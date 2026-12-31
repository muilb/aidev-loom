// Cổng mà `service-board` nối vào (ADR-026).
import type { StationCommandInput } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';

/** Cổng 1: xin trạm giữ thẻ bằng đúng mã lệnh này, trả mã giữ. */
export type AskStation = (input: StationCommandInput<'card.claim'>, commandId: string) => Promise<string>;
/**
 * Cổng 2: có người trả lại thẻ (R11). Gọi trong transaction ghi việc thôi giữ. `heldAt`: lúc bắt đầu lần giữ mà trạm báo đã hết hiệu lực;
 * tin đó có thể tới sau khi người dùng đã nhận lại, nên lần nhận mới hơn thì giữ. Vắng = lần nhận nào cũng hết hiệu lực.
 */
export type Returned = (cardId: string, heldAt?: number) => void;

export type ClaimServices = Pick<KernelRouter['services'], 'db' | 'events' | 'now' | 'bus'>;
