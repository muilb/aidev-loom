/// <reference lib="dom" />
// T-03-23: màn session (F03) của workflow `implement` trên bản đóng gói E2E, engine thật + git thật, provider giả theo
// kịch bản, remote bare cục bộ + `gh` giả (plan F10 Q8, không mạng). Bước `test` chạy check `unit` là script node trong
// repo: đẻ một tiến trình con, ghi "<pid script> <pid con>" rồi chờ file "cổng" (test mở cổng = check đạt); có file
// "trượt" thì thoát mã 1 ngay. Nhờ vậy "check đang chạy" và "check trượt" do test điều khiển, không đoán bằng thời gian.
// - AC-03-14: hết slot → chip `◌` kèm "Chờ slot (2/2 đang chạy)"; có PR → dòng git đúng branch (bấm chép đúng chuỗi) + link PR.
// - AC-03-15: chip và dải bước phân biệt trạng thái bằng ký hiệu, không dựa vào màu (kiểm ký hiệu ở chế độ thang xám).
// - AC-03-02: Huỷ (xác nhận) khi check đang chạy → `cancelled` ≤ 10 s, script check và tiến trình con đã chết.
// - AC-03-05: session `failed` resumable → "Chạy tiếp…" từ bước `code` kèm ghi chú → `queued`, prompt bước `code` có ghi chú.
// Ảnh chuẩn VI / JA của màn session (có PR): shots.ts, sinh bằng `e2e.yml` với `update_screenshots`.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { type Hooks, call, cleanupTmp, fakeGh, launch, openSession, prepare, repoWithRemote, stepItems, stepStates, tmp, trustWorkflow } from './packaged.ts';
import { LANGS, SHOTS_TAG, SHOT_ARGS, setLanguage, shot } from './shots.ts';

const PR_URL = 'https://github.example/o/r/pull/23';
const PR_TEXT = {
  vi: { feedback: 'App chưa đọc được PR ở host này. Chưa đọc được lần nào.', changes: 'Thay đổi (1)' },
  ja: { feedback: 'このホストの PR にはまだ対応していません。 まだ一度も読み込めていません。', changes: '変更 (1)' },
};
const NOTE = 'Ghi chú E2E: nhớ thêm ok.txt';
/** AC-03-02: từ lúc xác nhận Huỷ tới `cancelled` và hết tiến trình con. */
const CANCEL_MAX_MS = 10_000;

const SCRIPT = `schema: aidev/fake-script@1
steps:
  ghi-nho: { text: "không có gì đáng ghi", structured: { notes: [] } }
  plan:
    - text: "Plan E2E: sửa a.ts"
  code:
    - text: "E2E đã sửa a.ts"
      files:
        a.ts: "export const a = 2;\\n"
`;
// AC-03-02, AC-03-05 dùng workflow của project (`code` → `test`): prompt của `code` ngắn, check trượt thì session `failed`
// ngay (không vòng lặp). Test đó không đặt kịch bản: provider giả trả "fake: <200 ký tự cuối của prompt>", nên transcript
// cho thấy ghi chú đã vào prompt.
const WF_ID = 'e2e-code-check';
const PROJECT_WF = `schema: aidev/workflow@1
id: ${WF_ID}
title: E2E code rồi check
input: { request: required }
workspace: worktree
steps:
  - id: code
    uses: agent
    with: { role: implementer, profile: read-only, prompt: "Làm theo yêu cầu." }
  - id: test
    uses: check
    with: { checks: [unit] }
`;

const checkScript = (cfg: string): string => `import { spawn } from 'node:child_process';
import fs from 'node:fs';
const cfg = JSON.parse(fs.readFileSync(${JSON.stringify(cfg)}, 'utf8'));
if (fs.existsSync(cfg.fail)) { console.error('E2E: check trượt'); process.exit(1); }
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
fs.appendFileSync(cfg.pids, process.pid + ' ' + child.pid + '\\n');
const timer = setInterval(() => {
  if (!fs.existsSync(cfg.gate)) return;
  clearInterval(timer);
  child.kill();
  process.exit(0);
}, 100);
`;

