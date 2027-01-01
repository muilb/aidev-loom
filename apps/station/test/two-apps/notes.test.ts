// T-17-100: ghi nhớ của session làm thẻ đi từ máy lên trạm thật (F17 R25, R50; F15 R37; INV-23), workflow do nhóm tự viết.
import { type MemoryNote, type WorkflowTrustInfo, workflowTrustFiles } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { type Answer, NO_AGENT, PR_URL, SLOW, type Seat, stationBytes, team, type Turn } from './agents.ts';
import type { Station } from './office.ts';

const RECONNECT = { timeout: 60_000 };
/** `mo`: bước được đọc repo nên ghi nhớ phải ở lại máy. */
const WORKFLOW = `schema: aidev/workflow@1
id: nhom
title: Nhóm
workspace: worktree
steps:
  - { id: code, uses: agent, with: { role: implementer, profile: workspace-write, prompt: "{{session.request}}" } }
  - { id: luu, uses: git.commit, with: { message: "xong" } }
  - { id: kin, uses: agent, on_fail: ignore, with: { role: planner, profile: none, memory: "off", prompt: "ghi lại", notes: true } }
  - { id: mo, uses: agent, on_fail: ignore, with: { role: planner, profile: read-only, memory: "off", prompt: "ghi lại", notes: true } }
`;
const note = (title: string) => ({ outcome: 'failure', title, what: 'MOC-CHUYEN', why: 'vì', next: 'lần sau', paths: [], tags: [] });
const say = ({ step }: Turn): Answer => (step === 'kin' || step === 'mo' ? { text: 'MOC-LOI-AGENT', structured: { notes: [note(`MOC-${step}`)] } } : {});

/** Thêm phiếu duyệt rồi tạo PR sau các bước ghi nhớ. */
const WITH_PR = `${WORKFLOW}  - { id: thu, uses: check, with: { checks: [unit] } }
  - { id: duyet, uses: approval, with: { title: Xem, on_changes: code } }
  - { id: pr, uses: git.pr }
`;

async function setup(agent: (t: Turn) => Answer, workflow = WORKFLOW) {
  const { station, a, desk, ready } = await team();
  const b = await desk({ agent, files: { '.aidev/workflows/nhom.yaml': workflow } });
  const info = await b.app.query<WorkflowTrustInfo>('workflow.trustInfo', { projectId: b.projectId, id: 'nhom' });
  await b.app.command('workflow.trust', { projectId: b.projectId, id: 'nhom', configSha: info.configSha, files: workflowTrustFiles(info) });
  const id = await ready([b], { workflow: 'nhom' });
  await b.accept();
  const sprint = (await a.app.query<{ board: { sprints: { id: string }[] } }>('board.get', { projectId: a.projectId })).board.sprints[0]?.id ?? '';
  return { station, a, b, id, sprint };
}
const onStation = (station: Station) => station.db().prepare('SELECT * FROM notes ORDER BY rowid').all<Record<string, unknown>>();
const local = async (b: Seat) => (await b.app.query<{ items: MemoryNote[] }>('memory.notes', { projectId: b.projectId })).items.reverse();
const holds = async (b: Seat) => (await local(b)).map((n) => [n.content.title, n.onStation, n.hold]);

it.skipIf(NO_AGENT)('AC-17-64: session xong lúc mất mạng, sprint đã đóng, app tắt rồi mở lại → đúng ghi nhớ được tự gửi lên trạm một lần, vào sprint lúc bắt đầu; cái kia chờ người bấm', async () => {
  let open = false;
  const { station, a, b, id, sprint } = await setup((t) => (t.step === 'code' ? { until: () => open } : say(t)));
  const sessionId = await b.start(id);
  await expect.poll(() => b.turns.at(-1)?.step, { timeout: SLOW }).toBe('code');
  await a.run('sprint.close', { sprintId: sprint, toBacklog: [], toNext: [id], next: { name: 'Sprint 2', goal: '', startsOn: '2026-01-19', endsOn: '2026-01-30' } });
  await station.stop();
  await b.app.untilConnection('offline');
  open = true;
  expect([await b.stopsAt(sessionId), b.app.errors.map(String)]).toEqual(['succeeded', []]);
  expect(await holds(b)).toEqual([['MOC-kin', false, 'queued'], ['MOC-mo', false, 'repo']]);

  b.app.restart();
  await station.start();
  await expect.poll(async () => (await holds(b))[0], RECONNECT).toEqual(['MOC-kin', true, undefined]);
  const [kin, mo] = await local(b);
  const rows = onStation(station);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ id: kin?.id, sprint_id: sprint, card_id: id, late: 1, commit_sha: kin?.source.commit });
  expect(rows[0]?.['content_json']).toContain('MOC-kin');

  // Người dùng đọc rồi bấm: đúng bản đó lên trạm.
  await b.app.command('memory.note.toStation', { projectId: b.projectId, noteId: mo?.id, rev: mo?.rev });
  await expect.poll(async () => (await holds(b))[1], RECONNECT).toEqual(['MOC-mo', true, undefined]);
  b.app.restart();
  await b.app.untilConnection('online');
  expect(onStation(station)).toHaveLength(2);

  // Bỏ ghép rồi ghép lại: ghi nhớ chưa lên trạm được gửi ngay, không phải chờ mở lại app.
  const link = (stationProjectId: string | null) => b.app.command('board.linkProject', { projectId: b.projectId, target: stationProjectId === null ? null : { stationProjectId } });
  const { linkedId } = await b.app.query<{ linkedId: string }>('board.projects', { projectId: b.projectId });
  await link(null);
  b.app.engine().services.db.prepare('UPDATE memory_notes SET station_note_id = NULL WHERE id = ?').run(kin?.id);
  await link(linkedId);
  await expect.poll(async () => (await holds(b))[0], RECONNECT).toEqual(['MOC-kin', true, undefined]);
  expect(onStation(station)).toHaveLength(2);
  await station.stop();
  const bytes = stationBytes(station);
  expect([bytes.includes('MOC-CHUYEN'), bytes.includes('MOC-LOI-AGENT')]).toEqual([true, false]);
}, 2 * SLOW);

