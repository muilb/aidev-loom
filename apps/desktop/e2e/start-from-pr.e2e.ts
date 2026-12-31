/// <reference lib="dom" />
// T-10-62 trên bản đóng gói E2E: session bắt đầu từ một PR đang mở (F10 R17–R20, F02 R7b), engine thật + git thật + `gh` giả + provider giả.
// Từ hộp Session mới tới nhận xét của AI; workflow là file yml của project, có bước `check` nên phải đồng ý trước.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { call, cleanupTmp, fakeGh, git, launch, openSession, prepare, repoWithRemote, sessionIds, tmp, trustWorkflow } from './packaged.ts';
import { SHOT_ARGS, settle } from './shots.ts';

const WEB = 'https://github.com/team/app';
const PR_URL = `${WEB}/pull/7`;
const FINDING = 'Thiếu test cho giỏ trống';
const SCRIPT = `schema: aidev/fake-script@1
steps:
  review:
    - text: ""
      structured: { verdict: fail, findings: [{ ref: null, file: gio.js, line: 1, severity: major, message: "${FINDING}" }] }
`;
const WORKFLOW = `schema: aidev/workflow@1
id: xem-pr
title: Xem PR có kiểm tra
input: { request: required }
workspace: worktree
steps:
  - { id: unit, uses: check, with: { checks: [unit] } }
  - { id: review, uses: review, with: { threshold: { max_critical: 1000, max_major: 1000 } } }
`;
const FILES = {
  '.aidev/workflows/xem-pr.yaml': WORKFLOW,
  '.aidev/checks.yaml': 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git --version", timeout: 60 }\n',
  'gio.js': 'export const tong = 0;\n',
};

const user = (login: string) => ({ __typename: 'User', login });
const page = <N>(nodes: N[]) => ({ pageInfo: { hasPreviousPage: false, hasNextPage: false, endCursor: null }, nodes });
const comment = (id: string, login: string, body: string) => ({ id, body, createdAt: '2026-12-30T01:00:00Z', url: `${PR_URL}#${id}`, author: user(login) });
const prOf = (headRefOid: string, over: object = {}) => ({
  number: 7, title: 'Sửa giỏ hàng', isDraft: false, isCrossRepository: false, author: user('an'), state: 'OPEN', updatedAt: '2026-12-30T01:00:00Z',
  body: 'Tính lại tổng giỏ hàng.', headRefName: 'gio', headRefOid, baseRefName: 'main', changedFiles: 2, files: page([{ path: 'gio.js' }, { path: 'package.json' }]),
  commits: { totalCount: 1 }, latestOpinionatedReviews: { nodes: [] }, reviews: page([]), reviewThreads: page([]),
  comments: page([comment('c1', 'lan', 'Xem lại thuế'), comment('c2', 'binh', 'Câu này bỏ chọn')]), ...over,
});

/** Repo có `origin` ghi link GitHub; mọi lệnh git tới link đó đi về remote bare trên máy, nơi PR đã có commit. */
function setup(): { repo: string; bare: string; head: string; push: (text: string) => string } {
  const p = repoWithRemote('aidev from pr ', FILES);
  const author = path.join(p.root, 'tac gia');
  git(p.root, 'clone', '-q', p.bare, author);
  const push = (text: string) => {
    fs.writeFileSync(path.join(author, 'gio.js'), text);
    fs.writeFileSync(path.join(author, 'package.json'), '{ "private": true }\n');
    git(author, 'add', '-A');
    git(author, 'commit', '-q', '-m', 'sửa giỏ');
    git(author, 'push', '-q', '-f', 'origin', 'HEAD:refs/pull/7/head');
    return git(author, 'rev-parse', 'HEAD');
  };
  const head = push('export const tong = 1;\n');
  git(p.repo, 'config', `url.${p.bare.replaceAll('\\', '/')}.insteadOf`, WEB);
  git(p.repo, 'config', 'remote.origin.url', WEB);
  return { repo: p.repo, bare: p.bare, head, push };
}

const dialog = (win: Page) => win.getByRole('dialog').filter({ has: win.locator('.ns-start') });
/** Ảnh chỉ để xem ở artifact `e2e-screens`, không so ảnh chuẩn. */
async function look(win: Page, name: string): Promise<void> {
  await settle(win);
  await win.screenshot({ path: path.join(test.info().project.outputDir, 'screens', path.basename(test.info().file), `vi-${name}.png`), animations: 'disabled', caret: 'hide' });
}
const start = (dlg: Locator) => dlg.locator('button.ns-start');

test.describe.configure({ timeout: 240_000 });
test.afterAll(cleanupTmp);

