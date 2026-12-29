/// <reference lib="dom" />
// T-03-24: thẻ quyết định và dòng Memory trên màn session (F03 R11, R14), bản đóng gói E2E, engine thật + git thật.
// - AC-03-09: workflow của project có hai bước `decide`. Jev là máy chủ giả trên loopback (`fake-jev.ts`, adapter Jev thật), nên
//   số đúng là số test đã trả lời. `kind` đủ chắc → Jev quyết; `risk` không chắc → người chọn ở thẻ "Cần bạn". Dải bước và thẻ
//   hiện đúng xác suất, ngưỡng, nguồn của bản ghi `decisions`.
// - AC-03-13 (phần Phase 2, Q4-F03-4: chưa có mục do Jev chọn): bước agent nhận 2 mục memory do engine chọn và tự mở đọc 1 mục
//   khác (provider giả, `reads` của kịch bản) → dòng Memory và danh sách khớp bản ghi `memory_usage`.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { type JevQuestion, fakeJev } from './fake-jev.ts';
import { call, cleanupTmp, launch, openSession, prepare, repoWithRemote, stepStates, tmp, trustWorkflow } from './packaged.ts';

const REQUEST = 'Sửa lỗi refresh token ở src/auth/token.ts';

const createSession = async (win: Page, projectId: string, workflowId: string, title: string): Promise<string> =>
  (await call<{ session: { id: string } }>(win, 'session.create', { workflowId, projectId, title, request: REQUEST })).session.id;
const expectState = (win: Page, sessionId: string, state: string) =>
  expect.poll(async () => (await call<{ state: string }>(win, 'session.get', { sessionId })).state, { timeout: 120_000 }).toBe(state);
/** Số theo tiếng Việt như màn session hiện (dấu phẩy thập phân, tối đa hai chữ số lẻ). */
const vi = (n: number): string => n.toLocaleString('vi', { maximumFractionDigits: 2 });

// Khởi động exe dưới Playwright mất tới ~30 s trên máy dev; worktree thêm vài chục giây.
test.describe.configure({ timeout: 240_000 });
test.afterAll(cleanupTmp);

// ───────────────────────── AC-03-09 ─────────────────────────

const JEV_KEY = ['e2e', 'jev', randomBytes(16).toString('hex')].join('_');
const JEV_KEY_ENV = 'JEV_E2E_VAL';
const JEV_MODEL = 'jev-1.14.0';
/** Câu trả lời của Jev giả theo lời dặn của câu hỏi; số lẻ để thấy nếu giao diện làm tròn. */
const JEV_ANSWERS: Record<string, { choice: string; confidence: number; probabilities: Record<string, number> }> = {
  'What kind of change is it?': { choice: 'docs', confidence: 0.91, probabilities: { docs: 0.8637, feature: 0.1163, other: 0.02 } },
  'How risky is the change?': { choice: 'low', confidence: 0.55, probabilities: { low: 0.6137, high: 0.3363, other: 0.05 } },
};
const DECIDE_WORKFLOW = `schema: aidev/workflow@1
id: e2e-quyet-dinh
title: E2E quyết định
input: { request: required }
workspace: worktree
steps:
  - id: kind
    uses: decide
    with:
      state: "{{session.request}}"
      question:
        type: choice
        instructions: What kind of change is it?
        options: { docs: Changes documentation only, feature: Adds new behaviour }
      threshold: 0.85
      on_uncertain: human
  - id: risk
    uses: decide
    with:
      state: "{{session.request}}"
      question:
        type: choice
        instructions: How risky is the change?
        options: { low: Easy to revert, high: Hard to revert }
      threshold: 0.75
      on_uncertain: human
`;

interface DecisionRow {
  label: string | null;
  probability: number | null;
  threshold: number | null;
  source: string;
  latencyMs: number | null;
}
const decisionsOf = async (win: Page, sessionId: string, stepId: string): Promise<DecisionRow[]> =>
  (await call<{ items: DecisionRow[] }>(win, 'decisions.list', { sessionId, point: `step:${stepId}` })).items;

const stepButton = (win: Page, stepId: string): Locator => win.locator(`nav.ss-bar [data-step="${stepId}"]`);
/** Bấm bước `decide` trên dải bước, trả các thẻ quyết định mở ra (mới nhất trước). */
async function openDecisions(win: Page, stepId: string, count: number): Promise<Locator[]> {
  await stepButton(win, stepId).click();
  const cards = win.getByRole('region', { name: `Quyết định của bước ${stepId}` }).getByRole('region', { name: `${stepId} decide` });
  await expect(cards).toHaveCount(count);
  return cards.all();
}
/** Các hàng "tên: giá trị" của thẻ. */
async function rowsOf(card: Locator): Promise<Record<string, string>> {
  const [names, values] = await Promise.all([card.locator('dt').allTextContents(), card.locator('dd').allTextContents()]);
  return Object.fromEntries(names.map((n, i) => [n, values[i] ?? '']));
}
const optionsOf = (card: Locator): Locator => card.getByRole('list', { name: 'Xác suất từng phương án' }).getByRole('listitem');

