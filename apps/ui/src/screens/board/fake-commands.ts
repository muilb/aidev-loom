// Lệnh ghi thẻ và sprint của engine giả (F17 §6; T-17-18): chuyển thẻ theo đúng `checkMove` của contracts.
import { checkMove, SUGGESTED_CRITERIA_FIELD, type ApiInput, type Card, type CardState, type MoveFacts } from '@aidev/contracts';
import { FAKE_DEVICES, FAKE_NOW, fakeCard, fakeClaim } from './fake-data.ts';
import { fail, ME, notFound, ok, type Handlers, type Store } from './fake-store.ts';

export function createWriter(s: Store) {
  const { boardOf, cardOf, changed, logOf, newId, writable } = s;
  /** Ghi thẻ: kiểm số bản (R28), tăng số bản, thêm một dòng lịch sử (R34). */
  const write = (projectId: string, cardId: string, expectedRev: number | null, action: string, patch: Partial<Card>, by: { reason?: string; memberId?: string; fromAi?: boolean } = {}) => {
    const row = cardOf(projectId, cardId);
    if (expectedRev !== null && row.card.rev !== expectedRev) fail('card_changed');
    const from = row.card.state;
    row.card = { ...row.card, ...patch, rev: row.card.rev + 1, updatedAt: FAKE_NOW };
    const moved = patch.state !== undefined && patch.state !== from ? { from, to: patch.state } : null;
    logOf(cardId).history.push({
      seq: ++boardOf(projectId).seq, at: FAKE_NOW, memberId: by.memberId ?? ME, deviceId: FAKE_DEVICES.anPc, action, fields: [...Object.keys(patch), ...(by.fromAi ? [SUGGESTED_CRITERIA_FIELD] : [])], moved, reason: by.reason ?? null,
    });
    changed(projectId);
    return row;
  };
  const move = (i: { projectId: string; cardId: string; expectedRev: number }, to: CardState, facts: MoveFacts, patch: Partial<Card> = {}) => {
    writable();
    const row = cardOf(i.projectId, i.cardId);
    if (row.card.rev !== i.expectedRev) fail('card_changed');
    const r = checkMove(row.card, to, ME, { hasOpenSprint: boardOf(i.projectId).sprints.some((s) => s.state === 'open'), ...facts });
    if (!r.ok) fail(r.refusal === 'claimed' ? 'card_claimed' : r.refusal === 'claim_expired' || r.refusal === 'not_accepted' ? r.refusal : 'transition_not_allowed');
    write(i.projectId, i.cardId, i.expectedRev, 'card.move', { ...patch, state: to }, facts.reason ? { reason: facts.reason } : {});
    return row;
  };
  const openSprint = (projectId: string, draft: ApiInput<'board.sprint.open'>['sprint']) => {
    const board = boardOf(projectId);
    if (board.sprints.some((s) => s.state === 'open')) fail('sprint_already_open');
    const id = newId('S');
    board.sprints.push({ ...draft, id, projectId: board.project.id, state: 'open' });
    changed(projectId);
    return id;
  };
  return { move, openSprint, write };
}
type Writer = ReturnType<typeof createWriter>;

