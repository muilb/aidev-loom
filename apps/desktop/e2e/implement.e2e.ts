/// <reference lib="dom" />
// T-06-41 (kế hoạch Phase 2 §3 tiêu chí 1): workflow built-in `implement` trên bản đóng gói E2E, engine thật + git thật.
// Không mạng (plan F10 Q8): remote là repo bare cục bộ, `gh` là script giả (`.cmd` gọi node) ghi lại đối số và in link PR.
// Provider giả chạy theo kịch bản `aidev/fake-script@1` (như `aidev-cli --fake-script`, T-06-36): `code` ghi file vào
// worktree để check `unit` đạt. Bản E2E nhận đường dẫn kịch bản và `gh` giả qua env `AIDEV_E2E_FAKE_SCRIPT` / `AIDEV_E2E_GH`,
// chỉ đọc khi hằng build `__AIDEV_E2E__` bật (engine-host `e2e-deps.ts`; bản phát hành không có, test bundle-release).
// Tạo session, duyệt thẻ và mở link PR đều đi qua UI; chỉ phần chuẩn bị (vai trò → fake, tin cậy lệnh) gọi API như
// project-workflow.e2e.ts.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { type Hooks, call, cleanupTmp, fakeGh, git, launch, prepare, repoWithRemote, sessionIds, stepItems, stepStates, tmp } from './packaged.ts';

const PR_URL = 'https://github.example/o/r/pull/41';
const REQUEST = 'E2E implement: add ok.txt';
const SCRIPT = `schema: aidev/fake-script@1
steps:
  ghi-nho: { text: "không có gì đáng ghi", structured: { notes: [] } }
  plan:
    - text: "Plan E2E: thêm ok.txt, sửa a.ts"
  code:
    - text: "E2E đã sửa a.ts và thêm ok.txt"
      files:
        a.ts: "export const a = 2;\\n"
        ok.txt: "ok\\n"
`;

/** Repo (clone của remote bare cục bộ): check `unit` đạt khi `ok.txt` đã commit. */
const fixture = () => repoWithRemote('aidev impl ', {
  '.aidev/checks.yaml': 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git ls-files --error-unmatch ok.txt", timeout: 60 }\n',
  'a.ts': 'export const a = 1;\n',
});

// Khởi động exe dưới Playwright mất tới ~30 s trên máy dev; worktree + check + push thêm vài chục giây.
test.describe.configure({ timeout: 240_000 });

test.afterAll(cleanupTmp);

test('T-06-41, M2: implement từ UI với provider giả → check pass → duyệt trên thẻ → PR qua `gh` giả, thấy link PR (remote bare, không mạng)', async () => {
  const p = fixture();
  const gh = fakeGh(PR_URL);
  const scriptFile = path.join(tmp('aidev impl script '), 'kịch bản.yaml');
  fs.writeFileSync(scriptFile, SCRIPT);
  const home = tmp('aidev impl home ');
  const { app, win } = await launch({ AIDEV_HOME: home, AIDEV_E2E_FAKE_SCRIPT: scriptFile, AIDEV_E2E_GH: gh.ghPath, GH_CONFIG_DIR: tmp('aidev-gh-config-') });
  try {
    const projectId = await prepare(win, p.repo, ['planner', 'implementer']);

    // F02 R1: Ctrl+N → Session mới → workflow built-in `implement`, yêu cầu, Bắt đầu.
    await win.keyboard.press('Control+N');
    const dlg = win.getByRole('dialog', { name: 'Session mới' });
    await dlg.getByRole('combobox', { name: 'Project' }).selectOption(projectId);
    await dlg.getByRole('radio', { name: /^Thực hiện một thay đổi(?!,)/ }).check();
    await dlg.getByRole('textbox', { name: 'Yêu cầu' }).fill(REQUEST);
    const start = dlg.getByRole('button', { name: 'Bắt đầu' });
    await expect(start).toHaveAttribute('aria-disabled', 'false');
    await start.click();
    await expect(dlg).toBeHidden();

    // plan → code (ghi file theo kịch bản) → commit → check `unit` đạt lần đầu → chờ duyệt ở `approve`.
    const card = win.getByRole('region', { name: 'Cần bạn · Duyệt thay đổi' });
    await expect(card).toBeVisible({ timeout: 120_000 });
    const ids = await sessionIds(win, projectId);
    expect(ids).toHaveLength(1);
    const sessionId = ids[0] ?? '';
    expect(await call<{ state: string; waitingFor: string | null; currentStepId: string | null }>(win, 'session.get', { sessionId })).toMatchObject({
      state: 'waiting', waitingFor: 'approval', currentStepId: 'approve',
    });
    expect(await stepStates(win, sessionId)).toMatchObject({ plan: 'passed', 'approve-plan': 'skipped', code: 'passed', commit: 'passed', test: 'passed' });
    expect((await stepItems(win, sessionId)).find((s) => s.stepId === 'test')?.attempts).toBe(1);
    // Thẻ duyệt: tóm tắt diff qua `session.diff` và kết quả check qua `session.checks` (engine nối ở T-03-12).
    await expect(card).toContainText('Thay đổi: 2 file');
    await expect(card).toContainText('đạt');
    // Chưa duyệt → chưa đẩy branch, chưa gọi `gh pr create`.
    expect(gh.calls().some((c) => c.args[0] === 'pr' && c.args[1] === 'create')).toBe(false);

    // F09: duyệt ngay trên thẻ → policy (tự chèn) → `git.pr` đẩy lên remote bare + `gh pr create` → succeeded.
    await card.getByRole('button', { name: /^Duyệt/ }).click();
    await expect.poll(async () => (await call<{ state: string }>(win, 'session.get', { sessionId })).state, { timeout: 120_000 }).toBe('succeeded');
    expect(await stepStates(win, sessionId)).toMatchObject({ approve: 'passed', policy: 'passed', pr: 'passed' });

    // F03 R1a, R1c: "Chi tiết" của header có link PR; bấm → main định mở đúng URL (bản E2E chỉ ghi lại, không mở trình duyệt).
    await win.locator('header.sh').getByRole('button', { name: 'Chi tiết' }).click();
    const prLink = win.getByRole('link', { name: 'Mở PR' });
    await expect(prLink).toHaveAttribute('href', PR_URL, { timeout: 30_000 });
    await prLink.click();
    await expect
      .poll(() => app.evaluate(() => (globalThis as unknown as { __aidevE2E: Hooks }).__aidevE2E.shellOpened()))
      .toContainEqual({ kind: 'url', target: PR_URL });

    // Q8: chỉ `gh` giả được gọi; branch theo login giả lên remote bare, có file agent ghi.
    const create = gh.calls().find((c) => c.args[0] === 'pr' && c.args[1] === 'create');
    expect(create?.args).toContain('--body-file=-');
    const branch = create?.args.find((a) => a.startsWith('--head='))?.slice('--head='.length) ?? '';
    expect(branch).toMatch(/^aidev\/dev-a\//);
    const pushed = git(p.root, 'ls-remote', p.bare, `refs/heads/${branch}`).split(/\s+/)[0] ?? '';
    expect(pushed).toMatch(/^[0-9a-f]{40}$/);
    expect(git(p.root, '--git-dir', p.bare, 'show', `${pushed}:ok.txt`)).toBe('ok');
    expect(git(p.root, '--git-dir', p.bare, 'show', `${pushed}:a.ts`)).toBe('export const a = 2;');
  } finally {
    await app.close();
  }
});
