// T-17-36: lần sửa sau review trên engine thật, git thật, remote bare và trạm giả qua HTTPS (F17 R23; AC-17-13, AC-17-23). Lần đầu và lần sửa
// đều bấm "Bắt đầu" ở bảng việc, nên test đi hết: nhận việc, giữ thẻ, tìm session trước, tách từ commit cuối của nó.
import { type BoardSnapshot, type Card, type StationKeyRequest, workflowTrustFiles, type WorkflowTrustInfo } from '@aidev/contracts';
import { fakeStation, HELLO, json } from '@aidev/service-station-link/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { stationKeyChannel } from '../src/index.ts';
import { agentStep, checksYaml, checkStep, commitStep, git, PR_STEP, PR_URL, scenario } from './check-scenario.ts';

const ID = '01J0000000000000000000000A';
const CARD: Card = {
  id: '01J0000000000000000000001A', projectId: ID, number: 1, title: 'Sửa a', request: 'Đổi a', criteria: ['a bằng 2'], workflow: 'sua', size: 'S', mode: 'agent',
  assigneeId: ID, state: 'ready', sprintId: null, position: 1, blocked: null, prUrl: null, rework: [], rev: 1, createdAt: 1, updatedAt: 1,
};
const FLOW = { schema: 'aidev/workflow@1', id: 'sua', title: 'Sửa', workspace: 'worktree', input: { request: 'required' }, steps: [agentStep(), commitStep(), checkStep(['unit']), PR_STEP] };
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
});

async function station() {
  const state = { card: CARD, seq: 1, claims: 0 };
  const streams = new Set<{ write(text: string): unknown }>();
  const snapshot = (): BoardSnapshot => ({
    epoch: ID, seq: state.seq, project: { id: ID, key: 'WS', name: 'web-shop', repoUrl: null }, members: [], cards: [{ card: state.card, claim: null }],
    sprints: [{ id: ID, projectId: ID, name: 'S1', goal: '', startsOn: '2026-01-01', endsOn: '2026-01-14', state: 'open' }],
  });
  const news = () => `data: ${JSON.stringify({ seq: state.seq, change: { type: 'card', card: state.card, claim: null } })}\n\n`;
  const s = await fakeStation((r, res) => {
    if (r.path === '/v1/hello') return json(res, HELLO);
    if (r.path === '/v1/join') return json(res, { member: { id: ID, name: 'An' }, deviceId: ID, deviceKey: `aidst_${'ab'.repeat(32)}` });
    if (r.path.endsWith('/board')) return json(res, snapshot());
    if (/\/log(\?|$)/.test(r.path)) return json(res, { comments: [], history: [] });
    if (r.path.includes('/changes')) {
      streams.add(res.writeHead(200));
      // Như trạm thật: app nối lại sau khi thẻ đổi thì nhận bù, không mất tin.
      return void res.write(Number(new URL(r.path, 'https://x').searchParams.get('after')) < state.seq ? news() : ':\n\n');
    }
    if (r.path === '/v1/projects') return json(res, []);
    // Mỗi lệnh một mã giữ, luôn đủ 26 ký tự: máy chậm gửi nhiều tin tiến độ hơn nên số lệnh không cố định.
    json(res, { ok: true, seq: 1, createdId: ID, claimToken: `01J0000000000000000T${String(state.claims++).padStart(6, '0')}` });
  });
  cleanups.push(s.close);
  const change = (over: Partial<Card>) => {
    Object.assign(state, { seq: state.seq + 1, card: { ...state.card, ...over } });
    streams.forEach((x) => x.write(news()));
  };
  return { ...s, state, change };
}

