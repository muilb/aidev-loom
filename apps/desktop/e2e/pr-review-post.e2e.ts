/// <reference lib="dom" />
// T-10-66 trên bản đóng gói E2E: đủ một vòng giữa hai phía của một PR (F10 R13, R14, R21–R24), engine thật + git thật + `gh` giả + provider giả.
// Session của người viết mở PR → session review PR đó → xem trước, đăng → người viết đọc góp ý → giao sửa. Không gọi GitHub.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { call, cleanupTmp, fakeGh, git, launch, openSession, prepare, repoWithRemote, sessionIds, tmp, trustWorkflow } from './packaged.ts';
import { SHOT_ARGS, settle } from './shots.ts';

const WEB = 'https://github.com/team/app';
const PR_URL = `${WEB}/pull/7`;
const [ON_LINE, OFF_DIFF, BY_HUMAN] = ['Thiếu test cho giỏ trống', 'Dòng này cũng cần đổi tên', 'Nhờ đổi tên biến tong'];
const SCRIPT = `schema: aidev/fake-script@1
steps:
  ghi-nho: { text: "không có gì đáng ghi", structured: { notes: [] } }
  plan:
    - text: "Plan E2E: sửa gio.js"
  code:
    - text: "E2E đã sửa gio.js"
      files: { gio.js: "export const tong = 1;\\n" }
  review:
    - text: ""
      structured:
        verdict: fail
        findings:
          - { ref: null, file: gio.js, line: 1, severity: major, message: "${ON_LINE}" }
          - { ref: null, file: thue.js, line: 1, severity: major, message: "${OFF_DIFF}" }
`;
const WORKFLOW = `schema: aidev/workflow@1
id: xem-pr
title: Xem PR
input: { request: required }
workspace: worktree
steps:
  - { id: review, uses: review, with: { threshold: { max_critical: 1000, max_major: 1000 } } }
`;
const FILES = {
  '.aidev/workflows/xem-pr.yaml': WORKFLOW,
  '.aidev/checks.yaml': 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git --version", timeout: 60 }\n',
  'gio.js': 'export const tong = 0;\n',
  'thue.js': 'export const thue = 0;\n',
};

const user = (login: string) => ({ __typename: 'User', login });
const page = <N>(nodes: N[]) => ({ pageInfo: { hasPreviousPage: false, hasNextPage: false, endCursor: null }, nodes });
/** PR theo khuôn GraphQL của GitHub, đã có một bình luận của người. */
const prOf = (headRefName: string, oid: string) => ({
  url: PR_URL, number: 7, title: 'Sửa giỏ hàng', isDraft: false, isCrossRepository: false, author: user('dev-a'), state: 'OPEN', updatedAt: '2026-12-30T01:00:00Z', body: 'Tính lại tổng.',
  headRefName, headRefOid: oid, baseRefName: 'main', changedFiles: 1, files: page([{ path: 'gio.js' }]), commits: { totalCount: 1, nodes: [{ commit: { oid } }] },
  latestOpinionatedReviews: { nodes: [] }, reviews: page<{ body: string; event: string; commit_id: string }>([]), reviewThreads: page<{ path: string; line: number }>([]),
  comments: page([{ id: 'c1', body: BY_HUMAN, createdAt: '2026-12-30T01:00:00Z', url: `${PR_URL}#c1`, author: user('lan') }]),
});
type Pr = ReturnType<typeof prOf>;

/** Ảnh chỉ để xem ở artifact `e2e-screens`, không so ảnh chuẩn. */
async function look(win: Page, name: string): Promise<void> {
  await settle(win);
  await win.screenshot({ path: path.join(test.info().project.outputDir, 'screens', path.basename(test.info().file), `vi-${name}.png`), animations: 'disabled', caret: 'hide' });
}
interface Detail { state: string; title: string; request: string; git?: { branch: string } | null }
const detail = (win: Page, sessionId: string) => call<Detail>(win, 'session.get', { sessionId });
const done = (win: Page, id: string) => expect.poll(async () => (await detail(win, id)).state, { timeout: 120_000 }).toBe('succeeded');

test.describe.configure({ timeout: 300_000 });
test.afterAll(cleanupTmp);

