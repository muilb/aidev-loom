// @vitest-environment jsdom
// Dòng git của header (T-03-14, T-03-29): F03 R1c, F10 §5, AC-03-14 (UI). Engine giả; bridge `window.aidev.shell` giả.
import type { DomainEventView, SessionDetail } from '@aidev/contracts';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import type { ShellResult } from '../../../engine/transport.ts';
import type { Language } from '../../../i18n/i18n.ts';
import { fakeGit } from '../fake/diff.ts';
import { fakeSession } from '../fake/sessions.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { SessionHeader } from './SessionHeader.tsx';
import { useSessionDetail } from './useSessionDetail.ts';

beforeAll(() => installFakeLayout());
const g = globalThis as { aidev?: unknown };
afterEach(() => {
  cleanup();
  delete g.aidev;
});

const BRANCH = 'aidev/dev/12-them-validate-email';
const PR = 'https://github.example/acme/web/pull/7';

function Connected({ id }: { id: string }) {
  const q = useSessionDetail(id);
  return q.data ? <SessionHeader session={q.data} /> : null;
}

/** Bridge giả: ghi lại lệnh, trả kết quả theo `answer`. */
function installShell(answer: ShellResult = { ok: true }) {
  const opened: string[] = [];
  const folders: string[] = [];
  g.aidev = {
    shell: {
      openExternal: (url: string) => (opened.push(url), Promise.resolve(answer)),
      openSessionFolder: (id: string) => (folders.push(id), Promise.resolve(answer)),
    },
  };
  return { opened, folders };
}

function setup(patch: Partial<SessionDetail>, o: { lng?: Language; events?: DomainEventView[] } = {}) {
  const engine = createFakeEngine();
  const s = fakeSession({ git: fakeGit({ branch: BRANCH }), ...patch });
  engine.handle('session.get', () => s);
  engine.handle('session.events', () => ({ items: o.events ?? [], nextCursor: null }));
  renderWithEngine(<Connected id={s.id} />, { engine, ...(o.lng ? { lng: o.lng } : {}) });
  return { engine, s };
}

/** Mở "Chi tiết" rồi trả về phần git trong đó. */
const gitLine = async (name = 'Chi tiết') => {
  fireEvent.click(await screen.findByRole('button', { name }));
  return within(screen.getByRole('region', { name })).getByText(BRANCH, { selector: '.sh-git-full' }).closest('.sh-git') as HTMLElement;
};
/** Dòng cảnh báo base ở header (R1a), không cần mở "Chi tiết". */
const warnLine = async () => (await screen.findByText(/Base đã tiến/)).closest('.sh > .sh-line') as HTMLElement;
let evId = 0;
const prEvent = (payload: object): DomainEventView => ({ id: ++evId, ts: 1, sessionId: fakeSession().id, type: 'pr_created', actor: 'system', payload });
const pushedEvent = (payload: object): DomainEventView => ({ id: ++evId, ts: 1, sessionId: fakeSession().id, type: 'pushed', actor: 'system', payload });

