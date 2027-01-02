/// <reference lib="dom" />
// T-10-29 trên bản đóng gói E2E, engine thật + git thật + provider giả: lệnh tạo PR của project chạy lỗi (F10 R6, R6e, §5; AC-10-21) → branch
// vẫn lên remote, "Chi tiết" có link tạo PR, hai nút sao chép, lý do và phần cuối stderr.
// Ảnh nền sáng và tối, VI / JA chỉ để xem ở artifact `e2e-screens`, không so ảnh chuẩn.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { call, cleanupTmp, fakeGh, git, launch, openSession, prepare, repoWithRemote, tmp } from './packaged.ts';
import { LANGS, SHOT_ARGS, setLanguage, settle } from './shots.ts';

const SCRIPT = `schema: aidev/fake-script@1
steps:
  ghi-nho: { text: "không có gì đáng ghi", structured: { notes: [] } }
  plan:
    - text: "Plan E2E: sửa a.ts"
  code:
    - text: "E2E đã sửa a.ts"
      files: { a.ts: "export const a = 2;\\n" }
`;
/** `git` có sẵn trên mọi máy chạy test; lệnh con không có thì thoát mã 1 và in lỗi ra stderr. */
const PROJECT = `schema: aidev/project@1
pr:
  host: other
  new_url: "https://git.example.test/team/app/new?from={branch}&to={base}"
  create: ["git", "tao-pr-e2e", "--title={title}"]
`;
const TEXT = {
  vi: { title: 'Sao chép tiêu đề', reason: 'Lệnh tạo PR của project chạy lỗi.', stderr: 'Xem lỗi lệnh in ra' },
  ja: { title: 'タイトルをコピー', reason: 'プロジェクトの PR 作成コマンドがエラーになりました。', stderr: 'コマンドのエラー出力を見る' },
};

test.describe.configure({ timeout: 240_000 });
test.afterAll(cleanupTmp);

test('AC-10-21, F10 R6e: lệnh tạo PR của project lỗi → branch đã đẩy, "Chi tiết" có link, hai nút sao chép, lý do và stderr; ảnh sáng và tối', async () => {
  const p = repoWithRemote('aidev pr compare ', {
    '.aidev/project.yaml': PROJECT, '.aidev/checks.yaml': 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git --version", timeout: 60 }\n', 'a.ts': 'export const a = 1;\n',
  });
  const script = path.join(tmp('aidev pr compare script '), 'kịch bản.yaml');
  fs.writeFileSync(script, SCRIPT);
  const gh = fakeGh('https://github.example/o/r/pull/1');
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev pr compare home '), AIDEV_E2E_FAKE_SCRIPT: script, AIDEV_E2E_GH: gh.ghPath, GH_CONFIG_DIR: tmp('aidev-gh-config-') }, SHOT_ARGS);
  try {
    const projectId = await prepare(win, p.repo, ['planner', 'implementer']);
    await call(win, 'settings.update', { general: { theme: 'system' } });
    const { session } = await call<{ session: { id: string } }>(win, 'session.create', { workflowId: 'implement', projectId, title: 'Sửa a.ts', request: 'sửa a.ts' });
    await openSession(win, 'Sửa a.ts');
    const card = win.getByRole('region', { name: 'Cần bạn · Duyệt thay đổi' });
    await expect(card).toBeVisible({ timeout: 120_000 });
    await card.getByRole('button', { name: /^Duyệt/ }).click();
    const detail = () => call<{ state: string; git?: { branch: string } | null }>(win, 'session.get', { sessionId: session.id });
    await expect.poll(async () => (await detail()).state, { timeout: 120_000 }).toBe('succeeded');
    const branch = (await detail()).git?.branch ?? '';
    expect(git(p.root, 'ls-remote', p.bare, `refs/heads/${branch}`)).toMatch(/^[0-9a-f]{40}/);

    const header = win.locator('header.sh');
    for (const lang of LANGS) {
      await setLanguage(win, lang);
      await openSession(win, 'Sửa a.ts');
      await header.locator('.sh-details-toggle').click();
      await expect(header.getByRole('link', { name: /git\.example\.test\/team\/app\/new/ })).toHaveAttribute('href', /^https:\/\/git\.example\.test\/team\/app\/new\?from=/);
      await expect(header.getByRole('button', { name: TEXT[lang].title })).toBeVisible();
      await expect(header).toContainText(TEXT[lang].reason);
      await header.locator('details > summary', { hasText: TEXT[lang].stderr }).click();
      await expect(header.locator('.sh-git-stderr')).toContainText('tao-pr-e2e');
      for (const colorScheme of ['light', 'dark'] as const) {
        await win.emulateMedia({ colorScheme });
        await expect(win.locator('html')).toHaveAttribute('data-theme', colorScheme);
        await settle(win);
        const out = path.join(test.info().project.outputDir, 'screens', path.basename(test.info().file), `${lang}-pr-compare-${colorScheme}.png`);
        await win.screenshot({ path: out, animations: 'disabled', caret: 'hide' });
      }
      await win.emulateMedia({ colorScheme: 'light' });
    }
  } finally {
    await app.close();
  }
});
