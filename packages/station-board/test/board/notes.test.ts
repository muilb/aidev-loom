// T-17-99: trạm giữ ghi nhớ của sprint (F17 R50–R52; phần trạm của AC-17-65, AC-17-66, AC-17-67).
import { type StationNote, type StationNoteCommandInput, type StationNoteCommandName, StationNoteReplySchema, type StationNoteReply, STATION_NOTE_LIMITS, SprintNotesSchema, StationNoteLogSchema } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { applyNoteCommand } from '../../src/notes/apply.ts';
import { purgeNotes, readNoteLog, readSprintNotes } from '../../src/notes/store.ts';
import { newId } from '../../src/store/ids.ts';
import { AN, BINH, draft as cardDraft, sprint, station } from './station.ts';

const DAY = 24 * 60 * 60 * 1000;
const CHI = { memberId: '3'.padStart(26, '0'), deviceId: '13'.padStart(26, '0') };
const content = { outcome: 'failure' as const, title: 'Hai tab cùng refresh', what: 'một tab mất phiên', why: 'gọi thẳng endpoint', next: 'qua TokenService', paths: ['src/auth/token.ts'], tags: ['auth'] };
const PR = 'https://github.com/o/r/pull/7';

function setup() {
  const s = station();
  s.db.prepare("INSERT INTO members (id, name, created_at) VALUES (?, 'Chi', 1)").run(CHI.memberId);
  s.db.prepare("INSERT INTO devices (id, member_id, name, key_hash, created_at) VALUES (?, ?, 'Máy Chi', 'Chi', 1)").run(CHI.deviceId, CHI.memberId);
  const sprintId = s.openSprint();
  const cardId = s.newCard().id;
  const raw = (who: typeof AN, name: string, input: object, commandId = newId(s.clock.now)): StationNoteReply =>
    StationNoteReplySchema.parse(applyNoteCommand({ db: s.db, now: s.clock.now, author: who }, { commandId, name, input }).reply);
  const send = <N extends StationNoteCommandName>(who: typeof AN, name: N, input: StationNoteCommandInput<N>, commandId?: string) => raw(who, name, input, commandId);
  const code = (r: StationNoteReply) => (r.ok ? 'ok' : r.error.code);
  const draft = (over: Partial<StationNoteCommandInput<'note.add'>> = {}) => ({ noteId: newId(s.clock.now), sprintId, cardId, origin: 'agent' as const, content, stop: null, commit: null, prUrl: null, ...over });
  const add = (over: Partial<StationNoteCommandInput<'note.add'>> = {}, who = AN): StationNote => {
    const reply = send(who, 'note.add', draft(over));
    if (!reply.ok || !reply.notes[0]) throw new Error(JSON.stringify(reply));
    return reply.notes[0];
  };
  const list = () => SprintNotesSchema.parse(readSprintNotes(s.db, sprintId));
  const note = (id: string) => list().notes.find((n) => n.id === id);
  const close = () => s.ok(AN, 'sprint.close', { sprintId, toBacklog: [], toNext: [], next: null });
  const pick = (n: StationNote) => ({ noteId: n.id, rev: n.rev });
  const choose = (n: StationNote, who = AN) => send(who, 'notes.decide', { sprintId, chosen: [{ ...pick(n), merged: [] }], dropped: [] });
  return { ...s, sprintId, cardId, raw, send, code, draft, add, list, note, close, pick, choose };
}

