// T-17-101: ghi nhớ của sprint giữa hai app và trạm thật (F17 R51, R52, AC-17-67; INV-23).
import type { ApiOutput, MemoryNoteContent } from '@aidev/contracts';
import { expect, it, vi } from 'vitest';
import { type App, stationProject, twoApps } from './office.ts';

const NEWS = { timeout: 10_000 };
const content = (title: string, why = ''): MemoryNoteContent => ({ outcome: 'success', title, what: 'chuyện', why, next: '', paths: [], tags: [] });

async function setup() {
  const { station, an, binh } = await twoApps();
  const shared = stationProject(station, 'WEB', null);
  const [a, b] = [an, binh].map((app) => ({ app, projectId: app.addProject('web', null, shared) })) as [Seat, Seat];
  const { id: sprintId } = await a.app.command<{ id: string }>('board.sprint.open', { projectId: a.projectId, sprint: { name: 'Sprint 1', goal: '', startsOn: '2026-01-05', endsOn: '2026-01-16' } });
  const read = async (s: Seat) => (await s.app.query<ApiOutput<'board.notes'>>('board.notes', { projectId: s.projectId, sprintId })).sprint;
  const send = async (s: Seat, name: 'add' | 'save' | 'want', input: object) => (await s.app.command<ApiOutput<'board.note.save'>>(`board.note.${name}`, { projectId: s.projectId, ...input })).note;
  return { station, a, b, sprintId, read, send };
}
type Seat = { app: App; projectId: string };

it('AC-17-67, R52: hai người cùng sửa → người lưu sau bị từ chối, trạm giữ bản đã lưu; "Muốn giữ" không phải là sửa; lịch sử đủ cả hai', async () => {
  const { a, b, sprintId, read, send } = await setup();
  const made = await send(a, 'add', { sprintId, content: content('một') });
  expect(await read(b)).toEqual({ notes: [made], refused: 0, closedAt: null });
  const wanted = await send(b, 'want', { noteId: made.id, want: true });
  expect([wanted.rev, wanted.edited, wanted.wantedBy]).toEqual([1, false, [(await b.app.query<ApiOutput<'settings.get'>>('settings.get')).board?.joined?.memberId]]);

  await send(b, 'save', { noteId: made.id, expectedRev: 1, content: content('một', 'Bình') });
  const late = { projectId: a.projectId, noteId: made.id, expectedRev: 1, content: content('một', 'An') };
  const told = vi.spyOn(a.app.engine().router, 'publish');
  expect(await a.app.refused('command', 'board.note.save', late)).toBe('note_changed');
  // Bị từ chối nghĩa là màn đang xem bản cũ: phải báo đổi để màn đọc lại.
  expect(told.mock.calls).toContainEqual(['board', [{ type: 'notes', projectId: a.projectId }]]);
  expect((await read(a))?.notes.map((n) => [n.rev, n.content.why])).toEqual([[2, 'Bình']]);
  await send(a, 'save', { noteId: made.id, expectedRev: 2, content: content('một', 'An') });
  expect((await read(b))?.notes.map((n) => [n.rev, n.content.why, n.wantedBy.length])).toEqual([[3, 'An', 1]]);
  const { log } = await b.app.query<ApiOutput<'board.note.log'>>('board.note.log', { projectId: b.projectId, noteId: made.id });
  expect(log.map((e) => e.action)).toEqual(['note.save', 'note.save', 'note.want', 'note.add']);
  expect(log[0]?.memberId).not.toBe(log[1]?.memberId);
});

it('R50: máy kia đang xem bảng thì được báo ngay khi có ghi nhớ mới, và báo lại khi nối lại', async () => {
  const { station, a, b, sprintId, send } = await setup();
  const told = vi.spyOn(b.app.engine().router, 'publish');
  await b.app.query('board.get', { projectId: b.projectId, opened: true });
  const notes = () => told.mock.calls.flatMap(([, events]) => events as readonly unknown[]).filter((e) => (e as { type?: string }).type === 'notes').length;
  await expect.poll(notes, NEWS).toBe(1);
  await send(a, 'add', { sprintId, content: content('một') });
  await expect.poll(notes, NEWS).toBe(2);
  await station.stop();
  await b.app.untilConnection('offline');
  await station.start();
  await expect.poll(notes, { timeout: 30_000 }).toBeGreaterThan(2);
}, 60_000);