it('AC-17-13, AC-17-23: PR bị yêu cầu sửa → session mới tách từ commit cuối của lần trước, có code của lần đó, ra branch và PR mới; mất commit thì phải nhận làm lại từ base', { timeout: 180_000 }, async () => {
  const key = stationKeyChannel(null, (m: StationKeyRequest) => queueMicrotask(() => key.onResult({ type: 'station_key', requestId: m.requestId, ok: true })));
  const writes: Record<string, string>[] = [{ 'a.ts': 'export const a = 2;\n' }, { 'b.ts': 'export const b = 1;\n' }, { 'c.ts': 'export const c = 1;\n' }];
  const s = await scenario({
    files: () => ({ ...checksYaml({ unit: { run: 'git --version', timeout: 60 } }), '.aidev/workflows/sua.yaml': JSON.stringify(FLOW) }), agent: () => writes.shift(), remote: true, stationKey: key,
  });
  const { projectId } = s;
  const info = await s.call<WorkflowTrustInfo>('query', 'workflow.trustInfo', { projectId, id: 'sua' });
  await s.call('command', 'workflow.trust', { projectId, id: 'sua', configSha: info.configSha, files: workflowTrustFiles(info) });

  const t = await station();
  await s.call('command', 'board.confirmCert', { address: t.address, fingerprint: t.cert.fingerprint });
  await s.call('command', 'board.join', { code: 'A1'.repeat(13), deviceName: 'Máy A' });
  // Người dùng bấm "Bắt đầu". Trạm giả không chuyển thẻ sang "Đang làm", nên để máy tự lấy thì nó lấy lại chính thẻ vừa xong.
  await s.call('command', 'settings.update', { board: { level: 0 } });
  // Ghi thẳng: `board.linkProject` chưa nối vào engine thật (T-17-54).
  s.db.prepare("UPDATE projects SET settings_json = json_set(settings_json, '$.settings.board', json(?)) WHERE id = ?").run(JSON.stringify({ stationProjectId: ID }), projectId);

  /** Trạm báo PR bị yêu cầu sửa; chờ app thấy. */
  const reworked = async (rev: number, ...reasons: string[]) => {
    t.change({ rev, prUrl: PR_URL, rework: reasons.map((reason) => ({ reason, prUrl: PR_URL })) });
    await vi.waitFor(async () => expect((await s.call<{ board: BoardSnapshot }>('query', 'board.get', { projectId })).board.seq).toBe(t.state.seq), { timeout: 20_000 });
  };
  /** Nhận việc rồi bấm "Bắt đầu"; chờ session chạy xong. */
  const preview = async () => {
    const { items } = await s.call<{ items: { cardId: string; contentHash: string; fromBase: boolean; workflow: unknown; blocked: unknown }[] }>('query', 'board.acceptPreview', { projectId });
    return items;
  };
  const start = async (fromBase = false) => {
    const items = await preview();
    expect(items).toMatchObject([{ fromBase, blocked: null }]);
    await s.call('command', 'board.card.accept', { projectId, items: items.map(({ cardId, contentHash, fromBase, workflow }) => ({ cardId, contentHash, fromBase, workflow })) });
    const { sessionId } = await s.call<{ sessionId: string }>('command', 'board.card.start', { projectId, cardId: CARD.id, expectedRev: t.state.card.rev });
    const x = s.view(sessionId);
    expect(await x.settled()).toBe('succeeded');
    return x;
  };

  const first = await start();
  const done = git(first.workspace().path, 'rev-parse', 'HEAD');
  await reworked(5, 'Thiếu b');

  const second = await start();
  const at = second.workspace();
  expect(at.branch).not.toBe(first.workspace().branch);
  expect(git(at.path, 'rev-parse', 'HEAD~1')).toBe(done);
  expect(git(at.path, 'show', 'HEAD:a.ts')).toBe('export const a = 2;');
  expect(git(at.path, 'diff', '--name-only', 'HEAD~1', 'HEAD')).toBe('b.ts');
  expect(s.db.prepare('SELECT request FROM sessions WHERE id = ?').get<{ request: string }>(second.id)?.request).toContain('Thiếu b');
  // Nhánh của lần trước giữ nguyên; lần sửa đẩy nhánh riêng và mở PR riêng.
  expect([s.remoteRef(first.workspace().branch), s.remoteRef(at.branch)]).toEqual([done, git(at.path, 'rev-parse', 'HEAD')]);
  expect(s.prCreates).toHaveLength(2);

  // R23b: worktree bị xoá thì vẫn tách được vì commit còn trong repo; mất cả commit thì chỉ còn cách làm lại từ base.
  await reworked(6, 'Thiếu b', 'Thiếu c');
  for (const { path, branch } of [first.workspace(), at]) {
    git(s.repo, 'worktree', 'remove', '--force', path);
    git(s.repo, 'branch', '-D', branch);
  }
  expect(await preview()).toMatchObject([{ fromBase: false, blocked: null }]);
  for (const ref of git(s.repo, 'for-each-ref', '--format=%(refname)').split('\n')) if (!/main|HEAD/.test(ref)) git(s.repo, 'update-ref', '-d', ref);
  git(s.repo, 'reflog', 'expire', '--expire=now', '--all');
  git(s.repo, 'gc', '--prune=now', '-q');
  expect(await preview()).toMatchObject([{ fromBaseReason: 'commit_lost' }]);
  const third = await start(true);
  expect(git(third.workspace().path, 'rev-parse', 'HEAD~1')).toBe(git(s.repo, 'rev-parse', 'main'));
});