test('T-03-24, AC-03-09: bước decide xong → dải bước và thẻ quyết định hiện đúng xác suất, ngưỡng, nguồn như bản ghi decisions (Jev quyết, Jev không chắc, người chọn)', async () => {
  const states: unknown[] = [];
  const answer = (q: JevQuestion, state: unknown): unknown => {
    states.push(state);
    return { type: 'choice', ...JEV_ANSWERS[q.instructions] };
  };
  const jev = await fakeJev({ key: JEV_KEY, answer });
  const p = repoWithRemote('aidev decide ', { '.aidev/workflows/quyet-dinh.yaml': DECIDE_WORKFLOW, 'README.md': '# e2e\n' });
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev decide home '), AIDEV_E2E_JEV_URL: jev.origin, [JEV_KEY_ENV]: JEV_KEY });
  try {
    const projectId = await prepare(win, p.repo, ['assistant'], { decisions: { keyEnv: JEV_KEY_ENV, model: JEV_MODEL } });
    await call(win, 'project.update', { projectId, settings: { decisions: { mode: 'on' } } });
    await trustWorkflow(win, projectId, 'e2e-quyet-dinh');
    const id = await createSession(win, projectId, 'e2e-quyet-dinh', 'Phiên quyết định');
    await expectState(win, id, 'waiting');
    await openSession(win, 'Phiên quyết định');

    // `kind`: 0,8637 vượt ngưỡng 0,85 → Jev quyết.
    await expect(stepButton(win, 'kind')).toContainText('docs 0.86');
    const [byJev] = await decisionsOf(win, id, 'kind');
    expect(byJev).toMatchObject({ label: 'docs', probability: 0.8637, threshold: 0.85, source: 'jev' });
    const [kind] = (await openDecisions(win, 'kind', 1)) as [Locator];
    await expect(kind.getByText('What kind of change is it?')).toBeVisible();
    expect(await rowsOf(kind)).toEqual({
      'Kết quả': 'docs', 'Xác suất': '0.8637', 'Ngưỡng': '0.85', 'Độ tin cậy': '0.91', 'Nguồn': 'Jev', Model: JEV_MODEL, 'Độ trễ': `${byJev?.latencyMs} ms`,
    });
    await expect(optionsOf(kind)).toHaveText([/^docs\s*0\.8637\s*✓ đã chọn \(ngưỡng 0\.85\)/, /^feature\s*0\.1163/, /^other\s*0\.02/]);
    // State hiện nguyên văn như Jev giả đã nhận, trong đó có yêu cầu của session.
    await kind.getByRole('button', { name: 'Xem state đã gửi' }).click();
    const sent = kind.getByLabel('State đã gửi tới Jev');
    await expect(sent).toContainText(REQUEST);
    expect(await sent.textContent()).toBe(states[0]);

    // `risk`: 0,6137 dưới ngưỡng 0,75 → người chọn ở thẻ "Cần bạn", khác phương án Jev nghiêng về.
    await win.getByRole('button', { name: 'Trả lời…', exact: true }).click(); // Thẻ đang là thanh (F03 R3b).
    await win.getByRole('list', { name: 'Phương án' }).getByRole('button', { name: 'high', exact: true }).click();
    await expectState(win, id, 'succeeded');
    expect(await stepStates(win, id)).toEqual({ kind: 'passed', risk: 'passed' });
    await expect(stepButton(win, 'risk')).toContainText('high');
    expect(await decisionsOf(win, id, 'risk')).toMatchObject([
      { label: 'high', probability: null, threshold: null, source: 'human' },
      { label: null, probability: null, threshold: 0.75, source: 'jev' },
    ]);
    const [human, unsure] = (await openDecisions(win, 'risk', 2)) as [Locator, Locator];
    expect(await rowsOf(human)).toMatchObject({ 'Kết quả': 'high', 'Xác suất': '—', 'Ngưỡng': '—', 'Nguồn': 'Người chọn' });
    await expect(optionsOf(human)).toHaveCount(0);
    expect(await rowsOf(unsure)).toMatchObject({ 'Kết quả': 'Chưa có kết quả', 'Ngưỡng': '0.75', 'Nguồn': 'Jev', 'Lý do': 'không chắc' });
    await expect(optionsOf(unsure)).toHaveText([/^low\s*0\.6137/, /^high\s*0\.3363/, /^other\s*0\.05/]);
  } finally {
    await app.close();
    jev.close();
  }
});

// ───────────────────────── AC-03-13 (phần Phase 2) ─────────────────────────

/** File mục memory đúng định dạng F15 R15. */
const memoryUnit = (id: string, o: { type: string; summary: string; paths: string; body: string }): string =>
  `---\nid: ${id}\ntitle: ${id}\nsummary: ${o.summary}\ntype: ${o.type}\npaths: [${o.paths}]\n${o.type === 'moc' ? '' : 'sources: [{ pr: 1 }]\n'}---\n${o.body}\n`;