/** Repo + thư mục điều khiển check: mở cổng (đạt), bật / tắt "trượt", đọc pid mỗi lần check chạy tới chỗ chờ cổng. */
function rig(prefix: string) {
  const ctl = tmp(`${prefix} ctl `);
  const gate = path.join(ctl, 'cổng mở');
  const fail = path.join(ctl, 'trượt');
  const pids = path.join(ctl, 'pids.txt');
  const cfg = path.join(ctl, 'check.json');
  fs.writeFileSync(cfg, JSON.stringify({ gate, fail, pids }));
  const script = path.join(ctl, 'kịch bản.yaml');
  fs.writeFileSync(script, SCRIPT);
  const p = repoWithRemote(`${prefix} `, {
    '.aidev/workflows/code-check.yaml': PROJECT_WF,
    '.aidev/checks.yaml': 'schema: aidev/checks@1\nchecks:\n  unit: { run: "node scripts/check.mjs", timeout: 300 }\n',
    'scripts/check.mjs': checkScript(cfg),
    'a.ts': 'export const a = 1;\n',
  });
  return {
    repo: p.repo,
    home: tmp(`${prefix} home `),
    script,
    openGate: () => fs.writeFileSync(gate, ''),
    setFail: (on: boolean) => (on ? fs.writeFileSync(fail, '') : fs.rmSync(fail, { force: true })),
    runs: () => (fs.existsSync(pids) ? fs.readFileSync(pids, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => l.split(' ').map(Number)) : []),
  };
}

const alive = (pid: number): boolean => { try { return process.kill(pid, 0); } catch { return false; } };

type Detail = {
  seq: number; state: string; stateReason: string | null; resumable: boolean; waitingFor: string | null; currentStepId: string | null;
  queueReason: { kind: string; running?: number; max?: number } | null; git?: { branch: string; prUrl: string | null } | null;
};
const detail = (win: Page, sessionId: string): Promise<Detail> => call<Detail>(win, 'session.get', { sessionId });
const create = async (win: Page, projectId: string, title: string, workflowId = 'implement'): Promise<string> =>
  (await call<{ session: { id: string } }>(win, 'session.create', { workflowId, projectId, title, request: `${title}: sửa a.ts` })).session.id;

const header = (win: Page) => win.locator('header.sh');
const chip = (win: Page) => header(win).locator('.sh-chip');
/** Dòng "đang làm gì" cuối hội thoại (F03 R4b). */
const live = (win: Page) => win.locator('.sv .lv');
/** Ký hiệu trên dải bước theo `stepId` (đọc DOM, không đọc màu). */
const stripSymbols = (win: Page): Promise<Record<string, string>> =>
  win.locator('nav.ss-bar .ss-step').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.getAttribute('data-step') ?? '', e.querySelector('.ss-symbol')?.textContent?.trim() ?? ''])));
/** F03 R2: ký hiệu của từng trạng thái bước (apps/ui `STEP_SYMBOL`). */
const STEP_SYMBOL: Record<string, string> = { not_started: '·', pending: '◌', running: '▶', passed: '✓', failed: '✕', skipped: '–', cancelled: '⊘' };
const expectStrip = async (win: Page, sessionId: string): Promise<Record<string, string>> => {
  const states = await stepStates(win, sessionId);
  await expect.poll(() => stripSymbols(win)).toEqual(Object.fromEntries(Object.entries(states).map(([id, s]) => [id, STEP_SYMBOL[s]])));
  return states;
};
const clipboardText = (app: ElectronApplication) => app.evaluate(({ clipboard }) => clipboard.readText());

// Khởi động exe dưới Playwright mất tới ~30 s trên máy dev; mỗi test vài worktree + check + push.
test.describe.configure({ timeout: 360_000 });
test.afterAll(cleanupTmp);

