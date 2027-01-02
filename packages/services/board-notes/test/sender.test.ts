// T-17-100: vì sao ghi nhớ chưa lên trạm, và lúc nào người dùng bấm được (F15 R37, F17 R50).
import { MEMORY_NOTE_HOLDS, type MemoryNote, type StationNoteCommandInput, type StationNoteReply } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createNoteSender, type NoteSender, type NoteSession } from '../src/index.ts';

const id = (n: number) => String(n).padStart(26, '0');
const [CARD, SPRINT, OPEN] = [id(700), id(800), id(801)];
const PR = 'https://git.example.test/nhom/web/pull/1';
const CLAIM = { cardId: CARD, sprintId: SPRINT };
const made = (n: number, over: Partial<MemoryNote> = {}): MemoryNote => ({
  id: id(n), projectId: id(900), origin: 'agent', state: 'open', rev: 1, edited: false, stop: null, lesson: null, onStation: false, createdAt: 1, decidedAt: null,
  content: { outcome: 'success', title: 'T', what: 'x', why: '', next: '', paths: [], tags: [] }, source: { sessionId: id(1), stepId: 'ghi', cardId: CARD, commit: null, prUrl: null }, ...over,
});

const open: NoteSender[] = [];
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  open.splice(0).forEach((o) => o.close());
  vi.useRealTimers();
});

function setup(o: { notes?: [MemoryNote, string | null][]; session?: NoteSession; linked?: boolean; enabled?: boolean; hold?: Promise<void>; place?: string | null; reply?: StationNoteReply | null } = {}) {
  const { db, router } = kernelEnv();
  db.exec(`CREATE TABLE board_note_outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, command_id TEXT NOT NULL UNIQUE, note_id TEXT NOT NULL,
    input_json TEXT NOT NULL, by_user INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, last_error TEXT);`);
  db.exec(`INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h', '{}', 1);
    INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at) VALUES ('${id(1)}', 1, 'h', 't', '{}', 'running', 0, 0);`);
  const all = new Map((o.notes ?? []).map(([n, auto]) => [n.id, { n, auto }]));
  const sent: StationNoteCommandInput<'note.add'>[] = [];
  const sender = createNoteSender({ db, now: () => Date.now(), bus: router.services.bus, events: router.services.events }, {
    notes: {
      find: (x) => all.get(x)?.n ?? (x === id(1) ? made(1) : undefined),
      sendable: (onStation) => [...all.values()].filter(({ n, auto }) => auto === 'ok' && n.onStation === onStation).map(({ n }) => n),
      autoSend: (x) => all.get(x)?.auto ?? null,
      sent: (x) => void all.set(x, { n: { ...(all.get(x)?.n ?? made(0)), onStation: true }, auto: 'ok' }),
      refused: (x, auto) => void all.set(x, { n: all.get(x)?.n ?? made(0), auto }),
    },
    send: (_id, command) => (sent.push(command.input as never), Promise.resolve(o.reply === undefined ? { ok: true, notes: [] } : o.reply)),
    session: () => o.session ?? { claim: CLAIM, fromPr: false }, linked: () => o.linked ?? true, enabled: async () => (await o.hold, o.enabled ?? true),
    place: (_p, cardId) => (o.place === null ? null : { cardId, sprintId: o.place ?? OPEN }), onChange: () => undefined, onError: (e) => { throw e; },
  });
  open.push(sender);
  const emit = (type: 'board_card_claimed' | 'session_state', payload: object) => router.services.bus.publish([{ type, payload, sessionId: id(1) }] as never);
  const link = (n: number) => {
    const old = all.get(id(n));
    if (old) old.n.source.prUrl = PR;
  };
  const set = (n: number, over: Partial<MemoryNote>) => void Object.assign(all.get(id(n))?.n ?? {}, over);
  const events = () => db.prepare("SELECT actor, session_id AS s, payload_json AS p FROM events WHERE type = 'board_notes_sent' ORDER BY id").all<{ actor: string; s: string | null; p: string }>().map((e) => [e.actor, e.s, JSON.parse(e.p)]);
  return { sender, sent, events, emit, link, set, o, hold: (n: number) => sender.hold(all.get(id(n))?.n ?? made(n)), run: () => vi.advanceTimersByTimeAsync(0) };
}

it('AC-17-64: mở app thì gửi nốt ghi nhớ đủ điều kiện; đang chờ thì nói đang chờ, lên rồi thì không nói gì', async () => {
  const t = setup({ notes: [[made(1), 'ok'], [made(2), 'profile']] });
  expect([t.hold(1), t.hold(2)]).toEqual(['queued', 'repo']);
  await t.run();
  expect(t.sent.map((n) => [n.noteId, n.sprintId, n.cardId])).toEqual([[id(1), SPRINT, CARD]]);
  expect([t.hold(1), t.hold(2), t.events()]).toEqual([undefined, 'repo', [['system', id(1), { count: 1 }]]]);
});

