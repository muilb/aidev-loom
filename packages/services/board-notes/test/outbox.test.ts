// T-17-100: hàng chờ gửi ghi nhớ lên trạm (F17 R25, R50; AC-17-64) và điều kiện tự gửi về session (F15 R37).
import type { StationNoteCommandInput, StationNoteReply } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { boardFail, type OutgoingNote } from '@aidev/service-station-link';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { autoSendTo, createNoteOutbox, type NoteOutbox } from '../src/index.ts';

const id = (n: number) => String(n).padStart(26, '0');
const KEY = `aidst_${'ab'.repeat(32)}`;
type Input = StationNoteCommandInput<'note.add'>;
const content: Input['content'] = { outcome: 'failure', title: 'Tiêu đề', what: 'chuyện', why: '', next: '', paths: [], tags: [] };
const note = (n: number, what = 'chuyện'): Input => ({ noteId: id(n), sprintId: id(800), cardId: id(700), origin: 'agent', content: { ...content, what }, stop: null, commit: null, prUrl: null });

const open: NoteOutbox[] = [];
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  open.splice(0).forEach((o) => o.close());
  vi.useRealTimers();
});

/** Trạm giả nhớ mã lệnh và mã ghi nhớ như trạm thật. `lost` = trạm đã nhận nhưng trả lời bị mất. */
function setup() {
  const { db } = kernelEnv();
  // Như migration 019, 020; package dịch vụ không import adapters/store, ở đó có test với DB thật.
  db.exec(`PRAGMA foreign_keys = ON; CREATE TABLE memory_notes (id TEXT PRIMARY KEY);
    CREATE TABLE board_note_outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, command_id TEXT NOT NULL UNIQUE, note_id TEXT NOT NULL REFERENCES memory_notes(id) ON DELETE CASCADE,
      input_json TEXT NOT NULL, by_user INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, last_error TEXT);`);
  const local = (n: number) => db.prepare('INSERT INTO memory_notes (id) VALUES (?)').run(id(n));
  const s = { seen: new Set<string>(), notes: new Map<string, string>(), calls: [] as string[], old: false, fail: {} as Record<string, unknown>, allowed: true as boolean | null, hold: null as Promise<void> | null, refuse: null as 'limit_reached' | null, lost: false, sent: [] as string[], refused: [] as string[], changes: 0 };
  const start = (): NoteOutbox => {
    const o = createNoteOutbox({ db, now: () => Date.now() }, {
      allowed: async () => (await s.hold, s.allowed ?? Promise.reject(new Error('chưa đọc được'))),
      send(commandId: string, command: OutgoingNote): Promise<StationNoteReply | null> {
        const { noteId, content: c } = command.input as Input;
        s.calls.push(c.what);
        if (s.fail[noteId] ?? s.fail['*']) return Promise.reject((s.fail[noteId] ?? s.fail['*']) as Error);
        if (s.old) return Promise.resolve(null);
        if (s.refuse) return Promise.resolve({ ok: false, error: { code: s.refuse }, notes: [] });
        if (!s.seen.has(commandId)) s.notes.set(noteId, c.what);
        s.seen.add(commandId);
        return s.lost ? Promise.reject(boardFail('conflict', 'station_offline')) : Promise.resolve({ ok: true, notes: [] });
      },
      onSent: (n) => void s.sent.push(n), onRefused: (n, code) => void s.refused.push(`${n.slice(-1)} ${code}`), onChange: () => void s.changes++,
    });
    open.push(o);
    return o;
  };
  const rows = () => db.prepare('SELECT count(*) AS n FROM board_note_outbox').get<{ n: number }>()?.n;
  return { db, s, local, start, box: start(), rows, run: (ms = 0) => vi.advanceTimersByTimeAsync(ms) };
}

it('AC-17-64: mất mạng lúc gửi, tắt app rồi mở lại, trả lời bị mất → lên trạm đúng một lần', async () => {
  const t = setup();
  t.local(1);
  t.s.fail['*'] = boardFail('conflict', 'station_offline');
  t.box.enqueue(note(1));
  await t.run();
  expect([t.s.notes.size, t.rows(), t.box.state()]).toEqual([0, 1, { waiting: 1, stationOld: false }]);
  t.box.close();
  const box = t.start();
  t.s.fail = {};
  t.s.lost = true;
  box.wake();
  await t.run();
  expect(t.rows(), 'chưa biết trạm đã nhận').toBe(1);
  t.s.lost = false;
  box.wake();
  await t.run();
  expect([[...t.s.notes], t.s.seen.size, t.s.sent, t.rows()]).toEqual([[[id(1), 'chuyện']], 1, [id(1)], 0]);
});

it('AC-17-64, R50: trạm cũ → giữ ở hàng chờ và nói trạm cần cập nhật; trạm cập nhật xong thì gửi', async () => {
  const t = setup();
  t.local(1);
  t.s.old = true;
  t.box.enqueue(note(1));
  await t.run();
  expect([t.s.notes.size, t.box.state()]).toEqual([0, { waiting: 1, stationOld: true }]);
  t.s.old = false;
  await t.run(30_000);
  expect([t.s.notes.size, t.box.state()]).toEqual([1, { waiting: 0, stationOld: false }]);
});