describe('nhận ghi nhớ (R50)', () => {
  it('gửi lại cùng lệnh hay cùng mã → một bản; bước chạy lại thì thay chữ, trừ khi đã có người sửa hoặc muốn giữ', () => {
    const t = setup();
    const draft = t.draft();
    const commandId = newId(1);
    expect(t.send(AN, 'note.add', draft, commandId)).toEqual(t.send(AN, 'note.add', draft, commandId));
    t.send(AN, 'note.add', draft);
    expect(t.list().notes).toMatchObject([{ id: draft.noteId, rev: 1, memberId: AN.memberId, deviceId: AN.deviceId, late: false, edited: false, state: 'open' }]);
    const again = { ...draft, content: { ...content, what: 'chữ của lần chạy sau' } };
    t.send(AN, 'note.add', again);
    expect(t.note(draft.noteId)).toMatchObject({ rev: 2, edited: false, content: { what: 'chữ của lần chạy sau' } });
    expect(t.code(t.send(BINH, 'note.add', draft))).toBe('invalid_input');
    t.send(BINH, 'note.want', { noteId: draft.noteId, want: true });
    expect(t.code(t.send(AN, 'note.add', draft))).toBe('ok');
    expect(t.note(draft.noteId)).toMatchObject({ rev: 2, content: { what: 'chữ của lần chạy sau' } });
  });

  it('đủ 20 mỗi thẻ hoặc 500 mỗi sprint → bỏ cái mới và đếm, gửi lại cùng lệnh không đếm thêm', () => {
    const t = setup();
    for (let i = 0; i < STATION_NOTE_LIMITS.card; i++) t.add();
    const commandId = newId(2);
    for (let i = 0; i < 2; i++) expect(t.code(t.send(AN, 'note.add', t.draft(), commandId))).toBe('limit_reached');
    expect(t.list()).toMatchObject({ refused: 1, notes: { length: 20 } });
    for (let i = STATION_NOTE_LIMITS.card; i < STATION_NOTE_LIMITS.sprint; i++) t.add({ cardId: null });
    expect(t.code(t.send(AN, 'note.add', t.draft({ cardId: null })))).toBe('limit_reached');
    expect(t.list()).toMatchObject({ refused: 2, notes: { length: 500 } });
  });

  it('tới sau khi sprint đóng → vẫn vào đúng sprint đó, có dấu đến muộn; quá 30 ngày → không nhận', () => {
    const t = setup();
    t.close();
    t.ok(AN, 'sprint.open', { projectId: t.projectId, sprint: sprint('Sprint 2') });
    expect(t.add()).toMatchObject({ sprintId: t.sprintId, late: true });
    expect(t.list().closedAt).toBe(1_000);
    t.clock.now += 30 * DAY;
    expect(t.add().late).toBe(true);
    t.clock.now += 1;
    expect(t.code(t.send(AN, 'note.add', t.draft()))).toBe('too_old');
  });

  it('khoá trong chữ được che trước khi lưu; thẻ của project khác, sprint lạ và trường lạ bị từ chối', () => {
    const t = setup();
    const key = `aidst_${'a'.repeat(64)}`;
    expect(JSON.stringify(t.add({ content: { ...content, why: `dùng ${key}` } }))).not.toContain(key);
    const other = t.ok(AN, 'project.create', { key: 'AB', name: 'khác', repoUrl: null }).createdId as string;
    const foreign = t.ok(AN, 'card.create', { projectId: other, draft: cardDraft() }).createdId as string;
    expect(t.code(t.send(AN, 'note.add', t.draft({ cardId: foreign })))).toBe('not_found');
    expect(t.code(t.send(AN, 'note.add', t.draft({ sprintId: newId(5) })))).toBe('not_found');
    expect(t.code(t.raw(AN, 'note.add', { ...t.draft(), sessionId: newId(5) }))).toBe('invalid_input');
    expect(t.code(t.raw(AN, 'note.add', { ...t.draft(), stop: { stepId: null, reason: 'step_failed', loops: 1 } }))).toBe('invalid_input');
  });
});

it('bước chạy lại không đè chữ người khác đã sửa (F15 R34)', () => {
  const t = setup();
  const draft = t.draft();
  t.send(AN, 'note.add', draft);
  t.send(BINH, 'note.save', { noteId: draft.noteId, expectedRev: 1, content: { ...content, what: 'chữ Bình sửa' } });
  expect(t.send(AN, 'note.add', { ...draft, content: { ...content, what: 'chữ của lần chạy sau' } })).toMatchObject({ ok: true, notes: [{ rev: 2, edited: true, content: { what: 'chữ Bình sửa' } }] });
});

describe('sửa và "Muốn giữ" (R51, R52)', () => {
  it('AC-17-67: lần lưu sau dựa trên bản cũ bị từ chối kèm bản mới; "Muốn giữ" không đổi số bản; lịch sử có người và máy', () => {
    const t = setup();
    const n = t.add();
    t.send(BINH, 'note.want', { noteId: n.id, want: true });
    t.send(CHI, 'note.want', { noteId: n.id, want: true });
    expect(t.send(BINH, 'note.save', { noteId: n.id, expectedRev: 1, content: { ...content, why: 'bản của Bình' } }).ok).toBe(true);
    expect(t.send(AN, 'note.save', { noteId: n.id, expectedRev: 1, content: { ...content, why: 'bản của An' } }))
      .toMatchObject({ ok: false, error: { code: 'note_changed' }, notes: [{ rev: 2, edited: true, wantedBy: [BINH.memberId, CHI.memberId], content: { why: 'bản của Bình' } }] });
    t.send(CHI, 'note.want', { noteId: n.id, want: false });
    expect(t.note(n.id)?.wantedBy).toEqual([BINH.memberId]);
    expect(StationNoteLogSchema.parse(readNoteLog(t.db, n.id)).map((e) => [e.action, e.memberId, e.fields])).toEqual([
      ['note.want', CHI.memberId, ['unwant']], ['note.save', BINH.memberId, ['why']], ['note.want', CHI.memberId, ['want']], ['note.want', BINH.memberId, ['want']],
      ['note.add', AN.memberId, Object.keys(content)],
    ]);
  });
});

