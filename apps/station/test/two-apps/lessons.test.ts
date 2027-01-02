// T-17-103: bài học từ ghi nhớ của sprint, giữa hai máy và trạm thật (F17 R52, F15 R38, R39; AC-17-66 phần engine).
import fs from 'node:fs';
import path from 'node:path';
import type { ApiError, ApiOutput, MemoryLesson, MemoryNoteContent, StationNote } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { type Answer, git, NO_AGENT, PR_URL, type Seat, team } from './agents.ts';
import type { Station } from './office.ts';

type Preview = ApiOutput<'memory.lessons.preview'>;
type Made = ApiOutput<'memory.lessons.createPr'>;
const OPTS = { timeout: 120_000 };
const NEWS = { timeout: 30_000 };
const content = (title: string): MemoryNoteContent => ({ outcome: 'failure', title, what: `chuyện ${title}`, why: 'vì thế', next: 'lần sau', paths: ['src/x.ts'], tags: [] });
const pick = (n: StationNote | undefined) => ({ noteId: n?.id ?? '', rev: n?.rev ?? 0 });
const DAY = String.raw`\d{4}-\d\d-\d\d`;

async function setup(agent?: () => Answer, lessonPr: () => string | null = () => PR_URL) {
  const { station, a, desk } = await team();
  const files = { 'src/x.ts': '1\n' };
  const [b, c] = [await desk({ files, lessonPr, ...(agent && { agent }) }), await desk({ files, name: 'chi@example.invalid' })];
  const sprintId = (await a.app.query<ApiOutput<'board.get'>>('board.get', { projectId: a.projectId })).board?.sprints[0]?.id ?? '';
  for (const s of [b, c]) {
    await s.app.command('settings.update', { general: { language: 'vi' }, agents: { roles: { assistant: { chain: [{ provider: 'fake', model: 'fake-large' }] } } } });
    await s.app.query('board.get', { projectId: s.projectId });
  }
  const add = async (title: string) => (await a.app.command<ApiOutput<'board.note.add'>>('board.note.add', { projectId: a.projectId, sprintId, content: content(title) })).note;
  const notes = [await add('một'), await add('hai'), await add('ba')];
  const on = (s: Seat) => {
    const at = { projectId: s.projectId, sprintId };
    return {
      read: async () => (await s.app.query<ApiOutput<'board.notes'>>('board.notes', at)).sprint?.notes ?? [],
      see: (...lessons: MemoryLesson[]) => s.app.command<Preview>('memory.lessons.preview', { ...at, lessons }),
      make: (p: Preview) => s.app.command<Made>('memory.lessons.createPr', { projectId: s.projectId, batchId: p.batchId, contentHash: p.contentHash }),
      why: async (p: Preview): Promise<ApiError | undefined> => {
        const r = await s.app.engine().dispatch({ apiVersion: 1, id: 'x', kind: 'command', name: 'memory.lessons.createPr', input: { projectId: s.projectId, batchId: p.batchId, contentHash: p.contentHash } } as never) as { error?: ApiError };
        return r.error;
      },
      edit: (noteId: string, expectedRev: number, why: string) => s.app.command('board.note.save', { projectId: s.projectId, noteId, expectedRev, content: { ...content('một'), why } }),
      decide: (input: object) => s.app.command<ApiOutput<'board.notes.decide'>>('board.notes.decide', { ...at, ...input }),
      unfinished: async () => (await s.app.query<ApiOutput<'memory.lessons.unfinished'>>('memory.lessons.unfinished', at)).items.length,
    };
  };
  const choice = { chosen: [{ ...pick(notes[0]), merged: [pick(notes[1])] }], dropped: [pick(notes[2])] };
  const lesson = { noteId: notes[0]?.id ?? '', merged: [notes[1]?.id ?? ''] };
  return { station, a, b, c, sprintId, notes, choice, lesson, A: on(a), B: on(b), C: on(c) };
}
/** Cùng nội dung, cùng một giây thì git ra đúng một commit: người bấm tay không nhanh tới vậy. */
const nextSecond = () => new Promise((done) => setTimeout(done, 1100));
const links = (station: Station) => station.db().prepare('SELECT lesson_pr_url AS url, making_json IS NOT NULL AS making FROM notes ORDER BY rowid').all<{ url: string | null; making: number }>().map((r) => [r.url, r.making]);
/**
 * Remote của máy này từ chối mọi lần đẩy, tới khi gọi `unblock`. Không đổi địa chỉ của origin: app sẽ dừng ở bước kiểm địa chỉ, `git push` không
 * chạy. Hook đếm số lần nó được gọi, để `fails` chắc rằng lỗi đến từ lệnh đẩy.
 */
