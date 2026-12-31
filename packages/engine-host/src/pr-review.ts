// Nối `service-pr-review` (F10 R17–R20; ADR-036; T-10-58): file chữ của PR đi theo đường đính kèm (F18), nên qua đúng bộ kiểm và che khoá
// của bản nháp, và được dọn như mọi đính kèm khác. Bộ đọc GitHub và phần thẻ do bên gọi đưa vào.
import { type HandlerRegistrar, runtimeOf } from '@aidev/kernel';
import type { Drafts } from '@aidev/service-attachments';
import { type PrFilePort, type PrReviewDeps, registerPrReviewHandlers } from '@aidev/service-pr-review';

/** Giữ file chữ của PR như một bản nháp; trả lại đúng chữ bản nháp đang giữ để so với bản đã xem. */
export const prFilePort = (drafts: Pick<Drafts, 'add' | 'read' | 'remove'>): PrFilePort => ({
  keep(name, text) {
    const { id } = drafts.add({ name, data: new TextEncoder().encode(text), encoding: 'utf-8' });
    try {
      return { id, kept: new TextDecoder().decode(drafts.read(id) ?? new Uint8Array()) };
    } catch (err) {
      drafts.remove(id); // đọc lại hỏng thì không để sót bản nháp
      throw err;
    }
  },
  drop: (id) => drafts.remove(id),
});

export interface PrReviewWiring extends Omit<PrReviewDeps, 'file'> {
  drafts: Pick<Drafts, 'add' | 'read' | 'remove'>;
}

/** Đăng ký `pr.open`, `pr.source` và nối cổng `prSource` của lõi: từ đây `session.create` nhận `fromPr`. */
export function prReviewRegistrar({ drafts, ...deps }: PrReviewWiring): HandlerRegistrar {
  return (r) => {
    const port = registerPrReviewHandlers(r, { ...deps, file: prFilePort(drafts) });
    const rt = runtimeOf(r.services);
    if (rt) rt.prSource = port;
  };
}