test('AC-10-49, AC-10-52, AC-10-53, AC-10-54: chọn PR, bỏ một bình luận, đồng ý chạy check → review xong, hiện nhận xét; PR không đổi', async () => {
  const p = setup();
  const script = path.join(tmp('aidev from pr script '), 'kich-ban.yaml');
  fs.writeFileSync(script, SCRIPT);
  const gh = fakeGh(PR_URL, prOf(p.head));
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev from pr home '), AIDEV_E2E_FAKE_SCRIPT: script, AIDEV_E2E_GH: gh.ghPath, GH_CONFIG_DIR: tmp('aidev-gh-config-') }, SHOT_ARGS);
  try {
    const projectId = await prepare(win, p.repo, ['planner', 'implementer']);
    // Bước review cần model trả lời theo khuôn; model `small` của provider giả không có.
    await call(win, 'settings.update', { agents: { roles: { reviewer: { chain: [{ provider: 'fake', model: 'large' }] } } } });
    await trustWorkflow(win, projectId, 'xem-pr');
    const refs = git(p.repo, 'ls-remote', p.bare);

    await win.keyboard.press('Control+N');
    const dlg = dialog(win);
    await dlg.getByRole('combobox').first().selectOption(projectId);
    await dlg.getByRole('radio', { name: 'Một PR đang mở' }).check();
    await dlg.getByRole('list', { name: 'Các PR đang mở' }).getByRole('button', { name: /#7/ }).click();
    await expect(dlg.getByText(p.head.slice(0, 7))).toBeVisible();
    await expect(dlg.locator('textarea').first()).toHaveValue('Review PR #7');
    await expect(dlg.getByRole('radio', { name: /^Thực hiện một thay đổi(?!,)/ })).toBeDisabled();
    await dlg.getByRole('radio', { name: /^Xem PR có kiểm tra/ }).check();

    const content = dlg.getByRole('region', { name: 'Nội dung từ PR' });
    await content.getByRole('checkbox', { name: /Câu này bỏ chọn/ }).uncheck();
    await expect(content.locator('.fp-text')).toContainText('Xem lại thuế');
    await expect(content.locator('.fp-text')).not.toContainText('Câu này bỏ chọn');

    const consent = dlg.getByRole('region', { name: 'Workflow này sẽ chạy code của PR này trên máy này.' });
    await expect(consent.getByRole('listitem').first()).toContainText('package.json');
    await expect(start(dlg)).toHaveAttribute('aria-disabled', 'true');
    await consent.getByRole('checkbox').check();
    await expect(start(dlg)).toHaveAttribute('aria-disabled', 'false');
    await look(win, 'from-pr');

    // PR có commit mới ngay trước lúc bấm: không tạo session, phải xem và đồng ý lại.
    gh.setPr(prOf(p.push('export const tong = 2;\n')));
    await start(dlg).click();
    await expect(dlg.getByText('PR vừa có commit mới nên chưa tạo session.', { exact: false })).toBeVisible();
    expect(await sessionIds(win, projectId)).toEqual([]);
    await consent.getByRole('checkbox').check();
    await start(dlg).click();
    await expect.poll(() => sessionIds(win, projectId), { timeout: 60_000 }).toHaveLength(1);

    const [sessionId = ''] = await sessionIds(win, projectId);
    const detail = () => call<{ state: string; title: string; attachments?: { name: string }[] }>(win, 'session.get', { sessionId });
    await expect.poll(async () => (await detail()).state, { timeout: 120_000 }).toBe('succeeded');
    expect((await detail()).attachments).toMatchObject([{ name: 'pull-request-7.txt' }]);
    await openSession(win, (await detail()).title);
    // Đang xem lúc session xong: giữ nguyên tab. Nạp lại cửa sổ rồi mở lại thì vào thẳng kết quả, thẻ ghi số nhận xét theo mức.
    await expect(win.getByRole('tab', { name: 'Hội thoại' })).toHaveAttribute('aria-selected', 'true');
    await win.reload();
    await openSession(win, (await detail()).title);
    await expect(win.getByRole('tab', { name: 'Kiểm tra' })).toHaveAttribute('aria-selected', 'true');
    await expect(win.getByText(FINDING, { exact: false }).first()).toBeVisible();
    await expect(win.getByRole('region', { name: /^Reviewer 1: .* 1 lớn$/ })).toBeVisible();
    await expect(win.getByText('PR chưa có commit mới.')).toBeVisible();
    await look(win, 'from-pr-result');

    gh.setPr(prOf(p.push('export const tong = 3;\n')));
    await win.getByRole('button', { name: 'Đọc lại' }).click();
    await expect(win.getByText('PR có commit mới mà AI chưa xem.', { exact: false })).toBeVisible();
    await win.getByRole('button', { name: 'Sao chép Markdown' }).click();
    await expect(win.getByRole('status').filter({ hasText: /chép/ })).toBeVisible();
    await look(win, 'from-pr-moved');

    // "Chạy lại" mở lại đúng PR đó, đọc lại nội dung và chưa đồng ý gì.
    await win.getByRole('button', { name: 'Chạy lại' }).first().click();
    await expect(dialog(win).getByText('#7', { exact: false }).first()).toBeVisible();
    await expect(consent.getByRole('checkbox')).not.toBeChecked();
    await look(win, 'from-pr-rerun');

    // Chỉ đọc: `gh` chỉ nhận truy vấn, và remote chỉ khác đúng commit mà người viết PR vừa đẩy.
    const asked = gh.calls().filter((c) => c.args[1] === 'graphql');
    expect(asked.length).toBeGreaterThan(0);
    expect(gh.calls().map((c) => c.args.slice(0, 2).join(' ')).filter((c) => c !== 'api graphql' && c !== 'api user')).toEqual([]);
    const others = (all: string) => all.split('\n').filter((l) => !l.includes('refs/pull/7/head'));
    expect(others(git(p.repo, 'ls-remote', p.bare))).toEqual(others(refs));
  } finally {
    await app.close();
  }
});
