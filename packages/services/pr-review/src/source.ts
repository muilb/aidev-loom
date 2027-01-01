// Nguồn của một PR đang mở (F10 R17, R19; ADR-036; T-10-58): đọc qua cổng, ghép phần thẻ, che khoá rồi băm. Màn chọn và lúc tạo session
// dùng cùng hàm này, nên bản đã xem và bản gửi đi cùng một mã băm. Không gọi mạng, không gọi git: phần đọc GitHub do `engine-host` nối.
import { createHash } from 'node:crypto';
import { ApiFailure, apiError, type Id, type PrOpenList, type PrSource, type PrSourceError, prSourceHashInput, PrSourceSchema, type PrSourceView, redactSecrets } from '@aidev/contracts';

export type PrRead = { ok: true; source: PrSource } | { ok: false; error: PrSourceError };

/** Bộ đọc GitHub của `adapters/git`; mỗi lần gọi là một lần đọc. */
export interface PrReadPort {
  open(projectId: Id): Promise<PrOpenList>;
  /** `card` của kết quả để trống: phần thẻ lấy qua {@link PrCardPort}. */
  read(at: { projectId: Id; prUrl: string }): Promise<PrRead>;
}

export type PrCard = NonNullable<PrSource['card']>;
/** Nội dung thẻ và bình luận trên thẻ (F17 R21b); `null` = project này không có thẻ đó, hoặc thẻ không đang "Chờ review" với đúng PR này. */
export type PrCardPort = (at: { projectId: Id; cardId: Id; prUrl: string }) => PrCard | null | Promise<PrCard | null>;

export interface PrSourceRef {
  projectId: Id;
  prUrl: string;
  cardId?: Id | undefined;
}

export const prContentHash = (source: PrSource): string => createHash('sha256').update(prSourceHashInput(source), 'utf8').digest('hex');

/** Che khoá ở mọi chữ do người viết (INV-12). Bộ đọc đã che phần của GitHub; che lại không đổi gì, còn chữ của thẻ thì che ở đây. */
export function maskPrSource(s: PrSource): PrSource {
  const card = s.card && {
    title: redactSecrets(s.card.title), request: redactSecrets(s.card.request), criteria: s.card.criteria.map(redactSecrets),
    rework: s.card.rework.map((r) => ({ ...r, reason: redactSecrets(r.reason) })), comments: s.card.comments.map((c) => ({ ...c, text: redactSecrets(c.text) })),
  };
  return { ...s, title: redactSecrets(s.title), description: redactSecrets(s.description), feedback: s.feedback.map((f) => ({ ...f, body: redactSecrets(f.body) })), card };
}

export interface PrSources {
  open(projectId: Id): Promise<PrOpenList>;
  view(ref: PrSourceRef): Promise<PrSourceView>;
}

export function createPrSources({ pr, card }: { pr: PrReadPort; card?: PrCardPort | undefined }): PrSources {
  return {
    open: (projectId) => pr.open(projectId),
    async view({ projectId, prUrl, cardId }) {
      const read = await pr.read({ projectId, prUrl });
      if (!read.ok) return read;
      const found = cardId === undefined ? null : ((await card?.({ projectId, cardId, prUrl })) ?? null);
      if (cardId !== undefined && !found) throw new ApiFailure(apiError('not_found', 'Không có thẻ này ở project', { reason: 'no_card' }));
      // Che khoá có thể làm chữ dài quá trần của khuôn: khi đó coi như không đọc được, không gửi bản chưa kiểm.
      const source = PrSourceSchema.safeParse(maskPrSource({ ...read.source, card: found })).data;
      return source ? { ok: true, source, contentHash: prContentHash(source) } : { ok: false, error: 'failed' };
    },
  };
}
