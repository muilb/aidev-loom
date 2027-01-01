/// <reference lib="dom" />
// T-10-62 trên bản đóng gói E2E: "Nhờ AI review" từ thẻ (F17 R21b; T-10-60), trạm thật + engine thật + git thật + `gh` giả + provider giả.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import type { ApiOutput } from '@aidev/contracts';
import { joinStation, linkProject, openBoardOf, openSprint, openStationSettings } from './board-app.ts';
import { call, cleanupTmp, fakeGh, git, launch, prepare, repoWithRemote, sessionIds, tmp } from './packaged.ts';
import { startStation, stopStations } from './station.ts';

const WEB = 'https://github.com/team/app';
const PR_URL = `${WEB}/pull/7`;
const COMMENT = 'Nhớ xem cả phần thuế.';
const SCRIPT = 'schema: aidev/fake-script@1\nsteps:\n  review:\n    - text: ""\n      structured: { verdict: pass, findings: [] }\n';
const user = (login: string) => ({ __typename: 'User', login });
const page = <N>(nodes: N[]) => ({ pageInfo: { hasPreviousPage: false, hasNextPage: false, endCursor: null }, nodes });
const prOf = (oid: string) => ({
  url: PR_URL, number: 7, title: 'Sửa giỏ hàng', isDraft: false, isCrossRepository: false, author: user('dev-a'), state: 'OPEN', updatedAt: '2026-12-30T01:00:00Z', body: 'Tính lại tổng.',
  headRefName: 'gio-hang', headRefOid: oid, baseRefName: 'main', changedFiles: 1, files: page([{ path: 'gio.js' }]), commits: { totalCount: 1, nodes: [{ commit: { oid } }] },
  latestOpinionatedReviews: { nodes: [] }, reviews: page([]), reviewThreads: page([]), comments: page([]),
});

test.describe.configure({ timeout: 240_000 });
test.afterEach(stopStations);
test.afterAll(cleanupTmp);

test('AC-17-62: người phụ trách bấm "Nhờ AI review" → session riêng đọc PR kèm nội dung thẻ và bình luận; thẻ và trạm không đổi', async () => {
  const p = repoWithRemote('aidev the review ', { 'gio.js': 'export const tong = 0;\n' });
  git(p.repo, 'config', `url.${p.bare.replaceAll('\\', '/')}.insteadOf`, WEB);
  git(p.repo, 'config', 'remote.origin.url', WEB);
  git(p.repo, 'checkout', '-q', '-b', 'gio-hang');
  fs.writeFileSync(path.join(p.repo, 'gio.js'), 'export const tong = 1;\n');
  git(p.repo, 'commit', '-qam', 'Tính lại tổng');
  const head = git(p.repo, 'rev-parse', 'HEAD');
  git(p.repo, 'push', '-q', p.bare, 'HEAD:refs/pull/7/head');
  git(p.repo, 'checkout', '-q', 'main');
  const script = path.join(tmp('aidev the review script '), 'kich-ban.yaml');
  fs.writeFileSync(script, SCRIPT);
  const gh = fakeGh(PR_URL, prOf(head));
  const station = await startStation('Trạm E2E');
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev the review home '), AIDEV_E2E_FAKE_SCRIPT: script, AIDEV_E2E_GH: gh.ghPath, GH_CONFIG_DIR: tmp('aidev-gh-config-') });
  try {
    const projectId = await prepare(win, p.repo, ['planner', 'implementer']);
    await call(win, 'settings.update', { agents: { roles: { reviewer: { chain: [{ provider: 'fake', model: 'large' }] } } } });
    await openStationSettings(win);
    await joinStation(win, station, 'An', 'May-E2E');
    await linkProject(win, p.repo, 'WEB');
    await openBoardOf(win, projectId);
    await openSprint(win, 'Sprint 1');

    // Thẻ tự làm, đã có link PR và một bình luận. Các bước này qua UI đã có ở team-board.e2e.ts.
    const board = () => call<ApiOutput<'board.get'>>(win, 'board.get', { projectId });
    const assigneeId = (await board()).board?.members[0]?.id ?? '';
    const { id: cardId } = await call<{ id: string }>(win, 'board.card.save', {
      projectId, draft: { title: 'Tính đúng tổng', request: 'Tổng phải bằng giá nhân số lượng.', criteria: ['Giỏ trống ra 0'], workflow: 'implement', size: 'S', mode: 'self', assigneeId },
    });
    // Bảng là bản sao ở máy: lệnh trả lời xong mà tin đẩy từ trạm có thể chưa tới, nên chờ thẻ ở cột mới rồi mới đọc `rev`.
    const onBoard = async () => (await board()).board?.cards.find((c) => c.card.id === cardId);
    const at = async (state: string) => {
      await expect.poll(async () => (await onBoard())?.card.state).toBe(state);
      return { projectId, cardId, expectedRev: (await onBoard())?.card.rev };
    };
    await call(win, 'board.card.move', { ...(await at('backlog')), to: 'ready' });
    await call(win, 'board.card.start', await at('ready'));
    await win.getByRole('button', { name: 'Tính đúng tổng' }).click();
    const panel = win.locator('.bd-panel');
    const ask = panel.getByRole('button', { name: 'Nhờ AI review' });
    await expect(panel.getByRole('textbox', { name: 'Link PR' })).toBeVisible();
    await expect(ask).toHaveCount(0);
    await call(win, 'board.card.setPrLink', { projectId, cardId, prUrl: PR_URL });
    await call(win, 'board.card.comment', { projectId, cardId, text: COMMENT });

    await expect(ask).toBeVisible();
    const before = JSON.stringify((await board()).board?.cards);
    await ask.click();
    const dlg = win.getByRole('dialog', { name: 'Session mới' });
    const shown = dlg.getByRole('group', { name: 'Agent sẽ nhận' });
    for (const text of ['Tổng phải bằng giá nhân số lượng.', 'Giỏ trống ra 0', '[Card comment by "An"', COMMENT, 'Tính lại tổng.']) await expect(shown).toContainText(text);
    const start = dlg.locator('button.ns-start');
    await expect(start).toHaveAttribute('aria-disabled', 'false');
    await start.click();

    await expect.poll(() => sessionIds(win, projectId), { timeout: 60_000 }).toHaveLength(1);
    const [sessionId = ''] = await sessionIds(win, projectId);
    const detail = () => call<ApiOutput<'session.get'>>(win, 'session.get', { sessionId });
    await expect.poll(async () => (await detail()).state, { timeout: 120_000 }).toBe('succeeded');
    expect(await detail()).toMatchObject({ workflow: { id: 'review-pr' }, request: 'Review PR #7', fromPr: { prUrl: PR_URL, headSha: head }, attachments: [{ name: 'pull-request-7.txt' }] });
    expect(JSON.stringify((await board()).board?.cards)).toBe(before);
  } finally {
    await app.close();
  }
});