function blockPush(s: Seat): { fails: (why: Promise<ApiError | undefined>) => Promise<void>; unblock: () => void } {
  const repo = s.app.engine().services.db.prepare('SELECT path FROM projects WHERE id = ?').get<{ path: string }>(s.projectId)?.path ?? '';
  const remote = git(repo, 'remote', 'get-url', 'origin').trim();
  const [hook, tried] = [path.join(remote, 'hooks', 'pre-receive'), path.join(remote, 'da-day')];
  fs.writeFileSync(hook, '#!/bin/sh\necho x >> da-day\nexit 1\n', { mode: 0o755 });
  let seen = 0;
  return {
    async fails(why) {
      const error = await why;
      expect(error).toMatchObject({ code: 'conflict', reason: 'push_failed' });
      expect(error?.details).not.toHaveProperty('cause');
      expect(fs.readFileSync(tried, 'utf8').trim().split('\n')).toHaveLength(++seen);
    },
    unblock: () => fs.rmSync(hook),
  };
}
/** Trạm đã làm nhưng máy không nhận được câu trả lời, hoặc không tới được trạm: bỏ mọi lệnh ghi nhớ sau `skip` lệnh đầu. */
const cut = (station: Station, skip: number) => {
  station.gate.pass = ({ req, res }, next) => (req.method === 'POST' && req.url === '/v1/notes/commands' && skip-- <= 0 ? (res.destroy(), Promise.resolve()) : next());
};

it.skipIf(NO_AGENT)('AC-17-66: một máy chốt, máy khác tạo PR → bài học ghi đúng người chốt, sprint và cả hai ghi nhớ; trạm có link; máy đầu bấm sau thì được chỉ tới PR đó', OPTS, async () => {
  const { station, b, notes, choice, lesson, sprintId, B, C } = await setup();
  const early = await B.see(lesson);
  expect([early.problems, (await B.why(early))?.reason]).toEqual([[], 'not_decided']);

  const decided = await B.decide(choice);
  expect(decided.notes.map((n) => [n.id, n.state, n.mergedInto]).sort()).toEqual([[notes[0]?.id, 'chosen', null], [notes[1]?.id, 'chosen', notes[0]?.id], [notes[2]?.id, 'dropped', null]].sort());
  expect(b.app.engine().services.db.prepare("SELECT actor, payload_json AS p FROM events WHERE type = 'board_lessons_chosen'").all<{ actor: string; p: string }>().map((e) => [e.actor, JSON.parse(e.p)])).toEqual([['user', { sprintId, chosen: 2, dropped: 1 }]]);
  await expect(C.decide(choice)).rejects.toThrow('already_decided');
  // Thiếu ghi nhớ đã gộp thì không phải bài học đã chốt.
  await expect(C.see({ noteId: lesson.noteId })).rejects.toThrow('"state"');

  const [mine, other] = [await B.see(lesson), await C.see(lesson)];
  const text = other.files.at(-1)?.text ?? '';
  expect(text.trimEnd().split('\n').pop()).toMatch(new RegExp(`^Chốt: Bình, ${DAY}\\. Lấy từ: Sprint 1$`));
  expect([mine.files.at(-1)?.text, mine.files.at(-1)?.noteIds]).toEqual([text, [lesson.noteId, ...lesson.merged]]);
  const made = await C.make(other);
  expect(made.prUrl).toBe(PR_URL);
  expect(links(station).slice(0, 1)).toEqual([[PR_URL, 0]]);
  expect(await B.why(mine)).toMatchObject({ reason: 'pr_exists', details: { prUrl: PR_URL } });
  expect(await C.make(other)).toEqual(made);
});