test('AC-10-56, AC-10-57, AC-10-58, AC-10-61: review → xem trước → đăng → gửi dở rồi kiểm tra lại → người viết đọc góp ý có nhãn "AI" → giao sửa', async () => {
  const p = repoWithRemote('aidev pr vong ', FILES);
  git(p.repo, 'config', `url.${p.bare.replaceAll('\\', '/')}.insteadOf`, WEB);
  git(p.repo, 'config', 'remote.origin.url', WEB);
  const script = path.join(tmp('aidev pr vong script '), 'kich-ban.yaml');
  fs.writeFileSync(script, SCRIPT);
  const gh = fakeGh(PR_URL, prOf('chua-co', '0'.repeat(40)));
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev pr vong home '), AIDEV_E2E_FAKE_SCRIPT: script, AIDEV_E2E_GH: gh.ghPath, GH_CONFIG_DIR: tmp('aidev-gh-config-') }, SHOT_ARGS);
  try {
    const projectId = await prepare(win, p.repo, ['planner', 'implementer']);
    await call(win, 'settings.update', { agents: { roles: { reviewer: { chain: [{ provider: 'fake', model: 'large' }] } } } });
    await trustWorkflow(win, projectId, 'xem-pr');

    // Người viết: `implement` mở PR.
    const { session: author } = await call<{ session: { id: string } }>(win, 'session.create', { workflowId: 'implement', projectId, title: 'Viết giỏ hàng', request: 'Tính lại tổng giỏ hàng.' });
    await openSession(win, 'Viết giỏ hàng');
    const approval = win.getByRole('region', { name: 'Cần bạn · Duyệt thay đổi' });
    await expect(approval).toBeVisible({ timeout: 120_000 });
    await approval.getByRole('button', { name: /^Duyệt/ }).click();
    await done(win, author.id);
    const branch = (await detail(win, author.id)).git?.branch ?? '';
    const head = git(p.root, '--git-dir', p.bare, 'rev-parse', `refs/heads/${branch}`);
    git(p.root, '--git-dir', p.bare, 'update-ref', 'refs/pull/7/head', head);
    gh.setPr(prOf(branch, head));

    // Người review: session bắt đầu từ PR đó. Hộp chọn PR đã có ở start-from-pr.e2e.ts.
    const src = await call<{ contentHash: string }>(win, 'pr.source', { projectId, prUrl: PR_URL });
    const { session: review } = await call<{ session: { id: string } }>(win, 'session.create', {
      workflowId: 'xem-pr', projectId, title: 'Xem PR giỏ hàng', request: 'Review PR #7', fromPr: { prUrl: PR_URL, headSha: head, contentHash: src.contentHash, excluded: [] },
    });
    await done(win, review.id);
    await openSession(win, 'Xem PR giỏ hàng');

    // Xem trước: đúng PR, tài khoản, chữ; nhận xét ngoài phần PR đổi nằm ở phần chung. Chưa bấm thì PR chưa có gì.
    const dlg = win.getByRole('dialog', { name: 'Đăng nhận xét lên PR' });
    await win.getByRole('button', { name: 'Đăng lên PR' }).click();
    await expect(dlg.getByText('Đăng bằng tài khoản GitHub dev-a', { exact: false })).toBeVisible();
    await expect(dlg.getByText('Nằm ở phần chung vì PR không đổi dòng này.')).toHaveCount(1);
    await look(win, 'pr-post-preview');
    expect(gh.pr<Pr>().reviews.nodes).toEqual([]);

    // Đăng một nhận xét, bỏ chọn cái kia.
    const row = (text: string) => dlg.getByRole('listitem').filter({ hasText: text }).getByRole('checkbox');
    await row('thue.js').uncheck();
    const shown = await dlg.getByRole('region', { name: 'Sẽ đăng đúng như sau' }).locator('pre').allTextContents();
    await dlg.getByRole('button', { name: 'Đăng 1 nhận xét' }).click();
    await expect(dlg.getByText('Đã đăng 1 nhận xét lên PR.')).toBeVisible({ timeout: 60_000 });
    await look(win, 'pr-post-done');
    await dlg.getByRole('button', { name: 'Đóng' }).click();
    const first = gh.pr<Pr>();
    expect(first.reviews.nodes).toMatchObject([{ body: shown[0], event: 'COMMENT', commit_id: head }]);
    expect(first.reviewThreads.nodes).toMatchObject([{ path: 'gio.js', line: 1, comments: { nodes: [{ body: shown[1] }] } }]);

    // Nhận xét còn lại: GitHub đã nhận mà app mất câu trả lời → "Kiểm tra lại" tìm thấy, PR không có bản thứ ba.
    await win.getByRole('button', { name: 'Đăng lên PR' }).click();
    await expect(row('gio.js')).not.toBeChecked();
    gh.loseReply(true);
    await dlg.getByRole('button', { name: 'Đăng 1 nhận xét' }).click();
    await expect(dlg.getByRole('button', { name: 'Kiểm tra lại' })).toBeEnabled({ timeout: 60_000 });
    await look(win, 'pr-post-unknown');
    gh.loseReply(false);
    await dlg.getByRole('button', { name: 'Kiểm tra lại' }).click();
    await expect(dlg.getByText('Lần đăng trước đã lên PR, có 1 nhận xét. App không đăng thêm.')).toBeVisible({ timeout: 60_000 });
    await dlg.getByRole('button', { name: 'Đóng' }).click();
    expect(gh.pr<Pr>().reviews.nodes).toHaveLength(2);
    expect(gh.pr<Pr>().reviews.nodes[1]?.body).toContain(OFF_DIFF);

    // Người viết: góp ý của AI có nhãn, không chọn sẵn, không có dòng mã; góp ý của người vẫn chọn sẵn.
    await openSession(win, 'Viết giỏ hàng');
    await win.getByRole('button', { name: 'Xem góp ý' }).click();
    const picker = win.getByRole('dialog', { name: 'Góp ý trên PR' });
    const item = (text: string) => picker.getByRole('listitem').filter({ hasText: text });
    await expect(item(ON_LINE)).toBeVisible({ timeout: 60_000 });
    // Góp ý tới trong lúc màn đang mở thì không của ai được chọn sẵn; mở lại mới thấy đúng R13, R24.
    await picker.getByRole('button', { name: 'Đóng' }).click();
    await win.getByRole('button', { name: 'Xem góp ý' }).click();
    await expect(picker.getByText('Vừa đổi hoặc vừa thêm')).toHaveCount(0);
    await expect(item(ON_LINE).getByText('AI', { exact: true })).toBeVisible();
    await expect(item(OFF_DIFF).getByText('AI', { exact: true })).toBeVisible();
    await expect(item(BY_HUMAN).getByText('AI', { exact: true })).toHaveCount(0);
    await expect(item(ON_LINE).getByRole('checkbox')).not.toBeChecked();
    await expect(item(OFF_DIFF).getByRole('checkbox')).not.toBeChecked();
    await expect(item(BY_HUMAN).getByRole('checkbox')).toBeChecked();
    await expect(picker).not.toContainText('aidev-review:');
    await look(win, 'pr-feedback-ai');

    // Chọn góp ý của AI rồi giao như góp ý thường.
    const before = await sessionIds(win, projectId);
    await item(ON_LINE).getByRole('checkbox').check();
    await item(BY_HUMAN).getByRole('checkbox').uncheck();
    await picker.getByRole('button', { name: 'Giao sửa' }).click();
    await expect(picker).toBeHidden({ timeout: 60_000 });
    const fix = () => call<{ runningSessionId: string | null }>(win, 'pr.feedback', { sessionId: author.id });
    await expect.poll(async () => (await fix()).runningSessionId, { timeout: 60_000 }).not.toBeNull();
    const { request } = await detail(win, (await fix()).runningSessionId ?? '');
    expect(request).toContain(ON_LINE);
    expect(request).not.toContain(BY_HUMAN);
    expect(request).not.toContain(OFF_DIFF);
    // Session sửa là con của session người viết, không thành session gốc mới.
    expect(await sessionIds(win, projectId)).toEqual(before);
    expect(gh.pr<Pr>().reviews.nodes).toHaveLength(2);
  } finally {
    await app.close();
  }
});