describe('Dòng git (F03 R1c, T-03-14)', () => {
  it('AC-03-14 (UI): branch bấm chép đúng chuỗi; base origin/main @ sha; link PR mở bằng trình duyệt mặc định, không điều hướng cửa sổ', async () => {
    const { opened } = installShell();
    setup({ git: fakeGit({ branch: BRANCH, prUrl: PR, pushedSha: 'd'.repeat(40) }) });
    const user = userEvent.setup();
    const line = await gitLine();
    await user.click(screen.getByRole('button', { name: `Chép branch ${BRANCH}` }));
    expect(await navigator.clipboard.readText()).toBe(BRANCH);
    expect(within(screen.getByRole('banner')).getByRole('status').textContent).toBe('Đã chép tên branch.');
    expect(line.textContent).toContain('base origin/main @ c0ffee1');
    expect(within(line).getByText('base origin/main @ c0ffee1').getAttribute('title')).toBe('c0ffee1'.padEnd(40, '0'));
    const link = within(line).getByRole('link', { name: 'Mở PR' });
    expect(link.getAttribute('href')).toBe(PR);
    // Cửa sổ app không tự đi tới URL: click bị chặn mặc định (`fireEvent` trả `false`), chỉ bridge mở.
    expect(fireEvent.click(link)).toBe(false);
    await waitFor(() => expect(opened).toEqual([PR]));
  });

  it('AC-03-14 (UI): session queued vì hết slot → chip ◌ queued kèm "Chờ slot (2/2 đang chạy)", dòng git vẫn có', async () => {
    setup({ state: 'queued', queueReason: { kind: 'slots', running: 2, max: 2 } });
    await gitLine();
    const chip = screen.getByText(/Chờ slot \(2\/2 đang chạy\)/).closest('.sh-chip');
    expect(chip?.textContent).toContain('◌');
  });

  it('F10 R1: fetch lỗi → "base có thể cũ", có thời điểm fetch lần cuối nếu biết', async () => {
    setup({ git: fakeGit({ branch: BRANCH, stale: true, fetchedAt: Date.UTC(2026, 11, 20, 3, 5) }) });
    expect((await gitLine()).textContent).toMatch(/base có thể cũ \(fetch lần cuối lúc [^)]*20\/12\/26\)/);
    cleanup();
    setup({ git: fakeGit({ branch: BRANCH, stale: true, fetchedAt: null }) });
    const line = await gitLine();
    expect(line.textContent).toContain('base có thể cũ');
    expect(line.textContent).not.toContain('fetch lần cuối');
    cleanup();
    setup({});
    expect((await gitLine()).textContent).not.toContain('base có thể cũ');
  });

  it('F10 R5b, AC-10-12: Base đã tiến N commit + file xung đột (≤ 5 tên), còn lại "và K file khác"; không xung đột thì chỉ số commit', async () => {
    const files = ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts'];
    setup({ git: fakeGit({ branch: BRANCH, baseStatus: { aheadBy: 3, conflicts: files, moreConflicts: 2 } }) });
    expect((await warnLine()).textContent).toContain('Base đã tiến 3 commit, xung đột: a.ts, b.ts, c.ts, d.ts, e.ts và 2 file khác');
    cleanup();
    setup({ git: fakeGit({ branch: BRANCH, baseStatus: { aheadBy: 1, conflicts: ['a.ts'], moreConflicts: 0 } }) });
    const one = (await warnLine()).textContent;
    expect(one).toContain('Base đã tiến 1 commit, xung đột: a.ts');
    expect(one).not.toContain('file khác');
    cleanup();
    setup({ git: fakeGit({ branch: BRANCH, baseStatus: { aheadBy: 4, conflicts: [], moreConflicts: 0 } }) });
    const clean = (await warnLine()).textContent;
    expect(clean).toContain('Base đã tiến 4 commit');
    expect(clean).not.toContain('xung đột');
  });

  it('F10 §5, T-01-12: Mở thư mục gửi id session cho bridge; lỗi bridge hiện theo lý do; không có bridge → không có nút', async () => {
    const { folders } = installShell({ ok: false, error: { code: 'not_found', message: 'x', reason: 'worktree_missing' } });
    const { s } = setup({});
    const user = userEvent.setup();
    const line = await gitLine();
    await user.click(within(line).getByRole('button', { name: 'Mở thư mục' }));
    expect(folders).toEqual([s.id]);
    expect((await within(line).findByRole('alert')).textContent).toBe('Thư mục worktree không còn.');
    cleanup();
    delete g.aidev;
    setup({ git: fakeGit({ branch: BRANCH, prUrl: PR }) });
    const bare = await gitLine();
    expect(within(bare).queryByRole('button', { name: 'Mở thư mục' })).toBeNull();
    await user.click(within(bare).getByRole('link', { name: 'Mở PR' }));
    expect((await within(bare).findByRole('alert')).textContent).toBe('Chỉ mở được trong ứng dụng desktop.');
  });

  it('F10 §5: không có link https → text từ pr_created (URL khác scheme không thành link)', async () => {
    setup({ git: fakeGit({ branch: BRANCH, prUrl: null, pushedSha: 'e'.repeat(40) }) }, {
      events: [prEvent({ kind: 'compare', url: 'http://git.internal/acme/web/compare/main...x', branch: BRANCH, baseBranch: 'main' })],
    });
    const line = await gitLine();
    await waitFor(() => expect(line.textContent).toContain('So sánh: http://git.internal/acme/web/compare/main...x'));
    expect(within(line).queryByRole('link')).toBeNull();
    expect(within(line).getByText('http://git.internal/acme/web/compare/main...x').closest('bdi')).not.toBeNull();
  });

  it.each(['local', 'compare'] as const)('T-03-29, AC-10-22: pr_created kind %s không có link, sau pushed → nói rõ branch đã lên remote (tên branch, commit) và không có PR', async (kind) => {
    const { engine } = setup({}, {
      events: [prEvent({ kind, branch: BRANCH, baseBranch: 'main' }), pushedEvent({ branch: BRANCH, sha: 'e'.repeat(40), lfs: false })],
    });
    const line = await gitLine();
    await waitFor(() =>
      expect(line.textContent).toContain(`Đã đẩy branch lên remote: ${BRANCH} (commit eeeeeee). Không có PR: remote không phải GitHub nên app không tạo PR.`),
    );
    expect(within(line.querySelector('.sh-git-pushed') as HTMLElement).getByText(BRANCH).closest('bdi')).not.toBeNull();
    expect(line.textContent).not.toContain('chưa đẩy');
    expect(within(line).queryByRole('link')).toBeNull();
    expect(engine.calls.find((c) => c.name === 'session.events')?.input).toMatchObject({ order: 'desc', limit: 200 });
  });

  it('T-03-29: pr_created kind local không có pushed (repo không có remote) → "chưa đẩy lên remote"; pushed của lượt cũ không tính', async () => {
    setup({}, { events: [prEvent({ kind: 'local', branch: BRANCH, baseBranch: 'main' })] });
    const line = await gitLine();
    await waitFor(() => expect(line.textContent).toContain('Chỉ có branch local, chưa đẩy lên remote (repo không có remote origin) nên không có PR.'));
    cleanup();
    setup({}, {
      events: [
        prEvent({ kind: 'local', branch: BRANCH, baseBranch: 'main' }),
        prEvent({ kind: 'local', branch: BRANCH, baseBranch: 'main' }),
        pushedEvent({ branch: BRANCH, sha: 'e'.repeat(40), lfs: false }),
      ],
    });
    const again = await gitLine();
    await waitFor(() => expect(again.textContent).toContain('chưa đẩy lên remote'));
  });

  it('T-03-29: "Chi tiết" đang mở, pr_created tới qua topic session → đọc lại event, dòng git đổi không cần tải lại màn', async () => {
    const events: DomainEventView[] = [];
    const engine = createFakeEngine();
    const s = fakeSession({ git: fakeGit({ branch: BRANCH }) });
    engine.handle('session.get', () => s);
    engine.handle('session.events', () => ({ items: [...events], nextCursor: null }));
    renderWithEngine(<Connected id={s.id} />, { engine });
    const line = await gitLine();
    await waitFor(() => expect(engine.calls.filter((c) => c.name === 'session.events')).toHaveLength(1));
    expect(line.textContent).not.toContain('PR');
    const pushed = pushedEvent({ branch: BRANCH, sha: 'f'.repeat(40), lfs: false });
    const pr = prEvent({ kind: 'local', branch: BRANCH, baseBranch: 'main' });
    events.unshift(pushed);
    events.unshift(pr);
    engine.emit(`session:${s.id}`, [{ type: 'event', event: pushed }, { type: 'event', event: pr }]);
    await waitFor(() => expect(line.textContent).toContain('Không có PR: remote không phải GitHub'));
  });

  it('có link https → không đọc event; không có worktree (git null / vắng) hoặc chat → không có dòng git', async () => {
    const { engine } = setup({ git: fakeGit({ branch: BRANCH, prUrl: PR, pushedSha: 'd'.repeat(40) }) });
    await gitLine();
    expect(engine.calls.some((c) => c.name === 'session.events')).toBe(false);
    for (const patch of [{ git: null }, { git: undefined }, { chat: true }] as const) {
      cleanup();
      setup(patch as Partial<SessionDetail>);
      await screen.findByRole('banner');
      expect(screen.queryByRole('button', { name: /Chép branch/ })).toBeNull();
    }
  });

  it('i18n JA (T-03-29): branch đã push, không có PR; chỉ có branch local', async () => {
    setup({}, { lng: 'ja', events: [prEvent({ kind: 'local', branch: BRANCH, baseBranch: 'main' }), pushedEvent({ branch: BRANCH, sha: 'e'.repeat(40), lfs: false })] });
    const line = await gitLine('詳細');
    await waitFor(() =>
      expect(line.textContent).toContain(`ブランチをリモートに push しました: ${BRANCH} （コミット eeeeeee）。 PR はありません: リモートが GitHub ではないため、PR は作成しません。`),
    );
    cleanup();
    setup({}, { lng: 'ja', events: [prEvent({ kind: 'local', branch: BRANCH, baseBranch: 'main' })] });
    const local = await gitLine('詳細');
    await waitFor(() => expect(local.textContent).toContain('ローカルブランチのみです。リモート（origin）がないため push しておらず、PR はありません。'));
  });

  it('i18n JA: base, base cũ, base đã tiến, nút', async () => {
    installShell();
    setup({ git: fakeGit({ branch: BRANCH, stale: true, prUrl: PR, baseStatus: { aheadBy: 2, conflicts: ['a.ts'], moreConflicts: 1 } }) }, { lng: 'ja' });
    const line = await gitLine('詳細');
    expect(line.textContent).toContain('ベース origin/main @ c0ffee1');
    expect(line.textContent).toContain('ベースが古い可能性があります');
    expect(screen.getByRole('banner').textContent).toContain('ベースが 2 コミット進んでいます、競合: a.ts ほか 1 ファイル');
    expect(within(line).getByRole('link', { name: 'PR を開く' })).toBeTruthy();
    expect(within(line).getByRole('button', { name: 'フォルダーを開く' })).toBeTruthy();
  });
});