describe('chốt (R52)', () => {
  it('AC-17-65: hai người muốn giữ, người thứ ba giữ một, bỏ một → ghi đúng người chốt; chốt lần nữa bị từ chối', () => {
    const t = setup();
    const [a, b, c] = [t.add(), t.add(), t.add()];
    t.send(AN, 'note.want', { noteId: a.id, want: true });
    t.send(BINH, 'note.want', { noteId: b.id, want: true });
    t.close(); // "Chọn sau": sprint đóng, danh sách còn và chốt được sau.
    expect(t.list().notes.map((n) => n.wantedBy.length)).toEqual([1, 1, 0]);
    t.clock.now += DAY;
    expect(t.send(CHI, 'notes.decide', { sprintId: t.sprintId, chosen: [{ ...t.pick(a), merged: [] }], dropped: [t.pick(b)] }).ok).toBe(true);
    const by = { decidedBy: CHI.memberId, decidedAt: t.clock.now };
    expect(t.list().notes).toMatchObject([{ state: 'chosen', ...by }, { state: 'dropped', ...by }, { id: c.id, state: 'open', decidedBy: null }]);
    expect(t.send(AN, 'notes.decide', { sprintId: t.sprintId, chosen: [{ ...t.pick(b), merged: [] }], dropped: [t.pick(c)] }))
      .toMatchObject({ error: { code: 'already_decided' }, notes: [{ id: b.id, state: 'dropped' }] });
    expect(t.note(c.id)?.state).toBe('open');
    expect(t.code(t.send(AN, 'note.want', { noteId: b.id, want: true }))).toBe('already_decided');
  });

  it('AC-17-67: một ghi nhớ bị sửa ngay trước lúc chốt → không chốt ghi nhớ nào, xem bản mới rồi mới chốt được; gộp thì ghi vào bài học gốc', () => {
    const t = setup();
    const [a, b] = [t.add(), t.add()];
    t.send(BINH, 'note.save', { noteId: b.id, expectedRev: 1, content: { ...content, title: 'Đã sửa' } });
    const decide = (rev: number) => t.send(AN, 'notes.decide', { sprintId: t.sprintId, chosen: [{ ...t.pick(a), merged: [{ noteId: b.id, rev }] }], dropped: [] });
    expect(decide(1)).toMatchObject({ error: { code: 'note_changed' }, notes: [{ id: b.id, rev: 2 }] });
    expect(t.list().notes.map((n) => n.state)).toEqual(['open', 'open']);
    expect(decide(2).ok).toBe(true);
    expect(t.list().notes).toMatchObject([{ state: 'chosen', mergedInto: null }, { state: 'chosen', mergedInto: a.id }]);
    expect(t.code(t.send(AN, 'notes.decide', { sprintId: t.sprintId, chosen: [], dropped: [] }))).toBe('invalid_input');
  });

  it('AC-17-66: máy không tạo được PR → bài học vẫn đã chọn, máy khác tạo được; có link rồi thì không ai tạo lần hai', () => {
    const t = setup();
    const a = t.add();
    const noteIds = [a.id];
    expect(t.code(t.send(AN, 'lessons.begin', { noteIds }))).toBe('invalid_input');
    t.choose(a);
    expect(t.send(AN, 'lessons.begin', { noteIds })).toMatchObject({ ok: true, notes: [{ making: { deviceId: AN.deviceId } }] });
    expect(t.code(t.send(BINH, 'lessons.begin', { noteIds }))).toBe('pr_taken');
    t.send(AN, 'lessons.end', { noteIds, prUrl: null });
    expect(t.note(a.id)).toMatchObject({ state: 'chosen', making: null, lessonPrUrl: null });
    expect(t.send(BINH, 'lessons.begin', { noteIds }).ok).toBe(true);
    expect(t.code(t.send(AN, 'lessons.end', { noteIds, prUrl: null })), 'không nhả việc của máy khác').toBe('pr_taken');
    expect(t.note(a.id)?.making?.deviceId).toBe(BINH.deviceId);
    for (let i = 0; i < 2; i++) expect(t.send(BINH, 'lessons.end', { noteIds, prUrl: PR })).toMatchObject({ ok: true, notes: [{ lessonPrUrl: PR, making: null }] });
    for (const who of [AN, BINH]) expect(t.send(who, 'lessons.begin', { noteIds })).toMatchObject({ error: { code: 'pr_taken' }, notes: [{ lessonPrUrl: PR }] });
    expect(t.code(t.send(AN, 'note.save', { noteId: a.id, expectedRev: a.rev, content }))).toBe('pr_taken');
  });

  it('R52: máy tạo PR quá hạn rồi mới báo link, lúc máy khác đã giữ việc → nhận link đó, máy kia biết và không ghi được link thứ hai', () => {
    const t = setup();
    const a = t.add();
    const noteIds = [a.id];
    t.choose(a);
    t.send(AN, 'lessons.begin', { noteIds });
    t.clock.now += STATION_NOTE_LIMITS.prMinutes * 60_000;
    t.send(BINH, 'lessons.begin', { noteIds });
    const late = applyNoteCommand({ db: t.db, now: t.clock.now, author: AN }, { commandId: newId(9), name: 'lessons.end', input: { noteIds, prUrl: PR } });
    // `projectId` có giá trị thì trạm báo cho mọi app đang mở, kể cả máy đang giữ.
    expect(late).toMatchObject({ projectId: t.projectId, reply: { ok: true, notes: [{ lessonPrUrl: PR, making: null }] } });
    for (const input of [{ noteIds, prUrl: 'https://github.com/o/r/pull/8' }, { noteIds, prUrl: null }]) {
      expect(t.send(BINH, 'lessons.end', input)).toMatchObject({ error: { code: 'pr_taken' }, notes: [{ lessonPrUrl: PR }] });
    }
    expect(t.code(t.send(BINH, 'lessons.begin', { noteIds }))).toBe('pr_taken');
  });

  it('R52: đang có máy tạo PR thì chưa ai sửa được bài học, kể cả máy đó; hết hạn giữ thì sửa được', () => {
    const t = setup();
    const a = t.add();
    t.choose(a);
    t.send(AN, 'lessons.begin', { noteIds: [a.id] });
    const edit = { noteId: a.id, expectedRev: a.rev, content: { ...content, why: 'sửa giữa chừng' } };
    for (const who of [BINH, AN]) expect(t.send(who, 'note.save', edit)).toMatchObject({ error: { code: 'pr_taken' }, notes: [{ content: { why: content.why } }] });
    t.clock.now += STATION_NOTE_LIMITS.prMinutes * 60_000;
    expect(t.send(BINH, 'note.save', edit).ok).toBe(true);
  });

  it('R52: lần chốt có ghi nhớ của sprint khác → từ chối, không chốt ghi nhớ nào', () => {
    const t = setup();
    const a = t.add();
    t.close();
    const next = t.ok(AN, 'sprint.open', { projectId: t.projectId, sprint: sprint('Sprint 2') }).createdId as string;
    const b = t.add({ sprintId: next });
    expect(t.code(t.send(AN, 'notes.decide', { sprintId: next, chosen: [{ ...t.pick(b), merged: [t.pick(a)] }], dropped: [] }))).toBe('not_found');
    expect([t.note(a.id)?.state, SprintNotesSchema.parse(readSprintNotes(t.db, next)).notes[0]?.state]).toEqual(['open', 'open']);
  });

  it('máy đang tạo PR bị tắt → hết hạn giữ thì máy khác tạo được; sửa ở màn xem trước được giữ lại', () => {
    const t = setup();
    const a = t.add();
    t.choose(a);
    expect(t.send(AN, 'note.save', { noteId: a.id, expectedRev: 1, content, lesson: { id: 'hai-tab-refresh', type: 'pitfall' } })).toMatchObject({ notes: [{ rev: 2, edited: false, lesson: { type: 'pitfall' } }] });
    t.send(AN, 'lessons.begin', { noteIds: [a.id] });
    t.clock.now += STATION_NOTE_LIMITS.prMinutes * 60_000;
    expect(t.send(BINH, 'lessons.begin', { noteIds: [a.id] }).ok).toBe(true);
  });
});

