// T-17-71: "Dừng hết" giữ cả ba loại session đang chờ (F17 R17, AC-17-38), với trạm thật và agent giả.
import { type BoardStatus, workflowTrustFiles, type WorkflowTrustInfo } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { NO_AGENT, type Seat, SLOW, team } from './agents.ts';

const ASK = JSON.stringify({
  schema: 'aidev/workflow@1', id: 'hoi', title: 'Hỏi', input: { request: 'required' }, workspace: 'worktree',
  steps: [{ id: 'ask', uses: 'input', with: { question: 'Phạm vi?', schema: { scope: { type: 'enum', values: ['nho', 'du'] } } } }],
});

interface Row { id: string; state: string; waitingFor: string | null }
const db = (b: Seat) => b.app.engine().services.db;
const session = (b: Seat, title: string) => db(b).prepare('SELECT id, state, waiting_for AS waitingFor FROM sessions WHERE title = ?').get<Row>(title);
const now = (b: Seat, ...titles: string[]) => titles.map((title) => [session(b, title)?.state, session(b, title)?.waitingFor]);
const kept = async (b: Seat) => (await b.app.query<BoardStatus>('board.status')).waitingSessions;

it.skipIf(NO_AGENT)('AC-17-38: một đang chạy, ba đang chờ duyệt, chờ nhập, chờ session con → bảng nói ba session được giữ; "Dừng hết" chỉ huỷ session đang chạy, session được giữ làm tiếp được', async () => {
  const { a, desk, ready } = await team();
  const b = await desk({
    files: { '.aidev/workflows/hoi.yaml': ASK }, board: { level: 1, maxSessions: 1 },
    agent: ({ prompt }) => (prompt.includes('Đang chạy') ? { until: () => false } : {}),
  });
  const at = { projectId: b.projectId, id: 'hoi' };
  const info = await b.app.query<WorkflowTrustInfo>('workflow.trustInfo', at);
  await b.app.command('workflow.trust', { ...at, configSha: info.configSha, files: workflowTrustFiles(info) });

  const cards: Record<string, string> = {};
  for (const [title, workflow] of [['Chờ duyệt', 'implement'], ['Chờ nhập', 'hoi'], ['Chờ con', 'hoi'], ['Đang chạy', 'implement']] as const) {
    cards[title] = await ready([b], { title, request: title, workflow });
  }
  await b.accept();
  const held = () => now(b, 'Chờ duyệt', 'Chờ nhập', 'Chờ con');
  await expect.poll(held, { timeout: SLOW }).toEqual([['waiting', 'approval'], ['waiting', 'input'], ['waiting', 'input']]);
  // Chưa bước nào của workflow tạo session con, nên đặt thẳng loại chờ này vào dữ liệu của máy.
  db(b).prepare("UPDATE sessions SET waiting_for = 'children' WHERE id = ?").run(session(b, 'Chờ con')?.id);
  // Đủ ba việc đợi người thì máy thôi tự lấy (R13); bấm "Bắt đầu" thì vẫn chạy.
  await b.start(cards['Đang chạy'] ?? '');
  await expect.poll(() => b.turns.some((t) => t.prompt.includes('Đang chạy')), { timeout: SLOW }).toBe(true);
  expect([await kept(b), now(b, 'Đang chạy')]).toEqual([3, [['running', null]]]);

  const from = Date.now();
  expect(await b.app.command('board.stopAll', { confirmed: true })).toEqual({ cancelled: 1 });
  await expect.poll(() => session(b, 'Đang chạy')?.state, { timeout: 10_000 }).toBe('cancelled');
  expect(Date.now() - from).toBeLessThan(10_000);
  expect(held()).toEqual([['waiting', 'approval'], ['waiting', 'input'], ['waiting', 'children']]);
  expect(await kept(b)).toBe(3);
  await a.sees(cards['Đang chạy'] ?? '', { state: 'doing', blocked: { reason: 'cancelled' } });
  for (const title of ['Chờ duyệt', 'Chờ nhập', 'Chờ con']) await a.sees(cards[title] ?? '', { state: 'doing', blocked: null });

  expect(await b.approve(session(b, 'Chờ duyệt')?.id ?? '', 'approve')).toBe('succeeded');
  const asked = db(b).prepare("SELECT id FROM approvals WHERE session_id = ? AND state = 'pending'").get<{ id: string }>(session(b, 'Chờ nhập')?.id);
  await b.app.command('input.submit', { approvalId: asked?.id, values: { scope: 'nho' } });
  await expect.poll(() => session(b, 'Chờ nhập')?.state, { timeout: SLOW }).toBe('succeeded');
  expect([await kept(b), b.app.errors.map(String)]).toEqual([1, []]);
}, 2 * SLOW);