it.each<[string | null, string]>([
  ['memory', 'memory'], ['memoryBlock', 'memory'], ['profile', 'repo'], ['skills', 'repo'], ['project_instructions', 'repo'], ['command', 'repo'], ['changes', 'repo'],
  ['continue_session', 'output'], ['output', 'output'], ['loop', 'output'], ['resumeNote', 'output'], ['summary', 'feedback'], ['feedback', 'feedback'], ['humanFeedback', 'feedback'],
  ['attachments', 'attachments'], ['edited', 'edited'], ['disabled', 'disabled'], ['constructor', 'output'], [null, 'unknown'],
])('bước ghi `%s` → màn hình nói `%s`, và không gửi gì', async (auto, hold) => {
  const t = setup({ notes: [[made(1), auto]] });
  await t.run();
  expect([t.hold(1), t.sent]).toEqual([hold, []]);
  expect(MEMORY_NOTE_HOLDS).toContain(hold);
});

it.each<[string, NoteSession]>([
  ['no_card', { claim: null, fromPr: false }], ['no_sprint', { claim: { cardId: CARD, sprintId: null }, fromPr: false }], ['from_pr', { claim: CLAIM, fromPr: true }],
])('session không đủ điều kiện → `%s`, không tự gửi; người dùng bấm thì vẫn gửi', async (hold, session) => {
  const t = setup({ notes: [[made(1), 'ok']], session });
  await t.run();
  expect([t.hold(1), t.sent]).toEqual([hold, []]);
  t.sender.send(made(1));
  await t.run();
  expect([t.sent.map((n) => n.sprintId), t.events()]).toEqual([[hold === 'from_pr' ? SPRINT : OPEN], [['user', id(1), { count: 1 }]]]);
});

it('trạm không nhận → giữ lý do, không gửi lại; trạm cũ → chờ trạm cập nhật', async () => {
  const full = setup({ notes: [[made(1), 'ok']], reply: { ok: false, error: { code: 'limit_reached' }, notes: [] } });
  await full.run();
  full.sender.sync();
  await full.run();
  expect([full.hold(1), full.sent]).toEqual(['limit_reached', [expect.anything()]]);
  const old = setup({ notes: [[made(1), 'ok']], reply: null });
  await old.run();
  expect(old.hold(1)).toBe('station_old');
});

it('ghi nhớ người gõ, project chưa ghép trạm, chưa có sprint nào', () => {
  const t = setup({ place: null });
  expect(t.sender.hold(made(1, { origin: 'user' }))).toBe('typed');
  expect(() => t.sender.send(made(1, { source: { ...made(1).source, sessionId: null } }))).toThrow(expect.objectContaining({ error: expect.objectContaining({ reason: 'no_open_sprint' }) }));
  const off = setup({ linked: false, notes: [[made(1), 'ok']] });
  expect([off.hold(1), off.sent]).toEqual([undefined, []]);
  expect(() => off.sender.send(made(1))).toThrow(expect.objectContaining({ error: expect.objectContaining({ reason: 'project_not_linked' }) }));
});

it('AC-17-64: bước chạy xong rồi session mới được gắn vào thẻ → gửi ngay lúc gắn; xong session mà có PR thì gửi lại kèm link', async () => {
  const session: NoteSession = { claim: null, fromPr: false };
  const t = setup({ notes: [[made(1), 'ok'], [made(2), 'ok']], session });
  await t.run();
  expect([t.hold(1), t.sent]).toEqual(['no_card', []]);
  session.claim = CLAIM;
  t.emit('board_card_claimed', { projectId: id(900), cardId: CARD, sessionId: id(1) });
  await t.run();
  expect(t.sent.map((n) => n.noteId)).toEqual([id(1), id(2)]);
  t.link(1);
  t.emit('session_state', { from: 'running', to: 'succeeded' });
  await t.run();
  expect(t.sent.slice(2).map((n) => [n.noteId, n.prUrl])).toEqual([[id(1), PR]]);
});

it('R37: lúc gửi mà project đã bỏ ghép, ghi nhớ đã chốt thành bài học hay đã bỏ → không gửi; project tắt ghi nhớ → không tự gửi, người dùng bấm thì vẫn gửi', async () => {
  for (const over of [{ state: 'chosen' }, { state: 'dropped' }] as const) {
    const t = setup({ notes: [[made(1), 'ok']] });
    t.set(1, over);
    await t.run();
    expect(t.sent).toEqual([]);
  }
  const off = setup({ notes: [[made(1), 'ok']] });
  off.o.linked = false;
  await off.run();
  expect(off.sent).toEqual([]);
  // Ghép lại thì gửi tiếp.
  off.o.linked = true;
  off.sender.sync();
  await off.run();
  expect(off.sent).toHaveLength(1);

  const t = setup({ notes: [[made(1), 'ok']], enabled: false });
  await t.run();
  expect([t.hold(1), t.sent]).toEqual(['disabled', []]);
  t.sender.send(made(1));
  await t.run();
  expect(t.sent).toHaveLength(1);
});

it('R37: ghi nhớ tạm đang tắt mà người dùng bấm lúc lệnh tự gửi còn chờ, hay đúng lúc app đang hỏi → lần bấm đó gửi được ngay', async () => {
  const t = setup({ notes: [[made(1), 'ok'], [made(2), 'ok']], enabled: false });
  t.sender.send(made(1));
  let go = (): void => undefined;
  t.o.hold = new Promise((r) => (go = r));
  await t.run();
  expect(t.sent.map((n) => n.noteId)).toEqual([id(1)]);
  t.sender.send(made(2));
  go();
  await t.run();
  expect([t.sent.map((n) => n.noteId), t.events()]).toEqual([[id(1), id(2)], [['user', id(1), { count: 1 }], ['user', id(1), { count: 1 }]]]);
});