it.skipIf(NO_AGENT)('AC-17-65, AC-17-67: hai người muốn giữ → người thứ ba đóng sprint thấy cả hai dấu, chọn sau; ghi nhớ vừa bị sửa thì chưa chốt được, xem bản mới thì được; trạm ghi đúng người chốt', OPTS, async () => {
  const { station, a, b, c, sprintId, notes, A, B, C } = await setup();
  const [one, two, three] = notes.map((n) => n.id) as [string, string, string];
  const want = (s: Seat, noteId: string) => s.app.command('board.note.want', { projectId: s.projectId, noteId, want: true });
  await want(b, one);
  await want(c, two);
  expect((await A.read()).map((n) => [n.id, n.wantedBy.length])).toEqual([[one, 1], [two, 1], [three, 0]]);

  // "Đóng sprint, chọn bài học sau": sprint đóng mà chưa ghi nhớ nào được chốt.
  await a.app.command('board.sprint.close', { projectId: a.projectId, sprintId, next: null, toBacklog: [], toNext: [] });
  expect((await C.read()).map((n) => n.state)).toEqual(['open', 'open', 'open']);

  await B.edit(one, 1, 'vì vừa nghĩ lại');
  const choice = (rev: number) => ({ chosen: [{ noteId: one, rev, merged: [] }], dropped: [{ noteId: two, rev: 1 }] });
  await expect(A.decide(choice(1))).rejects.toThrow('note_changed');
  expect((await A.read()).map((n) => [n.state, n.rev])).toEqual([['open', 2], ['open', 1], ['open', 1]]);
  await A.decide(choice(2));
  await expect(C.decide(choice(2))).rejects.toThrow('already_decided');
  const states = (await C.read()).map((n) => [n.state, n.content.why]);
  expect(states).toEqual([['chosen', 'vì vừa nghĩ lại'], ['dropped', 'vì thế'], ['open', 'vì thế']]);
  const who = station.db().prepare('SELECT m.name FROM notes n JOIN members m ON m.id = n.decided_by WHERE n.id IN (?, ?)').all<{ name: string }>(one, two).map((m) => m.name);
  expect(who).toEqual(['An', 'An']);
});

it.skipIf(NO_AGENT)('R52: máy khác đang tạo PR → chờ; quá 15 phút thì tạo thay được; không tạo được thì nhường ngay', OPTS, async () => {
  const { station, b, c, choice, lesson, B, C } = await setup();
  await B.decide(choice);
  const [p, q] = [await B.see(lesson), await C.see(lesson)];
  const device = station.db().prepare("SELECT d.id FROM devices d JOIN members m ON m.id = d.member_id WHERE m.name = 'Bình'").get<{ id: string }>()?.id;
  station.db().prepare('UPDATE notes SET making_json = ? WHERE id = ?').run(JSON.stringify({ deviceId: device, until: station.now() + 900_000 }), lesson.noteId);
  expect(await C.why(q)).toMatchObject({ reason: 'pr_taken', details: { deviceId: device } });
  expect(c.app.engine().services.db.prepare('SELECT state FROM memory_batches').all()).toEqual([{ state: 'draft' }]);

  // Máy đang giữ không đẩy được: có mã lỗi riêng, và máy kia làm được ngay.
  await blockPush(b).fails(B.why(p));
  expect([links(station)[0], await B.unfinished()]).toEqual([[null, 0], 1]);
  // Không nêu sprint thì chỉ trả các lần chọn từ ghi nhớ của máy này.
  expect((await b.app.query<ApiOutput<'memory.lessons.unfinished'>>('memory.lessons.unfinished', { projectId: b.projectId })).items).toEqual([]);
  // Làm tiếp lần dở cũng phải giữ việc trên trạm trước.
  const other = station.db().prepare("SELECT d.id FROM devices d JOIN members m ON m.id = d.member_id WHERE m.name <> 'Bình'").get<{ id: string }>()?.id;
  const making = station.db().prepare('UPDATE notes SET making_json = ? WHERE id = ?');
  making.run(JSON.stringify({ deviceId: other, until: station.now() + 900_000 }), lesson.noteId);
  expect((await B.why(p))?.reason).toBe('pr_taken');
  making.run(null, lesson.noteId);
  expect((await C.make(q)).prUrl).toBe(PR_URL);
  // Máy kia đã có PR thì máy này không còn gì để làm tiếp.
  expect(await B.unfinished()).toBe(0);
});

