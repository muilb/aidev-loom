// T-17-36: lần sửa sau review trên engine thật, git thật, remote bare và trạm giả qua HTTPS (F17 R23; AC-17-13, AC-17-23). Lần đầu và lần sửa
// đều bấm "Bắt đầu" ở bảng việc, nên test đi hết: nhận việc, giữ thẻ, tìm session trước, tách từ commit cuối của nó.
import { type ApiInput, type ApiOutput, type BoardSnapshot, type Card, type StationKeyRequest, workflowTrustFiles, type WorkflowTrustInfo } from '@aidev/contracts';
import { fakeStation, HELLO, json } from '@aidev/service-station-link/testing';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { stationKeyChannel } from '../src/index.ts';
import { agentStep, checksYaml, checkStep, commitStep, git, PR_STEP, PR_URL, put, scenario, type ScenarioOptions } from './check-scenario.ts';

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
  const state = { card: CARD, seq: 1, commands: 0, claims: 0, names: [] as string[], /** Như trạm thật: thẻ sang "Đang làm" ngay khi có máy giữ. */ moves: false };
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
    // `claims` chỉ đếm lần giữ thẻ: tiến độ và kết quả của lần chạy trước được gửi giãn cách, có thể tới muộn vài giây.
    const name = (r.body as { name?: string } | undefined)?.name ?? r.path;
    state.names.push(name);
    if (name === 'card.claim') {
      state.claims++;
      if (state.moves) change({ state: 'doing', rev: state.card.rev + 1 });
    }
    json(res, { ok: true, seq: 1, createdId: ID, claimToken: `01J0000000000000000T${String(state.commands++).padStart(6, '0')}` });
  });
  cleanups.push(s.close);
  const change = (over: Partial<Card>) => {
    Object.assign(state, { seq: state.seq + 1, card: { ...state.card, ...over } });
    streams.forEach((x) => x.write(news()));
  };
  return { ...s, state, change };
}

type Shown = ApiOutput<'board.acceptPreview'>['items'][number];
type Target = NonNullable<ApiInput<'board.card.accept'>['items'][number]['pr']>['target'];