it('AC-17-66: sau 30 ngày ghi nhớ bị bỏ hay chưa chọn không còn trong DB, kể cả chữ trong lịch sử và câu trả lời đã nhớ; bài học đã chọn còn', () => {
  const t = setup();
  const [a, b] = [t.add(), t.add({ content: { ...content, what: 'chữ phải mất' } })];
  t.add({ cardId: null });
  t.send(BINH, 'note.want', { noteId: b.id, want: true });
  t.send(AN, 'notes.decide', { sprintId: t.sprintId, chosen: [{ ...t.pick(a), merged: [] }], dropped: [t.pick(b)] });
  purgeNotes(t.db, t.clock.now + 90 * DAY);
  expect(t.list().notes, 'sprint còn mở').toHaveLength(3);
  t.close();
  purgeNotes(t.db, t.clock.now + 30 * DAY);
  expect(t.list().notes).toHaveLength(3);
  purgeNotes(t.db, t.clock.now + 30 * DAY + 1);
  expect(t.list().notes.map((n) => n.id)).toEqual([a.id]);
  const tables = t.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all<{ name: string }>().map((r) => r.name);
  expect(tables.filter((name) => JSON.stringify(t.db.prepare(`SELECT * FROM "${name}"`).all()).includes('chữ phải mất'))).toEqual([]);
  expect(readNoteLog(t.db, b.id)).toBeUndefined();
});