it.skipIf(NO_AGENT)('R52: sửa bài học lúc có máy đang tạo PR → bị từ chối kèm đúng máy đó, chữ trên trạm còn nguyên; có PR rồi thì kèm link', OPTS, async () => {
  const { station, c, choice, lesson, B, C } = await setup();
  await B.decide(choice);
  const p = await B.see(lesson);
  const save = async () => {
    const input = { projectId: c.projectId, noteId: lesson.noteId, expectedRev: 1, content: { ...content('một'), why: 'chữ mới' } };
    return (await c.app.engine().dispatch({ apiVersion: 1, id: 'x', kind: 'command', name: 'board.note.save', input } as never) as { error?: ApiError }).error;
  };
  const device = station.db().prepare("SELECT d.id FROM devices d JOIN members m ON m.id = d.member_id WHERE m.name = 'Bình'").get<{ id: string }>()?.id;
  let during: ApiError | undefined;
  let commands = 0;
  // Lệnh thứ nhất của B giữ việc, lệnh thứ hai báo link: C sửa đúng ở giữa.
  station.gate.pass = async ({ req }, next) => {
    if (req.method === 'POST' && req.url === '/v1/notes/commands' && ++commands === 2) during = await save();
    return next();
  };
  expect((await B.make(p)).prUrl).toBe(PR_URL);
  expect(during).toMatchObject({ code: 'conflict', reason: 'pr_taken', details: { deviceId: device } });
  expect(await save()).toMatchObject({ code: 'conflict', reason: 'pr_taken', details: { prUrl: PR_URL } });
  expect((await C.read()).find((n) => n.id === lesson.noteId)?.content.why).toBe('vì thế');
});

it.skipIf(NO_AGENT)('F15 R39: đẩy hỏng rồi người khác sửa chữ trên trạm → bấm lại không ra chữ cũ, lần dở thôi hiện; xem lại thì PR có chữ mới', OPTS, async () => {
  const { station, b, choice, lesson, B, C } = await setup();
  await B.decide(choice);
  const old = await B.see(lesson);
  const push = blockPush(b);
  await push.fails(B.why(old));
  expect(await B.unfinished()).toBe(1);
  await C.edit(lesson.noteId, 1, 'chữ mới');
  push.unblock();
  expect((await B.why(old))?.reason).toBe('lessons_changed');
  expect([links(station)[0], await B.unfinished()]).toEqual([[null, 0], 0]);
  const now = await B.see(lesson);
  expect(now.files.at(-1)?.text).toContain('chữ mới');
  expect((await B.make(now)).prUrl).toBe(PR_URL);
});

