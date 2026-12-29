// Đăng ký lệnh `board.*` của phần nối trạm (plan F17 §5.3).
import type { BoardStatus } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import { createConnection } from './connection.ts';
import { createMembership } from './join.ts';
import type { BoardDeps } from './ports.ts';
import { createProjectLinks } from './projects.ts';

const OK = { ok: true } as const;

/** Trả hàm dừng; gọi khi tắt engine. */
export function registerBoardHandlers(router: KernelRouter, deps: BoardDeps): () => void {
  const { services } = router;
  const status = (): BoardStatus => ({
    ...connection.view(),
    unsent: services.db.prepare('SELECT count(*) AS n FROM board_outbox').get<{ n: number }>()?.n ?? 0,
    waiting: [],
  });
  const publishStatus = (): void => router.publish('board', [{ type: 'status', status: status() }]);
  const connection = createConnection({
    ...deps, now: () => services.now(), onChange: publishStatus,
    async onRevoked() {
      await membership.revoked();
      publishStatus();
      router.publish('board', [{ type: 'notice', notice: 'key_revoked', projectId: null, cardId: null }]);
    },
  });
  const membership = createMembership(services, deps, connection);
  const links = createProjectLinks(services, deps, connection);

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
    router.publish('board', [{ type: 'changed', projectId: input.projectId, cardId: null }]);
    return OK;
  });

  // Lần ngắt trước chưa xoá được tệp khoá ở main thì xoá nốt.
  if (deps.settings.get().joined === null && deps.key.current() !== null) void deps.key.clear();
  deps.settings.onEdited(() => connection.refresh());
  connection.restart();
  return () => connection.close();
}