export function cardHandlers(s: Store, { move, write }: Writer) {
  const { accepted, acceptOf, boardOf, cardOf, changed, contentHash, logOf, newId, sessions, writable } = s;
  return {
    'board.card.save': (i) => {
      writable();
      if ('cardId' in i) return (write(i.projectId, i.cardId, i.expectedRev, 'card.update', i.draft, { fromAi: i.suggested !== undefined }), { id: i.cardId });
      const board = boardOf(i.projectId);
      const number = Math.max(0, ...board.cards.map((c) => c.card.number)) + 1;
      const row = fakeCard(number, { ...i.draft, projectId: board.project.id });
      board.cards.push(row);
      changed(i.projectId);
      return { id: row.card.id };
    },
    'board.card.move': (i) => {
      if ('to' in i) {
        const sprintId = boardOf(i.projectId).sprints.find((s) => s.state === 'open')?.id ?? null;
        const row = move(i, i.to, { confirmed: i.to === 'cancelled' }, i.to === 'ready' ? { sprintId } : {});
        if (i.to === 'cancelled') row.claim = null;
        return ok;
      }
      writable();
      const { card } = cardOf(i.projectId, i.cardId);
      const column = boardOf(i.projectId).cards.map((c) => c.card).filter((c) => c.state === card.state && c.id !== card.id).sort((a, b) => a.position - b.position);
      column.splice(i.afterId === null ? 0 : column.findIndex((c) => c.id === i.afterId) + 1, 0, card);
      column.forEach((c, position) => (c.position = position));
      changed(i.projectId);
      return ok;
    },
    'board.card.comment': ({ projectId, cardId, text }) => {
      writable();
      cardOf(projectId, cardId);
      logOf(cardId).comments.push({ id: newId('T'), cardId, memberId: ME, at: FAKE_NOW, text, fromStaleClaim: false });
      changed(projectId);
      return ok;
    },
    'board.card.accept': ({ projectId, items }) => {
      const fresh = items.filter((i) => contentHash(cardOf(projectId, i.cardId).card) === i.contentHash);
      for (const i of fresh) accepted.set(i.cardId, i.contentHash);
      changed(projectId);
      return { accepted: fresh.map((i) => i.cardId), changed: items.filter((i) => !fresh.includes(i)).map((i) => i.cardId) };
    },
    'board.card.start': (i) => {
      const before = cardOf(i.projectId, i.cardId);
      const row = move(i, 'doing', { accepted: acceptOf(before.card) === 'accepted', claimFree: before.claim === null });
      row.claim = fakeClaim();
      if (row.card.mode === 'agent') sessions.set(i.cardId, newId('T'));
      return { sessionId: sessions.get(i.cardId) ?? null };
    },
    'board.card.release': (i) => {
      const row = move(i, 'ready', { reason: i.reason, lostContact: cardOf(i.projectId, i.cardId).claim?.lost === true });
      row.claim = null;
      // Thẻ bị trả lại phải nhận lại (R11).
      accepted.delete(i.cardId);
      return ok;
    },
    'board.card.setPrLink': ({ projectId, cardId, prUrl }) => {
      const { card, claim } = cardOf(projectId, cardId);
      move({ projectId, cardId, expectedRev: card.rev }, 'review', { prUrl, holdsClaim: claim?.deviceId === FAKE_DEVICES.anPc }, { prUrl }).claim = null;
      return ok;
    },
    'board.card.review': (i) => {
      if (i.verdict === 'done') return (move(i, 'done', { confirmed: true }), ok);
      const { card } = cardOf(i.projectId, i.cardId);
      move(i, 'ready', { reason: i.reason }, { prUrl: null, rework: card.prUrl === null ? card.rework : [...card.rework, { reason: i.reason, prUrl: card.prUrl }] });
      return ok;
    },
  } satisfies Partial<Handlers>;
}

export function sprintHandlers(s: Store, { openSprint, write }: Writer) {
  const { boardOf, cardOf, writable } = s;
  return {
    'board.sprint.open': ({ projectId, sprint }) => (writable(), { id: openSprint(projectId, sprint) }),
    'board.sprint.close': ({ projectId, sprintId, next, toBacklog, toNext }) => {
      writable();
      const board = boardOf(projectId);
      const sprint = board.sprints.find((s) => s.id === sprintId) ?? notFound();
      const left = board.cards.filter((c) => c.card.sprintId === sprintId && !['done', 'cancelled'].includes(c.card.state)).map((c) => c.card.id);
      const named = [...toBacklog, ...toNext];
      if (named.length !== left.length || left.some((id) => !named.includes(id))) fail('sprint_cards');
      // Owner chốt 2026-12-29: thẻ đang làm, chờ review chỉ sang sprint sau.
      if (toBacklog.some((id) => ['doing', 'review'].includes(cardOf(projectId, id).card.state))) fail('sprint_cards');
      sprint.state = 'closed';
      const nextSprint = next === null ? null : openSprint(projectId, next);
      for (const id of toBacklog) write(projectId, id, null, 'sprint.close', { state: 'backlog', sprintId: null }).claim = null;
      for (const id of toNext) write(projectId, id, null, 'sprint.close', { sprintId: nextSprint });
      return ok;
    },
  } satisfies Partial<Handlers>;
}