it.skipIf(NO_AGENT).each(['không ai', 'branch khác', 'base của project'])('F15 R39: đẩy hỏng, bấm "Xong" rồi tạo lại từ "Ghi nhớ" → có PR thì branch của lần hỏng được dọn; branch đang có người dùng (%s) thì giữ', OPTS, async (used) => {
  const { station, b, choice, lesson, B } = await setup();
  await B.decide(choice);
  const repo = b.app.engine().services.db.prepare('SELECT path FROM projects WHERE id = ?').get<{ path: string }>(b.projectId)?.path ?? '';
  const branches = () => git(repo, 'for-each-ref', '--format=%(refname:lstrip=-1)', 'refs/heads/aidev').split('\n').filter(Boolean);
  const old = await B.see(lesson);
  const push = blockPush(b);
  await push.fails(B.why(old));
  // Lần thứ hai cũng hỏng: chưa có gì thay được nên chưa dọn cái nào.
  await nextSecond();
  const second = await B.see(lesson);
  await push.fails(B.why(second));
  expect([branches(), await B.unfinished()]).toEqual([['memory-1', 'memory-2'], 2]);
  const first = git(repo, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/aidev/*/memory-1').trim();
  if (used === 'branch khác') git(repo, 'branch', 'cua-toi', first);
  push.unblock();
  await nextSecond();
  // Lấy branch đó làm base đúng lúc đang tạo PR: sớm hơn thì lần tạo này đã bị từ chối, vì branch chưa có trên remote.
  let rebased = used !== 'base của project';
  station.gate.pass = async (_call, next) => {
    if (!rebased && branches().includes('memory-3')) {
      rebased = true;
      await b.app.command('project.update', { projectId: b.projectId, baseBranch: first });
    }
    return next();
  };
  const made = await B.make(await B.see(lesson));
  expect(rebased).toBe(true);
  expect(made.prUrl).toBe(PR_URL);
  await expect.poll(branches, NEWS).toEqual(used !== 'không ai' ? ['memory-1', 'memory-3'] : ['memory-3']);
  expect((await B.why(second))?.reason).toBe('lessons_changed');
  expect(await B.unfinished()).toBe(0);
});

it.skipIf(NO_AGENT)('F15 R39: lần sau đẩy được nhưng chưa có link PR → lần hỏng đã dọn thôi hiện, chỉ còn lần mới để làm tiếp', OPTS, async () => {
  let url: string | null = null;
  const { b, sprintId, choice, lesson, B } = await setup(undefined, () => url);
  await B.decide(choice);
  const push = blockPush(b);
  await push.fails(B.why(await B.see(lesson)));
  push.unblock();
  await nextSecond();
  const next = await B.see(lesson);
  expect(await B.make(next)).toMatchObject({ prUrl: null, branch: expect.stringMatching(/memory-2$/) as string });
  await expect.poll(B.unfinished, NEWS).toBe(1);
  const { items } = await b.app.query<ApiOutput<'memory.lessons.unfinished'>>('memory.lessons.unfinished', { projectId: b.projectId, sprintId });
  expect(items.map((i) => i.batchId)).toEqual([next.batchId]);
  url = PR_URL;
  expect((await B.make(next)).prUrl).toBe(PR_URL);
  expect(await B.unfinished()).toBe(0);
});

it.skipIf(NO_AGENT)('F15 R39: lần sau chỉ có một phần bài học của lần đẩy hỏng → branch cũ còn là bản duy nhất của phần kia nên giữ, và vẫn làm tiếp được', OPTS, async () => {
  const { b, notes, B } = await setup();
  await B.decide({ chosen: [{ ...pick(notes[0]), merged: [] }, { ...pick(notes[2]), merged: [] }], dropped: [] });
  const [one, three] = [{ noteId: notes[0]?.id ?? '' }, { noteId: notes[2]?.id ?? '' }];
  const push = blockPush(b);
  await push.fails(B.why(await B.see(one, three)));
  const alone = await B.see(three);
  await push.fails(B.why(alone));
  push.unblock();
  await B.make(await B.see(one));
  // Việc dọn chạy trước lần tạo kế tiếp của cùng project, nên tới đây là đã xong.
  expect((await B.make(alone)).branch).toMatch(/memory-2$/);
  const branches = b.app.engine().services.db.prepare('SELECT branch FROM memory_batches WHERE state <> ? ORDER BY id').all<{ branch: string | null }>('draft').map((r) => r.branch?.split('/').pop());
  expect(branches).toEqual(['memory-1', 'memory-2', 'memory-3']);
});

it.skipIf(NO_AGENT)('F15 R39: người khác sửa đúng lúc máy này sắp giữ việc → không có commit nào, nhường việc và báo phải xem lại', OPTS, async () => {
  const { station, b, choice, lesson, B, C } = await setup();
  await B.decide(choice);
  const p = await B.see(lesson);
  let edited = false;
  station.gate.pass = async ({ req }, next) => {
    if (!edited && req.method === 'POST' && req.url === '/v1/notes/commands') {
      edited = true;
      await C.edit(lesson.noteId, 1, 'chữ mới');
    }
    return next();
  };
  expect((await B.why(p))?.reason).toBe('lessons_changed');
  expect([edited, links(station)[0], await B.unfinished()]).toEqual([true, [null, 0], 0]);
  expect(b.app.engine().services.db.prepare('SELECT state FROM memory_batches').all()).toEqual([{ state: 'draft' }]);
});

it.skipIf(NO_AGENT)('R52: có PR mà trạm chưa nhận được link → vẫn báo có PR; mở lại app thì link lên trạm, không có PR thứ hai', OPTS, async () => {
  const { station, c, choice, lesson, B, C } = await setup();
  // Xem trước lúc chưa chốt; lưu phần sửa rồi chốt thì bản đã xem vẫn tạo được.
  const edit = { id: 'bai-mot', summary: 'tóm tắt tay' };
  const p = await C.see({ ...lesson, edit });
  const { note } = await c.app.command<ApiOutput<'board.note.save'>>('board.note.save', { projectId: c.projectId, noteId: lesson.noteId, expectedRev: 1, content: content('một'), lesson: edit });
  await C.decide({ ...choice, chosen: choice.chosen.map((x) => ({ ...x, rev: note.rev })) });
  // Máy khác mở lên cũng thấy đúng phần đã sửa.
  expect((await B.see(lesson)).contentHash).toBe(p.contentHash);
  // Tên thành viên là email thì chỉ phần trước `@` vào kho.
  expect([p.files.find((f) => f.path.endsWith('/bai-mot.md'))?.text.includes('Chốt: chi, '), JSON.stringify(p).includes('example.invalid')]).toEqual([true, false]);
  cut(station, 1);
  const made = await C.make(p);
  expect([made.prUrl, links(station)[0]]).toEqual([PR_URL, [null, 1]]);
  station.gate.pass = (_r, next) => next();
  c.app.restart();
  await expect.poll(() => links(station)[0], NEWS).toEqual([PR_URL, 0]);
  expect((await C.make(p)).prUrl).toBe(PR_URL);
});

it.skipIf(NO_AGENT)('F15 R38: ghi nhớ của máy đã lên trạm thì chỉ chọn ở sprint; có PR từ trạm thì bản ở máy thành đã chọn', OPTS, async () => {
  const { b, B } = await setup();
  const at = { projectId: b.projectId };
  const local = async (title: string) => (await b.app.command<{ note: { id: string; rev: number } }>('memory.note.save', { ...at, content: content(title) })).note;
  const [x, y, z] = [await local('lên trạm'), await local('ở máy'), await local('gộp')];
  const state = (id: string) => b.app.engine().services.db.prepare('SELECT state FROM memory_notes WHERE id = ?').get<{ state: string }>(id)?.state;
  await b.app.command('memory.note.toStation', { ...at, noteId: x.id, rev: x.rev });
  await expect.poll(async () => (await B.read()).some((n) => n.id === x.id), NEWS).toBe(true);
  await expect.poll(async () => (await b.app.query<ApiOutput<'memory.notes'>>('memory.notes', at)).items.find((n) => n.id === x.id)?.onStation, NEWS).toBe(true);

  const see = (...lessons: MemoryLesson[]) => b.app.command<Preview>('memory.lessons.preview', { ...at, lessons });
  const mixed = await see({ noteId: x.id }, { noteId: y.id });
  expect([mixed.problems, mixed.files.flatMap((f) => f.noteIds)]).toEqual([[{ noteId: x.id, code: 'on_station' }], [y.id]]);
  expect(await see({ noteId: z.id, merged: [x.id] })).toMatchObject({ batchId: null, files: [], problems: [{ noteId: z.id, code: 'on_station' }] });

  await B.decide({ chosen: [{ noteId: x.id, rev: 1, merged: [] }], dropped: [] });
  await B.make(await B.see({ noteId: x.id }));
  expect([x, y].map((n) => state(n.id))).toEqual(['chosen', 'open']);
});

it.skipIf(NO_AGENT)('F15 R38: gom nhóm ghi nhớ của sprint; ghi nhớ vừa đổi trong lúc AI nghĩ thì bỏ nhóm đó', OPTS, async () => {
  const groups = [{ notes: [1, 2], outcome: 'failure', title: 'Gộp', what: 'x', why: 'y', next: 'z' }];
  let wait = false;
  const { a, b, notes, sprintId } = await setup(() => ({ text: '', structured: { groups }, until: () => !wait }));
  const ask = () => b.app.command<ApiOutput<'memory.lessons.group'>>('memory.lessons.group', { projectId: b.projectId, sprintId, noteIds: notes.map((n) => n.id), agent: { provider: 'fake', model: 'fake-large' } });
  expect((await ask()).groups.map((g) => g.noteIds)).toEqual([[notes[0]?.id, notes[1]?.id]]);
  wait = true;
  const before = b.turns.length;
  const next = ask();
  await expect.poll(() => b.turns.length).toBeGreaterThan(before);
  await a.app.command('board.note.save', { projectId: a.projectId, noteId: notes[0]?.id, expectedRev: 1, content: content('khác') });
  wait = false;
  expect((await next).groups).toEqual([]);
});