it('chữ mới thay chữ chưa gửi; chữ đã thử gửi thì gửi tiếp bản cũ rồi tới bản mới, cùng một mã ghi nhớ', async () => {
  const t = setup();
  t.local(1);
  t.box.enqueue(note(1, 'a'));
  t.box.enqueue(note(1, 'b'));
  t.s.fail['*'] = boardFail('conflict', 'station_offline');
  await t.run();
  t.box.enqueue(note(1, 'c'));
  t.box.enqueue(note(1, 'd'));
  expect([t.rows(), t.box.state().waiting]).toEqual([2, 1]);
  t.s.fail = {};
  await t.run();
  expect([t.s.calls, [...t.s.notes]]).toEqual([['b', 'b', 'd'], [[id(1), 'd']]]);
});

it('một ghi nhớ gặp lỗi của trạm thì thử lại thưa dần, ghi nhớ khác vẫn đi; trạm từ chối thì bỏ khỏi hàng và báo', async () => {
  const t = setup();
  for (const n of [1, 2, 3]) t.local(n);
  t.s.fail[id(1)] = new Error('hỏng');
  t.box.enqueue(note(1, 'x'));
  t.box.enqueue(note(2, 'y'));
  await t.run();
  expect([t.s.sent, t.s.calls]).toEqual([[id(2)], ['x', 'y']]);
  await t.run(1000);
  await t.run(3000);
  expect(t.s.calls.filter((c) => c === 'x')).toHaveLength(3);
  t.s.fail = {};
  t.s.refuse = 'limit_reached';
  await t.run(10_000);
  expect([t.s.refused, t.rows()]).toEqual([['1 limit_reached'], 0]);
});

it('bỏ ghi nhớ trước khi gửi → không gửi; xoá hẳn ở máy thì lệnh chờ mất theo', async () => {
  const t = setup();
  t.local(1);
  t.local(2);
  t.box.enqueue(note(1));
  t.box.enqueue(note(2));
  t.box.forget(id(1));
  t.db.prepare('DELETE FROM memory_notes WHERE id = ?').run(id(2));
  await t.run();
  expect([t.s.calls, t.rows()]).toEqual([[], 0]);
});

it('R37: bỏ hay sửa ghi nhớ sau một lần gửi hỏng → bản cũ không bao giờ lên trạm; gửi lại thì chỉ bản mới đi', async () => {
  const t = setup();
  t.local(1);
  t.s.fail['*'] = boardFail('conflict', 'station_offline');
  t.box.enqueue(note(1, 'cũ'));
  await t.run();
  t.box.enqueue(note(1, 'cũ hơn nữa'));
  t.box.forget(id(1));
  expect(t.rows()).toBe(0);
  t.s.fail = {};
  t.box.enqueue(note(1, 'mới'));
  await t.run(60_000);
  expect([t.s.calls, [...t.s.notes.values()]]).toEqual([['cũ', 'mới'], ['mới']]);
});

it('hỏi lại ngay trước khi gửi: không còn được gửi → bỏ khỏi hàng; chưa biết → chưa gửi, lát nữa hỏi lại; bị huỷ hay đổi chữ trong lúc hỏi thì theo bản mới nhất', async () => {
  const t = setup();
  for (const n of [1, 2, 3]) t.local(n);
  t.s.allowed = false;
  t.box.enqueue(note(1, 'a'));
  await t.run();
  expect([t.s.calls, t.rows(), t.s.refused]).toEqual([[], 0, []]);
  t.s.allowed = null;
  t.box.enqueue(note(2, 'b'));
  await t.run();
  expect([t.s.calls, t.rows()]).toEqual([[], 1]);
  t.s.allowed = true;
  let go = (): void => undefined;
  t.s.hold = new Promise((r) => (go = r));
  await t.run(3_600_000);
  t.box.enqueue(note(2, 'b2'));
  t.box.enqueue(note(3, 'c'));
  t.box.forget(id(3));
  go();
  await t.run();
  expect([t.s.calls, t.rows()]).toEqual([['b2'], 0]);
});

it('INV-23: khoá được che trước khi ghi xuống đĩa; trường ngoài §6 thì không vào hàng chờ', () => {
  const t = setup();
  t.local(1);
  t.box.enqueue(note(1, `dùng ${KEY}`));
  expect(JSON.stringify(t.db.prepare('SELECT * FROM board_note_outbox').all())).not.toContain(KEY);
  expect(() => t.box.enqueue({ ...note(1), finding: 'x' } as never)).toThrow();
});

it('AC-17-64: chỉ session làm thẻ trong một sprint mới tự gửi; ghi nhớ của agent còn phải đạt điều kiện về prompt', () => {
  const claim = { cardId: id(700), sprintId: id(800) };
  const ok = { claim, fromPr: false };
  expect(autoSendTo('agent', ok, 'ok')).toEqual(claim);
  expect(autoSendTo('engine', ok, undefined)).toEqual(claim);
  for (const seen of [undefined, 'summary', 'humanFeedback']) expect(autoSendTo('agent', ok, seen)).toBeNull();
  for (const origin of ['agent', 'engine'] as const) {
    expect([{ claim: null, fromPr: false }, { claim, fromPr: true }, { claim: { ...claim, sprintId: null }, fromPr: false }].map((x) => autoSendTo(origin, x, 'ok'))).toEqual([null, null, null]);
  }
  expect(autoSendTo('user', ok, 'ok')).toBeNull();
});