test('T-03-23, AC-03-14, AC-03-15: hết slot → chip ◌ "Chờ slot (2/2 đang chạy)"; implement tới PR → dải bước bằng ký hiệu (thang xám), chép đúng branch, link PR; ảnh màn session VI/JA', { tag: SHOTS_TAG }, async () => {
  const r = rig('aidev sview');
  const gh = fakeGh(PR_URL);
  const { app, win } = await launch({ AIDEV_HOME: r.home, AIDEV_E2E_FAKE_SCRIPT: r.script, AIDEV_E2E_GH: gh.ghPath, GH_CONFIG_DIR: tmp('aidev-gh-config-') }, SHOT_ARGS);
  try {
    // Trần chung 2, trần mỗi project 3: session thứ ba chờ slot chung ("Chờ slot"), không phải slot của project.
    const projectId = await prepare(win, r.repo, ['planner', 'implementer'], { limits: { maxParallel: 2, maxPerProject: 3 } });
    const a = await create(win, projectId, 'Phiên A');
    const b = await create(win, projectId, 'Phiên B');
    await expect.poll(() => r.runs().length, { timeout: 120_000 }).toBe(2);
    const c = await create(win, projectId, 'Phiên C');

    // AC-03-14 (nửa sau): hết slot → `queued`, chip `◌` kèm lý do; dải bước chưa bước nào chạy.
    expect(await detail(win, c)).toMatchObject({ state: 'queued', queueReason: { kind: 'slots', running: 2, max: 2 } });
    await openSession(win, 'Phiên C');
    await expect(chip(win)).toHaveText(/^◌\s*Đang xếp hàng · Chờ slot \(2\/2 đang chạy\)$/);
    expect(new Set(Object.values(await expectStrip(win, c)))).toEqual(new Set(['not_started']));
    // AC-03-16: dòng "đang làm gì" cuối hội thoại, theo bước đang chạy thật của engine.
    await expect(live(win)).toHaveText(/^◌Chờ slot \(2\/2 đang chạy\)/);

    // Check đang chạy: chip `▶`, bước `test` `▶`, bước trước `✓`, `approve-plan` bỏ qua `–`.
    await openSession(win, 'Phiên A');
    await expect(chip(win)).toHaveText(/^▶\s*Đang chạy/);
    expect(await expectStrip(win, a)).toMatchObject({ plan: 'passed', 'approve-plan': 'skipped', code: 'passed', commit: 'passed', test: 'running', approve: 'not_started' });
    await expect(live(win)).toHaveText(/^Bước testĐang chạy kiểm tra.*\d+:\d{2}$/);
    await expect(live(win).locator('.lv-spin')).toHaveCount(1);

    // Mở cổng: A tới thẻ duyệt (chip `●`), duyệt trên thẻ → policy → push + `gh pr create` giả → `succeeded`.
    r.openGate();
    const card = win.getByRole('region', { name: 'Cần bạn · Duyệt thay đổi' });
    await expect(card).toBeVisible({ timeout: 120_000 });
    // B rồi C (C chỉ chạy khi có slot) cũng dừng ở thẻ duyệt trước khi duyệt A: thứ tự trong cây cố định cho ảnh chuẩn.
    for (const id of [b, c]) await expect.poll(async () => (await detail(win, id)).waitingFor, { timeout: 120_000 }).toBe('approval');
    await expect(chip(win)).toHaveText(/^●\s*Đang chờ/);
    await expect(live(win)).toHaveText(/^●Bước approveĐang chờ bạn trả lời ở thẻ Cần bạn/);
    await card.getByRole('button', { name: /^Duyệt/ }).click();
    await expect.poll(async () => (await detail(win, a)).state, { timeout: 120_000 }).toBe('succeeded');
    await expect(chip(win)).toHaveText(/^✓\s*Hoàn thành$/);
    await expect(live(win)).toHaveCount(0);
    const done = await expectStrip(win, a);
    expect(done).toMatchObject({ plan: 'passed', 'approve-plan': 'skipped', code: 'passed', commit: 'passed', test: 'passed', approve: 'passed', policy: 'passed', pr: 'passed' });

    // AC-03-14 (nửa đầu): dòng git hiện `aidev/<user>/<seq>-<slug>` (user = login của `gh` giả), bấm chép đúng chuỗi; link PR.
    const d = await detail(win, a);
    const branch = d.git?.branch ?? '';
    expect(branch).toMatch(new RegExp(`^aidev/dev-a/${d.seq}-[a-z0-9-]+$`));
    const copy = header(win).getByRole('button', { name: `Chép branch ${branch}` });
    await expect(copy).toHaveText(branch);
    await app.evaluate(({ clipboard }) => clipboard.clear());
    await copy.click();
    await expect.soft(header(win).getByRole('status')).toHaveText('Đã chép tên branch.');
    // T-16-77: lần đọc đầu có lúc chưa ra chữ vừa chép (clipboard.e2e.ts).
    await expect.soft.poll(() => clipboardText(app), { timeout: 5_000 }).toBe(branch);
    // Link PR nằm trong "Chi tiết" (F03 R1a).
    await header(win).getByRole('button', { name: 'Chi tiết' }).click();
    const prLink = header(win).getByRole('link', { name: 'Mở PR' });
    await expect(prLink).toHaveAttribute('href', PR_URL);
    await prLink.click();
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { __aidevE2E: Hooks }).__aidevE2E.shellOpened())).toContainEqual({ kind: 'url', target: PR_URL });
    expect(gh.calls().find((x) => x.args[0] === 'pr' && x.args[1] === 'create')?.args).toContain(`--head=${branch}`);

    // AC-03-15: thang xám (bộ lọc CSS cả trang) → chip và dải bước vẫn hiện ký hiệu riêng của từng trạng thái.
    await win.evaluate(() => (document.documentElement.style.filter = 'grayscale(1)'));
    await expect(chip(win).locator('.state-symbol')).toHaveText('✓');
    await expect(win.locator('nav.ss-bar .ss-step[data-step="approve-plan"] .ss-symbol')).toHaveText('–');
    await expect(win.locator('nav.ss-bar .ss-step[data-step="pr"] .ss-symbol')).toBeVisible();
    const gray = test.info().outputPath('thang-xam.png');
    await win.screenshot({ path: gray, animations: 'disabled' });
    test.info().attachments.push({ name: 'thang-xam.png', contentType: 'image/png', path: gray });
    await win.evaluate(() => (document.documentElement.style.filter = ''));
    // Mỗi trạng thái bước đã gặp có ký hiệu khác nhau; 7 ký hiệu của dải bước đôi một khác nhau.
    expect(new Set(Object.values(STEP_SYMBOL)).size).toBe(Object.keys(STEP_SYMBOL).length);

    // Ảnh chuẩn VI / JA: màn session đã có PR (B, C vẫn chờ duyệt nên cây và thanh trạng thái không đổi nữa).
    for (const lang of LANGS) {
      // Fetch lại ngay trước khi mở lại trang: thanh trạng thái luôn ghi "main bây giờ", không đổi theo máy nhanh hay chậm.
      await call(win, 'project.fetch', { projectId });
      await setLanguage(win, lang);
      await openSession(win, 'Phiên A');
      await header(win).locator('.sh-details-toggle').click();
      await expect(header(win).locator('.sh-git-pr')).toHaveAttribute('href', PR_URL);
      await header(win).locator('.sh-details-toggle').click();
      await expect(win.locator('nav.ss-bar .ss-step')).toHaveCount(Object.keys(done).length);
      // Hai phần tải sau, chờ đủ rồi mới chụp. Link PR giả khác host với remote của repo thử nên dòng góp ý ghi lý do không đọc được.
      await expect(header(win).locator('.sh-warn-line')).toHaveText(PR_TEXT[lang].feedback);
      await expect(win.getByRole('tab', { name: PR_TEXT[lang].changes, exact: true })).toBeVisible();
      await shot(win, lang, 'session-pr', { mask: [win.locator('.ss-meta')] });
    }
  } finally {
    await app.close();
  }
});