it.skipIf(NO_AGENT)('F15 R37: bấm "Đưa lên trạm" lúc mất nối rồi sửa chữ → bản cũ không lên trạm; cái không sửa vẫn lên, nhật ký ghi người dùng bấm', async () => {
  const { a, desk, station } = await team();
  const b = await desk({});
  await b.app.query('board.get', { projectId: b.projectId });
  await station.stop();
  await b.app.untilConnection('offline');
  const add = async (title: string) => (await b.app.command<{ note: MemoryNote }>('memory.note.save', { projectId: b.projectId, content: { ...note(title), outcome: 'success' } })).note;
  const [x, y] = [await add('MOC-sua'), await add('MOC-giu')];
  for (const n of [x, y]) await b.app.command('memory.note.toStation', { projectId: b.projectId, noteId: n.id, rev: n.rev });
  expect(await holds(b)).toEqual([['MOC-sua', false, 'queued'], ['MOC-giu', false, 'queued']]);
  await b.app.command('memory.note.save', { projectId: b.projectId, noteId: x.id, rev: x.rev, content: { ...x.content, title: 'MOC-moi' } });
  expect(await holds(b)).toEqual([['MOC-moi', false, 'edited'], ['MOC-giu', false, 'queued']]);
  await station.start();
  await expect.poll(() => onStation(station).map((r) => r['id']), RECONNECT).toEqual([y.id]);
  await expect.poll(() => b.app.engine().services.db.prepare("SELECT actor FROM events WHERE type = 'board_notes_sent'").all()).toEqual([{ actor: 'user' }]);
  expect(a.app.errors.concat(b.app.errors).map(String)).toEqual([]);
}, 2 * SLOW);

it.skipIf(NO_AGENT)('R50, F15 R34: bước chạy lại thì trạm thay chữ của đúng ghi nhớ đó; có PR thì ghi nhớ trên trạm có link; sửa chữ ở máy thì bản đã sửa không tự rời máy', async () => {
  let round = 0;
  const { station, b, id } = await setup((t) => (t.step === 'kin' ? { structured: { notes: [note(`MOC-lan-${++round}`)] } } : t.step === 'code' ? { files: { 'nut.ts': `export const nut = ${round};\n` } } : {}), WITH_PR);
  const sessionId = await b.start(id);
  expect([await b.stopsAt(sessionId), b.app.errors.map(String)]).toEqual(['duyet', []]);
  const titles = () => onStation(station).map((r) => [(JSON.parse(String(r['content_json'])) as { title: string }).title, r['rev'], r['pr_url']]);
  await expect.poll(titles, RECONNECT).toEqual([['MOC-lan-1', 1, null]]);

  const approval = b.app.engine().services.db.prepare("SELECT id FROM approvals WHERE state = 'pending'").get<{ id: string }>();
  await b.app.command('approval.decide', { approvalId: approval?.id, decision: 'request_changes', comment: 'sửa' });
  await expect.poll(titles, RECONNECT).toEqual([['MOC-lan-2', 2, null]]);
  expect(await b.approve(sessionId, 'duyet')).toBe('succeeded');
  await expect.poll(titles, RECONNECT).toEqual([['MOC-lan-2', 3, PR_URL]]);

  const [kin] = await local(b);
  await b.app.command('memory.note.save', { projectId: b.projectId, noteId: kin?.id, rev: kin?.rev, content: { ...kin?.content, what: 'MOC-CHI-O-MAY' } });
  b.app.restart();
  await b.app.untilConnection('online');
  await station.stop();
  expect(stationBytes(station).includes('MOC-CHI-O-MAY')).toBe(false);
}, 2 * SLOW);
