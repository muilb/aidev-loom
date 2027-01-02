// Đăng ký lệnh `board.*` của phần nối trạm (plan F17 §5.3).
import type { ApiParsedInput, BoardStatus, DomainEventPayloads } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import { createClaims, createLinks, createOutbox, createTrack } from '@aidev/service-board-claims';
import { createDraftSender } from '@aidev/service-board-drafts';
import { registerSprintNotes } from '@aidev/service-board-notes';
import { createPlanSender, createPlanStore, type PlanStore } from '@aidev/service-board-plan';
import { createRunControl, createTaker, type RunControl, type Taker } from '@aidev/service-board-take';
import { type Connection, createConnection } from '@aidev/service-station-link';
import { createAccept } from './accept.ts';
import { createCache } from './cache.ts';
import { claimed, createEdits, createSend, linkedStation, type Send } from './edits.ts';
import { createMembership } from './join.ts';
import { createHeld } from './held.ts';
import { createMirror } from './mirror.ts';
import { createBoardNotes } from './notes.ts';
import { dropRemovedProjects } from './removed.ts';
import type { BoardDeps } from './ports.ts';
import { createProjectLinks } from './projects.ts';
import { createReturned, forgetAccept } from './returned.ts';
import { createSelfWork } from './self-work.ts';
import { createStart } from './start.ts';
import { takePorts } from './take-ports.ts';
import { createBoardView } from './view.ts';

const OK = { ok: true } as const;

/** Lệnh trên thẻ và sprint: gửi trạm, rồi chỉ báo xong khi bảng trên máy đã có thay đổi đó, để làm tiếp ngay không bị coi là dựa trên bản cũ. */
function registerCardHandlers(router: KernelRouter, edits: ReturnType<typeof createEdits>, self: ReturnType<typeof createSelfWork>, control: RunControl, settled: (projectId: string) => Promise<void>): void {
  const done = async <T>(projectId: string, work: Promise<T>): Promise<T> => {
    const out = await work;
    return settled(projectId).then(() => out);
  };
  const ok = async (projectId: string, work: Promise<void>) => (await done(projectId, work), OK);
  router.handle('board.card.save', (input) => done(input.projectId, edits.saveCard(input)));
  router.handle('board.card.move', (input) => ok(input.projectId, edits.moveCard(input)));
  router.handle('board.card.comment', (input) => ok(input.projectId, edits.comment(input)));
  router.handle('board.card.review', (input) => ok(input.projectId, edits.review(input)));
  const start = control.tracked((input: ApiParsedInput<'board.card.start'>) => self.start(input));
  router.handle('board.card.start', (input) => done(input.projectId, start(input)));
  router.handle('board.card.release', (input) => ok(input.projectId, self.release(input)));
  router.handle('board.card.setPrLink', (input) => ok(input.projectId, self.setPrLink(input)));
  router.handle('board.sprint.open', (input) => done(input.projectId, edits.openSprint(input)));
  router.handle('board.sprint.close', (input) => ok(input.projectId, edits.closeSprint(input)));
}