it('R51, F15 R36: chữ gửi thẳng lên trạm cũng qua luật của ghi nhớ ở máy: đường dẫn ngoài repo bị từ chối, khối code bị bỏ', async () => {
  const { a, sprintId, read, send } = await setup();
  const made = await send(a, 'add', { sprintId, content: { ...content('một', 'vì\n```\ncode\n```'), paths: ['./src/a.ts'] } });
  expect([made.content.paths, made.content.why]).toEqual([['src/a.ts'], 'vì']);
  for (const bad of ['../a', '/etc/passwd', 'https://a.example/c', '.aidev/memory/a.md']) {
    const typed = { ...content('hai'), paths: ['src/b.ts', bad] };
    for (const [name, input] of [['add', { sprintId }], ['save', { noteId: made.id, expectedRev: 1 }]] as const) {
      await expect(a.app.command(`board.note.${name}`, { projectId: a.projectId, ...input, content: typed }), `${name} ${bad}`).rejects.toThrow('not_in_repo');
    }
  }
  await expect(a.app.command('board.note.save', { projectId: a.projectId, noteId: made.id, expectedRev: 1, content: content('hai'), lesson: { source: '../a' } })).rejects.toThrow('bad_source');
  expect((await read(a))?.notes).toEqual([made]);
});

it('INV-23: khoá bị che trước khi rời máy; project chưa ghép, mất nối, ghi nhớ không có → báo đúng lý do', async () => {
  const { station, a, sprintId, read, send } = await setup();
  const made = await send(a, 'add', { sprintId, content: content('một', `khoá ghp_${'a1B2'.repeat(9)}`) });
  expect([made.content.why.includes('a1B2'), (await read(a))?.notes[0]?.content.why]).toEqual([false, made.content.why]);
  const alone = a.app.addProject('rieng', null);
  expect(await a.app.refused('query', 'board.notes', { projectId: alone, sprintId })).toBe('project_not_linked');
  expect(await a.app.refused('command', 'board.note.want', { projectId: a.projectId, noteId: sprintId, want: true })).toBe('station_not_found');
  await station.stop();
  expect(await a.app.refused('command', 'board.note.add', { projectId: a.projectId, sprintId, content: content('hai') })).toBe('station_offline');
});

it('R50, R52: trạm từ chối vì đã chốt, sprint đóng quá lâu, đủ chỗ hay có máy tạo PR → mỗi chuyện một mã, không mã nào thành "trả lời không đúng"', async () => {
  const { station, a, b, sprintId, read, send } = await setup();
  const [x, y] = [await send(a, 'add', { sprintId, content: content('một') }), await send(a, 'add', { sprintId, content: content('hai') })];
  await a.app.command('board.notes.decide', { projectId: a.projectId, sprintId, chosen: [{ noteId: x.id, rev: 1, merged: [] }], dropped: [{ noteId: y.id, rev: 1 }] });
  const refused = (name: string, input: object) => b.app.refused('command', `board.${name}`, { projectId: b.projectId, ...input });
  const save = (noteId: string) => refused('note.save', { noteId, expectedRev: 1, content: content('mới') });
  expect([await save(y.id), await refused('note.want', { noteId: x.id, want: true })]).toEqual(['already_decided', 'already_decided']);
  station.db().prepare('UPDATE notes SET making_json = ? WHERE id = ?').run(JSON.stringify({ deviceId: x.deviceId, until: station.now() + 60_000 }), x.id);
  expect(await save(x.id)).toBe('pr_taken');
  // Hết hạn giữ thì sửa được: câu "chờ xong rồi sửa" là đúng.
  station.db().prepare('UPDATE notes SET making_json = ? WHERE id = ?').run(JSON.stringify({ deviceId: x.deviceId, until: station.now() - 1 }), x.id);
  await send(b, 'save', { noteId: x.id, expectedRev: 1, content: content('mới') });
  expect((await read(a))?.notes.find((n) => n.id === x.id)?.content.title).toBe('mới');

  const add = () => refused('note.add', { sprintId, content: content('ba') });
  const columns = station.db().prepare('SELECT name FROM pragma_table_info(?)').all<{ name: string }>('notes').map((c) => c.name);
  const copy = columns.map((c) => (c === 'id' ? "'N' || n" : c)).join(', ');
  station.db().prepare(`WITH RECURSIVE k(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM k WHERE n < 498) INSERT INTO notes (${columns.join(', ')}) SELECT ${copy} FROM notes, k WHERE id = ?`).run(y.id);
  expect(await add()).toBe('limit_reached');
  station.db().prepare('UPDATE sprints SET closed_at = ? WHERE id = ?').run(station.now() - 31 * 86_400_000, sprintId);
  expect(await add()).toBe('too_old');
});