/** Engine thật nối trạm giả, một thẻ đã giao; mỗi lượt agent ghi một file. */
async function setup(gh?: ScenarioOptions['gh'], prUrl = PR_URL, say?: ScenarioOptions['say']) {
  const key = stationKeyChannel(null, (m: StationKeyRequest) => queueMicrotask(() => key.onResult({ type: 'station_key', requestId: m.requestId, ok: true })));
  const writes: Record<string, string>[] = [{ 'a.ts': 'export const a = 2;\n' }, { 'b.ts': 'export const b = 1;\n' }, { 'c.ts': 'export const c = 1;\n' }];
  const s = await scenario({
    files: () => ({ ...checksYaml({ unit: { run: 'git --version', timeout: 60 } }), '.aidev/workflows/sua.yaml': JSON.stringify(FLOW) }), agent: () => writes.shift(), remote: true, stationKey: key, ...(gh && { gh }), ...(say && { say }),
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
    t.change({ rev, state: 'ready', prUrl, rework: reasons.map((reason) => ({ reason, prUrl })) });
    await vi.waitFor(async () => expect((await s.call<{ board: BoardSnapshot }>('query', 'board.get', { projectId })).board.seq).toBe(t.state.seq), { timeout: 20_000 });
  };
  /** Nhận việc rồi bấm "Bắt đầu"; chờ session chạy xong. */
  const preview = async () => {
    const { items } = await s.call<{ items: Shown[] }>('query', 'board.acceptPreview', { projectId });
    return items;
  };
  const accept = async (fromBase = false, target: Target = 'new_pr') => {
    const items = await preview();
    expect(items).toMatchObject([{ fromBase, blocked: null }]);
    await s.call('command', 'board.card.accept', { projectId, items: items.map(({ cardId, contentHash, fromBase, workflow, pr }) => ({ cardId, contentHash, fromBase, workflow, pr: pr && { target, headSha: pr.headSha } })) });
  };
  const start = async () => {
    const claims = t.state.claims;
    const { sessionId } = await s.call<{ sessionId: string }>('command', 'board.card.start', { projectId, cardId: CARD.id, expectedRev: t.state.card.rev });
    // Bộ đếm phải thật sự đếm, thì ca "không giữ thẻ" ở dưới mới có nghĩa.
    expect(t.state.claims).toBe(claims + 1);
    const x = s.view(sessionId);
    expect(await x.settled()).toBe('succeeded');
    return x;
  };
  return { s, t, reworked, preview, accept, start, run: async (...how: Parameters<typeof accept>) => (await accept(...how), start()) };
}

it('AC-17-13, AC-17-23: PR bị yêu cầu sửa, chọn mở PR mới → session mới tách từ commit cuối của lần trước, có code của lần đó, ra branch và PR mới; mất commit thì phải nhận làm lại từ base', { timeout: 180_000 }, async () => {
  const { s, reworked, preview, run } = await setup();
  const first = await run();
  const done = git(first.workspace().path, 'rev-parse', 'HEAD');
  await reworked(5, 'Thiếu b');

  // Trang này không phải GitHub nên máy không đọc được PR (F10 R15).
  expect(await preview()).toMatchObject([{ pr: { newPrReason: 'host_unsupported', block: null } }]);
  const second = await run();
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
  const third = await run(true);
  expect(git(third.workspace().path, 'rev-parse', 'HEAD~1')).toBe(git(s.repo, 'rev-parse', 'main'));
});

/** Như `setup`, với PR trên GitHub giả mà app đọc được; `pr` là bản đang có trên GitHub. */
async function onGitHub(say?: ScenarioOptions['say']) {
  const url = 'https://github.com/team/app/pull/8';
  const page = { pageInfo: { hasPreviousPage: false }, nodes: [] };
  const pr = { state: 'OPEN', isCrossRepository: false, headRefName: '', headRefOid: '', updatedAt: '2026-12-30T01:00:00Z', author: null, latestOpinionatedReviews: null, reviews: page, comments: page, reviewThreads: page };
  const graphql = () => JSON.stringify({ data: { rateLimit: { cost: 1, remaining: 4000, limit: 5000, resetAt: '2026-12-30T02:00:00Z' }, repository: { pullRequest: pr } } });
  const env = await setup((args) => (args.includes('graphql') ? graphql() : args[1] === 'create' ? `${url}\n` : args[1] === 'view' ? JSON.stringify(pr) : undefined), url, say);
  // `origin` phải là địa chỉ GitHub thì mới đọc PR; git vẫn ra repo bare ở máy.
  const { s } = env;
  const bare = git(s.repo, 'config', 'remote.origin.url').replaceAll('\\', '/');
  git(s.repo, 'config', `url.${bare}.insteadOf`, 'https://github.com/team/app.git');
  git(s.repo, 'config', 'remote.origin.url', 'https://github.com/team/app.git');
  return { ...env, url, pr, bare };
}

it('AC-17-13, AC-17-42: sửa tiếp trong PR đang review → commit mới nằm trong branch cũ, không mở PR nào; người khác đẩy commit thì phải nhận lại', { timeout: 180_000 }, async () => {
  const { s, t, reworked, preview, accept, start, run, url, pr, bare } = await onGitHub();
  const { branch } = (await run()).workspace();
  const pushed = s.remoteRef(branch);
  Object.assign(pr, { headRefName: branch, headRefOid: pushed });
  await reworked(5, 'Thiếu b');
  expect(await preview()).toMatchObject([{ pr: { prUrl: url, headSha: pushed, newPrReason: null, foreign: null, block: null } }]);
  await run(false, 'continue');
  const fixed = s.remoteRef(branch);
  expect(git(bare, 'rev-parse', `${fixed}~1`)).toBe(pushed);
  expect(git(bare, 'diff', '--name-only', pushed, fixed)).toBe('b.ts');
  expect(s.prCreates).toHaveLength(1);

  // Đã nhận xong thì có người đẩy thêm một commit vào PR.
  pr.headRefOid = fixed;
  await reworked(6, 'Thiếu b', 'Thiếu c');
  await accept(false, 'continue');
  const other = path.join(s.root, 'máy người review');
  git(s.root, 'clone', '-q', '-b', branch, bare, other);
  put(other, { 'd.ts': 'export const d = 1;\n' });
  git(other, 'add', '-A');
  git(other, 'commit', '-q', '-m', 'gợi ý');
  git(other, 'push', '-q', 'origin', branch);
  pr.headRefOid = git(other, 'rev-parse', 'HEAD');
  const claims = t.state.claims;
  await expect(start()).rejects.toThrow(/not_accepted/);
  expect(t.state.claims).toBe(claims);
  expect(await preview()).toMatchObject([{ pr: { newPrReason: null, foreign: { count: 1, authors: [{ name: 'T', bot: false }], files: [{ path: 'd.ts' }] } } }]);
});

/** Trạm đã nhận kết quả của lần chạy đầu và chuyển thẻ sang "Chờ review"; trả cách đọc số tin còn chờ gửi. */
async function submitted(s: Awaited<ReturnType<typeof setup>>['s'], t: Awaited<ReturnType<typeof setup>>['t'], prUrl: string) {
  const unsent = async () => (await s.call<{ unsent: number }>('query', 'board.status', {})).unsent;
  await vi.waitFor(async () => expect([t.state.names.includes('card.submit'), await unsent()]).toEqual([true, 0]), { timeout: 30_000 });
  t.change({ rev: 4, state: 'review', prUrl });
  return unsent;
}

it('AC-17-43: giao sửa góp ý của thẻ "Chờ review" → sửa xong mà trạm không nhận lệnh nào, thẻ đứng nguyên; "Cần sửa" lần sau tách từ commit của lần sửa đó', { timeout: 180_000 }, async () => {
  const { s, t, reworked, preview, run, url, pr, bare } = await onGitHub();
  const first = await run();
  const { branch } = first.workspace();
  Object.assign(pr, {
    headRefName: branch, headRefOid: s.remoteRef(branch),
    comments: { pageInfo: { hasPreviousPage: false }, nodes: [{ id: 'c1', body: 'Thiếu b', createdAt: '2026-12-30T01:00:00Z', url: `${url}#c1`, author: { __typename: 'User', login: 'binh' } }] },
  });
  const unsent = await submitted(s, t, url);
  const shown = async () => (await s.call<{ board: BoardSnapshot }>('query', 'board.get', { projectId: s.projectId })).board;
  await vi.waitFor(async () => expect((await shown()).seq).toBe(t.state.seq), { timeout: 20_000 });
  const before = [...t.state.names];

  const view = await s.call<ApiOutput<'pr.feedback.refresh'>>('command', 'pr.feedback.refresh', { sessionId: first.id });
  expect(view).toMatchObject({ target: { newPrReason: null, blockContinue: null } });
  const items = view.entries.map(({ item }) => ({ id: item.id, contentHash: item.contentHash }));
  const { session } = await s.call<ApiOutput<'pr.feedback.start'>>('command', 'pr.feedback.start', { sessionId: first.id, headSha: pr.headRefOid, items, frameId: '0123456789abcdef' });
  expect(await s.view(session.id).settled()).toBe('succeeded');
  const fixed = s.remoteRef(branch);
  expect(git(bare, 'rev-parse', `${fixed}~1`)).toBe(pr.headRefOid);
  // Có lệnh nào thì nó đã nằm ở hàng chờ gửi hoặc đã tới trạm.
  expect([await unsent(), t.state.names]).toEqual([0, before]);
  expect((await shown()).cards[0]?.card).toMatchObject({ state: 'review', rev: 4 });

  pr.headRefOid = fixed;
  await reworked(5, 'Thiếu c');
  expect(await preview()).toMatchObject([{ fromBase: false, pr: { newPrReason: null, foreign: null, block: null } }]);
  await run(false, 'continue');
  expect(git(bare, 'rev-parse', `${s.remoteRef(branch)}~1`)).toBe(fixed);
});

it('AC-17-44: thẻ được nhận lại trong lúc PR đang được sửa theo góp ý → máy ở mức 1 đợi và nói lý do; sửa xong thì tự chạy, tách từ commit vừa sửa', { timeout: 180_000 }, async () => {
  // Lượt thứ hai là của session sửa theo góp ý: nó đứng chờ tới khi `fixed`.
  let [turn, fixed] = [0, false];
  const { s, t, reworked, accept, run, url, pr, bare } = await onGitHub(() => (++turn === 2 ? { text: 'xong', until: () => fixed } : undefined));
  const first = await run();
  const { branch } = first.workspace();
  const comment = { id: 'c1', body: 'Góp ý: thiếu b', createdAt: '2026-12-30T01:00:00Z', url: `${url}#c1`, author: { __typename: 'User', login: 'binh' } };
  Object.assign(pr, { headRefName: branch, comments: { pageInfo: { hasPreviousPage: false }, nodes: [comment] } });
  // GitHub luôn thấy commit cuối đã đẩy, kể cả commit của lần sửa.
  Object.defineProperty(pr, 'headRefOid', { enumerable: true, get: () => s.remoteRef(branch) });
  const pushed = pr.headRefOid;
  await submitted(s, t, url);
  const view = await s.call<ApiOutput<'pr.feedback.refresh'>>('command', 'pr.feedback.refresh', { sessionId: first.id });
  const items = view.entries.map(({ item }) => ({ id: item.id, contentHash: item.contentHash }));
  const { session: fix } = await s.call<ApiOutput<'pr.feedback.start'>>('command', 'pr.feedback.start', { sessionId: first.id, headSha: pushed, items, frameId: '0123456789abcdef' });
  await vi.waitFor(() => expect(s.turns).toHaveLength(2), { timeout: 30_000 });

  const claims = t.state.claims;
  t.state.moves = true;
  await s.call('command', 'settings.update', { board: { level: 1 } });
  await reworked(5, 'Thiếu c');
  await accept(false, 'continue');
  const waiting = async () => (await s.call<ApiOutput<'board.status'>>('query', 'board.status', {})).waiting;
  await vi.waitFor(async () => expect(await waiting()).toEqual([{ reason: 'fix_running' }]), { timeout: 20_000 });
  await expect(s.call('command', 'board.card.start', { projectId: s.projectId, cardId: CARD.id, expectedRev: 5 })).rejects.toThrow(/fix_running/);
  expect([t.state.claims, s.turns.length, s.view(fix.id).session()?.state]).toEqual([claims, 2, 'running']);

  fixed = true;
  expect(await s.view(fix.id).settled()).toBe('succeeded');
  const tip = s.remoteRef(branch);
  expect(git(bare, 'rev-parse', `${tip}~1`)).toBe(pushed);
  const mine = () => s.db.prepare('SELECT session_id AS id FROM board_link WHERE session_id IS NOT NULL AND session_id <> ?').all<{ id: string }>(first.id);
  await vi.waitFor(() => expect(mine()).toHaveLength(1), { timeout: 60_000 });
  const rework = mine()[0]?.id ?? '';
  expect(await s.view(rework).settled()).toBe('succeeded');
  expect(git(bare, 'rev-parse', `${s.remoteRef(branch)}~1`)).toBe(tip);
  expect(s.db.prepare('SELECT request FROM sessions WHERE id = ?').get<{ request: string }>(rework)?.request).toContain('Thiếu c');
  expect(t.state.claims).toBe(claims + 1);
});