const READ_FILE = '.aidev/memory/ui-mau.md';
/** Hai mục về auth khớp yêu cầu nên engine chọn; `ui-mau` không liên quan, chỉ có vì agent tự mở đọc. */
const MEMORY = {
  '.aidev/memory/auth-moc.md': memoryUnit('auth-moc', { type: 'moc', summary: 'Mục lục Auth', paths: 'src/auth/**', body: '- [[auth-token]]' }),
  '.aidev/memory/auth-token.md': memoryUnit('auth-token', { type: 'pitfall', summary: 'Refresh token phải qua TokenService', paths: 'src/auth/**', body: 'Gọi thẳng gây race.' }),
  [READ_FILE]: memoryUnit('ui-mau', { type: 'convention', summary: 'Màu lấy từ bảng màu', paths: 'apps/ui/**', body: 'Không viết mã màu.' }),
};
const AGENT_WORKFLOW = `schema: aidev/workflow@1
id: e2e-memory
title: E2E memory
input: { request: required }
workspace: worktree
steps:
  - id: code
    uses: agent
    with: { role: implementer, profile: read-only, prompt: "Làm theo yêu cầu." }
`;
const AGENT_SCRIPT = `schema: aidev/fake-script@1
steps:
  code: { reads: ["${READ_FILE}"], text: "E2E đã đọc memory" }
`;

type MemoryRecord = { unitId: string; tokensEst: number } & (
  | { kind: 'injected'; mode: 'active' | 'shadow'; strategy: string; level: string; score: number; reason: string }
  | { kind: 'read'; bytesRead: number }
);

test('T-03-24, AC-03-13: bước agent có 2 mục memory do engine chọn và tự đọc 1 mục → dòng Memory, điểm, lý do và dấu "tự đọc" khớp bản ghi memory_usage', async () => {
  const p = repoWithRemote('aidev memory ', { ...MEMORY, '.aidev/workflows/memory.yaml': AGENT_WORKFLOW, 'src/auth/token.ts': 'export const t = 1;\n', 'apps/ui/a.ts': 'export {};\n' });
  const script = path.join(tmp('aidev memory script '), 'kịch bản.yaml');
  fs.writeFileSync(script, AGENT_SCRIPT);
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev memory home '), AIDEV_E2E_FAKE_SCRIPT: script });
  try {
    const projectId = await prepare(win, p.repo, ['implementer']);
    await trustWorkflow(win, projectId, 'e2e-memory');
    const id = await createSession(win, projectId, 'e2e-memory', 'Phiên memory');
    await expectState(win, id, 'succeeded');

    // Bản ghi `memory_usage` của step run: 2 mục engine chọn, 1 mục agent tự đọc đúng số byte của file.
    const { items } = await call<{ items: { level: string; records: MemoryRecord[] }[] }>(win, 'session.memoryUsage', { sessionId: id });
    expect(items).toHaveLength(1);
    const records = items[0]?.records ?? [];
    const chosen = records.filter((r) => r.kind === 'injected').filter((r) => r.mode === 'active');
    const reads = records.filter((r) => r.kind === 'read');
    expect(new Map(chosen.map((r) => [r.unitId, `${r.level} ${r.reason}`]))).toEqual(new Map([['auth-token', 'summary engine'], ['auth-moc', 'map engine']]));
    expect(reads.map((r) => [r.unitId, r.bytesRead])).toEqual([['ui-mau', Buffer.byteLength(MEMORY[READ_FILE])]]);

    // Dòng Memory: mục tự đọc không tính vào số mục; token là tổng của các mục được chọn.
    await openSession(win, 'Phiên memory');
    const line = win.getByRole('button', { name: /^Memory:/ });
    const tokens = chosen.reduce((sum, r) => sum + r.tokensEst, 0);
    await expect(line).toHaveText(`▸ Memory: 2 mục (2 engine) · ≈ ${vi(tokens)} token (${items[0]?.level}, ${chosen[0]?.strategy}) · agent tự đọc 1`);

    // Danh sách: đúng cấp, token, điểm, lý do của từng bản ghi; mục tự đọc nằm riêng, có dấu và số byte.
    await line.click();
    for (const [unitId, group] of [['auth-moc', 'Cấp bản đồ'], ['auth-token', 'Cấp tóm tắt']] as const) {
      const r = chosen.find((x) => x.unitId === unitId);
      await expect(win.getByRole('region', { name: group }).getByRole('listitem')).toHaveText([`${unitId} · team · ≈ ${vi(r?.tokensEst ?? -1)} token · điểm ${vi(r?.score ?? -1)} · engine`]);
    }
    await expect(win.getByRole('region', { name: 'Agent tự mở đọc' }).getByRole('listitem')).toHaveText([`tự đọc ui-mau · team · ${vi(reads[0]?.bytesRead ?? -1)} byte`]);
  } finally {
    await app.close();
  }
});