/** Lập sprint (R36, R37, R40, R41) và tạo thẻ từ danh sách nháp (R45): bản nháp chỉ ở máy này cho tới lúc đưa đi. Project phải đang ghép, nếu không thì không có thẻ nào để chọn. */
function registerPlanHandlers(router: KernelRouter, deps: BoardDeps, connection: Connection, send: Send): PlanStore & { close(): void } {
  const plans = createPlanStore({ ...router.services, member: () => deps.settings.get().joined?.memberId ?? null });
  const changed = (projectId: string): void => router.publish('board', [{ type: 'plan', projectId }]);
  router.handle('board.plan.get', ({ projectId }) => ({ current: plans.get(projectId) }));
  router.handle('board.plan.save', ({ projectId, planRev, plan }) => {
    linkedStation(deps, projectId);
    const saved = plans.save(projectId, planRev, plan);
    return changed(projectId), saved;
  });
  router.handle('board.plan.discard', ({ projectId, planRev }) => (plans.discard(projectId, planRev), changed(projectId), OK));
  const port = {
    async board(projectId: string) {
      const stationId = linkedStation(deps, projectId);
      return { stationId, board: await connection.use((c) => c.board(stationId)) };
    },
    send,
    onError: (err: unknown) => deps.onError?.(err),
  };
  const sender = createPlanSender(router.services, plans, { ...port, changed });
  router.handle('board.plan.send', ({ projectId, planRev, into }) => sender.send(projectId, planRev, into));
  router.handle('board.plan.resume', ({ projectId, planRev }) => sender.resume(projectId, planRev));
  const drafts = createDraftSender(router.services, { ...port, changed: (projectId, source) => router.publish('board', [{ type: 'drafts', projectId, source }]) });
  router.handle('board.drafts.get', ({ projectId, source }) => ({ send: drafts.get(projectId, source) }));
  router.handle('board.drafts.create', (input) => drafts.create(input));
  return { ...plans, close: () => (sender.close(), drafts.close()) };
}

function registerViewHandlers(router: KernelRouter, view: ReturnType<typeof createBoardView>, accept: ReturnType<typeof createAccept>, changed: (projectId: string, cardId: null) => void): void {
  router.handle('board.get', (input) => view.get(input));
  router.handle('board.card', ({ projectId, cardId }) => view.card(projectId, cardId));
  router.handle('board.acceptPreview', ({ projectId }) => accept.preview(projectId));
  router.handle('board.card.accept', (input) => accept.accept(input).then((out) => (changed(input.projectId, null), out)));
}

/** `changed`: trạng thái tạm dừng vừa đổi. */
function registerRunHandlers(router: KernelRouter, control: RunControl, taker: Taker, changed: () => void): void {
  router.handle('board.pause', () => (control.pause(), changed(), OK));
  router.handle('board.resume', () => (control.resume(), taker.reconsider(), changed(), OK));
  router.handle('board.stopAll', () => control.stopAll().finally(changed));
}

/** Thẻ bị trả lại thì lần nhận cũng mất (R11), nhưng tin của trạm có thể đã tới trước đó: báo để màn hình hiện lại nút nhận. */
function watchReleased({ bus }: KernelRouter['services'], changed: (projectId: string, cardId: string) => void): () => void {
  return bus.subscribe((events) => {
    for (const e of events) {
      if (e.type !== 'board_card_released') continue;
      const { projectId, cardId } = e.payload as DomainEventPayloads['board_card_released'];
      changed(projectId, cardId);
    }
  });
}

