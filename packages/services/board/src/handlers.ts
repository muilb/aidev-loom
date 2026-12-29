// Đăng ký lệnh `board.*` của phần nối trạm (plan F17 §5.3).
import type { BoardStatus } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import { createAccept } from './accept.ts';
import { createCache } from './cache.ts';
import { type Connection, createConnection } from './connection.ts';
import { createEdits, createSend } from './edits.ts';
import { createMembership } from './join.ts';
import { createLinks } from './links.ts';
import { createMirror } from './mirror.ts';
import type { BoardDeps } from './ports.ts';
import { createProjectLinks } from './projects.ts';
import { createSelfWork } from './self-work.ts';
import { createTaker } from './taker.ts';
import { createBoardView } from './view.ts';

const OK = { ok: true } as const;

/** Trả hàm dừng; gọi khi tắt engine. */
export function registerBoardHandlers(router: KernelRouter, deps: BoardDeps): () => void {
  const { services } = router;
  const cache = createCache(services);
  const status = (): BoardStatus => ({
    ...connection.view(),
    syncedAt: Math.max(connection.view().syncedAt ?? 0, cache.syncedAt() ?? 0) || null,
    unsent: services.db.prepare('SELECT count(*) AS n FROM board_outbox').get<{ n: number }>()?.n ?? 0,
    waiting: taker.waiting(),
  });
  const publishStatus = (): void => router.publish('board', [{ type: 'status', status: status() }]);
  const publishChanged = (projectId: string): void => {
    router.publish('board', [{ type: 'changed', projectId }]);
    taker.kick();
  };
  const connection: Connection = createConnection({
    ...deps, now: () => services.now(), onChange: () => (publishStatus(), taker.kick()), onDrop: () => mirror.pause(), onPolled: () => mirror.resume(),
    async onRevoked() {
      await membership.revoked();
      publishStatus();
      router.publish('board', [{ type: 'notice', notice: 'key_revoked', projectId: null, cardId: null }]);
    },
  });
  const membership = createMembership(services, deps, connection);
  const send = createSend(connection);
  const edits = createEdits(deps, send);
  const links = createProjectLinks(services, deps, connection, send);
  const mirror = createMirror(cache, deps, connection, publishChanged);
  const accept = createAccept(services, deps, mirror);
  const view = createBoardView(services, deps, mirror, connection, accept);
  const self = createSelfWork(services, deps, createLinks(services), mirror, send);
  const taker = createTaker({ services, deps, connection, mirror, accept, start: (input) => self.start(input), onChange: publishStatus });

  router.handle('board.status', status);
  router.handle('board.probe', (input) => membership.probe(input));
  router.handle('board.confirmCert', async (input) => (await membership.confirmCert(input), OK));
  router.handle('board.join', (input) => membership.join(input));
  router.handle('board.leave', async () => {
    await membership.leave();
    publishStatus();
    return OK;
  });
  router.handle('board.projects', ({ projectId }) => links.list(projectId));
  router.handle('board.linkProject', async (input) => {
    await links.link(input);
    mirror.close(input.projectId);
    publishChanged(input.projectId);
    return OK;
  });
  router.handle('board.get', ({ projectId }) => view.get(projectId));
  router.handle('board.card', ({ projectId, cardId }) => view.card(projectId, cardId));
  router.handle('board.acceptPreview', ({ projectId }) => accept.preview(projectId));
  router.handle('board.card.accept', async (input) => {
    const out = await accept.accept(input);
    publishChanged(input.projectId);
    return out;
  });
  router.handle('board.card.save', (input) => edits.saveCard(input));
  router.handle('board.card.move', async (input) => (await edits.moveCard(input), OK));
  router.handle('board.card.comment', async (input) => (await edits.comment(input), OK));
  router.handle('board.card.review', async (input) => (await edits.review(input), OK));
  router.handle('board.card.start', (input) => self.start(input));
  router.handle('board.card.release', async (input) => (await self.release(input), OK));
  router.handle('board.card.setPrLink', async (input) => (await self.setPrLink(input), OK));
  router.handle('board.sprint.open', (input) => edits.openSprint(input));
  router.handle('board.sprint.close', async (input) => (await edits.closeSprint(input), OK));

  // Lần ngắt trước chưa xoá được tệp khoá ở main thì xoá nốt.
  if (deps.settings.get().joined === null && deps.key.current() !== null) void deps.key.clear();
  deps.settings.onEdited(() => (connection.refresh(), taker.kick()));
  connection.restart();
  return () => (taker.close(), connection.close());
}