test('T-03-23, AC-03-02, AC-03-05: Huỷ khi check đang chạy → cancelled ≤ 10 s, không còn tiến trình con; failed resumable → Chạy tiếp từ `code` + ghi chú → queued, prompt có ghi chú', async () => {
  const r = rig('aidev sview2');
  const { app, win } = await launch({ AIDEV_HOME: r.home, AIDEV_E2E_GH: fakeGh(PR_URL).ghPath, GH_CONFIG_DIR: tmp('aidev-gh-config-') });
  try {
    const projectId = await prepare(win, r.repo, ['planner', 'implementer']);

    // AC-03-02: check đang chạy (script + tiến trình con còn sống) → Huỷ ở header, xác nhận.
    await trustWorkflow(win, projectId, WF_ID);
    const x = await create(win, projectId, 'Phiên huỷ', WF_ID);
    await expect.poll(() => r.runs().length, { timeout: 120_000 }).toBe(1);
    const pids = r.runs()[0] ?? [];
    expect(pids).toHaveLength(2);
    expect(pids.filter(alive)).toEqual(pids);
    await openSession(win, 'Phiên huỷ');
    expect((await stepStates(win, x))['test']).toBe('running');
    await header(win).getByRole('button', { name: 'Huỷ', exact: true }).click();
    const confirm = win.getByRole('alertdialog', { name: 'Huỷ session này?' });
    const started = Date.now();
    await confirm.getByRole('button', { name: 'Huỷ session' }).click();
    await expect.poll(async () => (await detail(win, x)).state, { timeout: CANCEL_MAX_MS }).toBe('cancelled');
    await expect.poll(() => pids.filter(alive), { timeout: Math.max(1_000, CANCEL_MAX_MS - (Date.now() - started)) }).toEqual([]);
    expect(Date.now() - started).toBeLessThanOrEqual(CANCEL_MAX_MS);
    // Session `cancelled` trước, bước chỉ đóng sau khi check đã dừng hẳn (F03 R8): chờ tới đó, vẫn trong hạn 10 s.
    await expect.poll(async () => (await stepStates(win, x))['test'], { timeout: Math.max(1_000, CANCEL_MAX_MS - (Date.now() - started)) }).toBe('cancelled');
    await expect(chip(win)).toHaveText(/^⊘\s*Đã huỷ$/);
    expect((await expectStrip(win, x))['test']).toBe('cancelled');

    // AC-03-05: check trượt → `failed` resumable ở bước `test`.
    r.setFail(true);
    const y = await create(win, projectId, 'Phiên chạy tiếp', WF_ID);
    await expect.poll(async () => (await detail(win, y)).state, { timeout: 120_000 }).toBe('failed');
    expect(await detail(win, y)).toMatchObject({ stateReason: 'step_failed', resumable: true, currentStepId: 'test' });
    await openSession(win, 'Phiên chạy tiếp');
    await expect(chip(win)).toHaveText(/^✕\s*Thất bại · bước thất bại$/);
    expect(await expectStrip(win, y)).toMatchObject({ code: 'passed', test: 'failed' });

    // Hộp thoại "Chạy tiếp…": chọn bước `code` (đứng trước bước đang dở), ghi chú. Check lần này chờ cổng (chưa mở).
    r.setFail(false);
    await header(win).getByRole('button', { name: 'Chạy tiếp…' }).click();
    const dlg = win.getByRole('dialog', { name: 'Chạy tiếp session' });
    await dlg.getByRole('radio', { name: /^code\b/ }).check();
    await dlg.getByRole('textbox', { name: 'Ghi chú' }).fill(NOTE);
    await dlg.getByRole('button', { name: 'Chạy tiếp', exact: true }).click();
    await expect(dlg).toBeHidden();

    // Về hàng đợi (event `session_state` failed → queued) rồi chạy lại từ `code` (lần 2), tới check đang chờ cổng.
    await expect.poll(() => r.runs().length, { timeout: 120_000 }).toBe(2);
    const events = (await call<{ items: { type: string; payload: { from?: string; to?: string } }[] }>(win, 'session.events', { sessionId: y, limit: 200 })).items;
    expect(events.filter((e) => e.type === 'session_state').map((e) => `${e.payload.from}>${e.payload.to}`)).toContain('failed>queued');
    expect((await stepItems(win, y)).find((s) => s.stepId === 'code')?.attempts).toBe(2);
    // Prompt của bước `code` mới có ghi chú (lần đầu không có): provider giả nhắc lại đuôi prompt, hiện ở khung hội thoại.
    const page = await call<{ items: { item: { type: string; text?: string } }[] }>(win, 'session.transcript', { sessionId: y });
    const replies = page.items.filter((e) => e.item.type === 'text').map((e) => e.item.text ?? '');
    expect(replies.map((t) => t.includes(NOTE))).toEqual([false, true]);
    expect(replies[1]).toMatch(/Làm theo yêu cầu\.$/);
    await expect(win.getByRole('log').getByText(NOTE).first()).toBeVisible();

    // Mở cổng: check đạt, workflow hết bước → `succeeded`.
    r.openGate();
    await expect.poll(async () => (await detail(win, y)).state, { timeout: 120_000 }).toBe('succeeded');
  } finally {
    await app.close();
  }
});
