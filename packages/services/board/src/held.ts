// So các lần giữ thẻ của máy này với bản sao bảng (F17 R26, R27), không tải thêm gì.
import type { BoardCache } from './cache.ts';
import type { ClaimLink, Links } from './links.ts';
import type { LostBy } from './outbox.ts';
import type { BoardDeps } from './ports.ts';

export function createHeld(deps: BoardDeps, cache: BoardCache, links: Links) {
  function cardOf({ projectId, cardId }: ClaimLink) {
    const linkedId = deps.projects.get(projectId)?.linkedId ?? null;
    return linkedId === null ? undefined : cache.read(projectId, linkedId)?.cards.find((c) => c.card.id === cardId);
  }
  return {
    lostBy: (link: ClaimLink): LostBy => (cardOf(link)?.card.state === 'cancelled' ? 'card_cancelled' : 'claim_expired'),
    /** Lần giữ còn mở mà bảng cho thấy thẻ không còn do máy này giữ. */
    doubtful(projectId: string): ClaimLink[] {
      const deviceId = deps.settings.get().joined?.deviceId;
      return links.opened().filter((link) => {
        const found = link.projectId === projectId ? cardOf(link) : undefined;
        return found !== undefined && (found.card.state !== 'doing' || found.claim?.deviceId !== deviceId);
      });
    },
  };
}