/** Trả hàm dừng; gọi khi tắt engine. */
export function registerBoardHandlers(router: KernelRouter, deps: BoardDeps): () => void {
  const { services } = router;
  const cache = createCache(services);
  const links = createLinks(services, forgetAccept(services));
  const held = createHeld(deps, cache, links);
  const status = (): BoardStatus => ({
    ...connection.view(),
    syncedAt: Math.max(connection.view().syncedAt ?? 0, cache.syncedAt() ?? 0) || null,
    unsent: outbox.count(),
    waiting: taker.waiting(),
    ...control.counts(),
    held: links.opened().length,
  });
  let shownHeld = 0;
  const publishStatus = (): void => {
    shownHeld = links.opened().length;
    router.publish('board', [{ type: 'status', status: status() }]);
  };
  const publishChanged = (projectId: string, cardId: string | null): void => {
    router.publish('board', [{ type: 'changed', projectId, cardId }]);
    if (links.opened().length !== shownHeld) publishStatus();
    taker.kick();
  };
  const connection: Connection = createConnection({
    ...deps, now: () => services.now(), onChange: () => (publishStatus(), taker.kick()), onDrop: () => mirror.pause(),
    onPolled: () => (mirror.resume(), outbox.wake(), notes?.wake(), void claims.recover()),
    async onRevoked() {
      await membership.revoked();
      publishStatus();
      router.publish('board', [{ type: 'notice', notice: 'key_revoked', projectId: null, cardId: null }]);
    },
  });
  const send = createSend(connection, () => services.now(), (input, seq) => mirror.expect(input, seq));
  const plans = registerPlanHandlers(router, deps, connection, send);
  const membership = createMembership(services, deps, connection, cache, plans);
  const outbox = createOutbox(services, links, {
    send: (id, command) => connection.use((c) => c.command(id, command)),
    onChange: publishStatus,
    lostBy: held.lostBy,
    onExpired: (projectId, cardId, notice) => router.publish('board', [{ type: 'notice', notice, projectId, cardId }]),
    onBroken: (cardId, reason) => deps.onError?.(new Error(`board: bỏ một tin hỏng trong hàng chờ của thẻ ${cardId} (${reason})`)),
  });
  const track = createTrack(services, links, outbox, publishChanged);
  const claims = createClaims(services, links, outbox, async (input, id) => claimed(await send('card.claim', input, id)), track.follow);
  const projects = createProjectLinks(services, deps, connection, send, { cache, plans });
  const notesChanged = (projectId: string): void => router.publish('board', [{ type: 'notes', projectId }]);
  const mirror = createMirror(cache, deps, connection, { now: () => services.now(), notes: notesChanged, changed: (id, cardId) => (publishChanged(id, cardId), held.doubtful(id).forEach(track.recheck)) });
  const notes = createBoardNotes(services, deps, { connection, links, mirror, onChange: publishStatus });
  const accept = createAccept(services, deps, mirror);
  const view = createBoardView(services, deps, { mirror, connection, accept, track, skipped: (card) => taker.skipped(card) });
  const startAgent = createStart(services, deps, { links, accept, outbox, claims, track, returned: createReturned(services, deps, connection, publishChanged) });
  const self = createSelfWork(services, deps, { links, mirror, send, claims, startAgent, track, forgetAccept: forgetAccept(services), changed: publishChanged });
  const control = createRunControl(services, deps);
  const taker = createTaker({ services, deps, connection, ...takePorts(mirror, accept), start: control.tracked((input) => self.start(input, 'system')), onChange: publishStatus, onCard: publishChanged });

  router.handle('board.status', status);
  router.handle('board.probe', (input) => membership.probe(input));
  router.handle('board.confirmCert', async (input) => (await membership.confirmCert(input), OK));
  router.handle('board.join', (input) => membership.join(input));
  router.handle('board.leave', async () => (await membership.leave(), publishStatus(), OK));
  router.handle('board.projects', ({ projectId }) => projects.list(projectId));
  router.handle('board.linkProject', async (input) => {
    await projects.link(input);
    mirror.close(input.projectId);
    notes?.sync();
    return publishChanged(input.projectId, null), OK;
  });
  registerViewHandlers(router, view, accept, publishChanged);
  registerCardHandlers(router, createEdits(deps, send), self, control, mirror.settled);
  registerSprintNotes(router, { use: connection.use, linked: (projectId) => void linkedStation(deps, projectId), changed: notesChanged, content: deps.notes?.content ?? ((c) => c), lesson: deps.notes?.lesson ?? ((l) => l) });
  registerRunHandlers(router, control, taker, () => (publishStatus(), taker.kick()));

  // Lần ngắt trước chưa xoá được tệp khoá ở main thì xoá nốt.
  if (deps.settings.get().joined === null && deps.key.current() !== null) void deps.key.clear();
  const offs = [dropRemovedProjects(services, deps, { cache, plans, mirror }), watchReleased(services, publishChanged), control.watch(publishStatus)];
  deps.settings.onEdited(() => (connection.refresh(), taker.kick()));
  track.resume();
  connection.restart();
  return () => [...offs, plans.close, taker.close, mirror.stop, track.stop, outbox.close, () => notes?.close(), connection.close, cache.flush].forEach((stop) => stop());
}
