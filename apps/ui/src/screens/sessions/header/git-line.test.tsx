// @vitest-environment jsdom
// Dòng git của header (T-03-14): F03 R1c, F10 §5, AC-03-14 (UI). Engine giả; bridge `window.aidev.shell` giả.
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

const gitLine = async () => (await screen.findByRole('button', { name: `Chép branch ${BRANCH}` })).closest('.sh-git') as HTMLElement;
const prEvent = (payload: object): DomainEventView => ({ id: 9, ts: 1, sessionId: fakeSession().id, type: 'pr_created', actor: 'system', payload });

describe('Dòng git (F03 R1c, T-03-14)', () => {
  it('AC-03-14 (UI): branch bấm chép đúng chuỗi; base origin/main @ sha; link PR mở bằng trình duyệt mặc định, không điều hướng cửa sổ', async () => {
    const { opened } = installShell();
    setup({ git: fakeGit({ branch: BRANCH, prUrl: PR, pushedSha: 'd'.repeat(40) }) });
    const user = userEvent.setup();
    const line = await gitLine();
    await user.click(within(line).getByRole('button', { name: `Chép branch ${BRANCH}` }));
    expect(await navigator.clipboard.readText()).toBe(BRANCH);
    expect(within(line).getByRole('status').textContent).toBe('Đã chép tên branch.');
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
    expect((await gitLine()).textContent).toContain('Base đã tiến 3 commit, xung đột: a.ts, b.ts, c.ts, d.ts, e.ts và 2 file khác');
    cleanup();
    setup({ git: fakeGit({ branch: BRANCH, baseStatus: { aheadBy: 1, conflicts: ['a.ts'], moreConflicts: 0 } }) });
    const one = (await gitLine()).textContent;
    expect(one).toContain('Base đã tiến 1 commit, xung đột: a.ts');
    expect(one).not.toContain('file khác');
    cleanup();
    setup({ git: fakeGit({ branch: BRANCH, baseStatus: { aheadBy: 4, conflicts: [], moreConflicts: 0 } }) });
    const clean = (await gitLine()).textContent;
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

  it('F10 §5: đã push mà không có link https → text từ pr_created (URL khác scheme không thành link); branch local → câu riêng', async () => {
    setup({ git: fakeGit({ branch: BRANCH, prUrl: null, pushedSha: 'e'.repeat(40) }) }, {
      events: [prEvent({ kind: 'compare', url: 'http://git.internal/acme/web/compare/main...x', branch: BRANCH, baseBranch: 'main' })],
    });
    const line = await gitLine();
    await waitFor(() => expect(line.textContent).toContain('So sánh: http://git.internal/acme/web/compare/main...x'));
    expect(within(line).queryByRole('link')).toBeNull();
    cleanup();
    const { engine } = setup({ git: fakeGit({ branch: BRANCH, prUrl: null, pushedSha: 'e'.repeat(40) }) }, {
      events: [prEvent({ kind: 'local', branch: BRANCH, baseBranch: 'main' })],
    });
    const local = await gitLine();
    await waitFor(() => expect(local.textContent).toContain('Chỉ có branch local (commit eeeeeee), chưa đẩy lên remote.'));
    expect(engine.calls.find((c) => c.name === 'session.events')?.input).toMatchObject({ order: 'desc' });
  });

  it('chưa push → không đọc event; không có worktree (git null / vắng) hoặc chat → không có dòng git', async () => {
    const { engine } = setup({});
    await gitLine();
    expect(engine.calls.some((c) => c.name === 'session.events')).toBe(false);
    for (const patch of [{ git: null }, { git: undefined }, { chat: true }] as const) {
      cleanup();
      setup(patch as Partial<SessionDetail>);
      await screen.findByRole('banner');
      expect(screen.queryByRole('button', { name: /Chép branch/ })).toBeNull();
    }
  });

  it('i18n JA: base, base cũ, base đã tiến, nút', async () => {
    installShell();
    setup({ git: fakeGit({ branch: BRANCH, stale: true, prUrl: PR, baseStatus: { aheadBy: 2, conflicts: ['a.ts'], moreConflicts: 1 } }) }, { lng: 'ja' });
    const line = (await screen.findByRole('button', { name: `ブランチ ${BRANCH} をコピー` })).closest('.sh-git') as HTMLElement;
    expect(line.textContent).toContain('ベース origin/main @ c0ffee1');
    expect(line.textContent).toContain('ベースが古い可能性があります');
    expect(line.textContent).toContain('ベースが 2 コミット進んでいます、競合: a.ts ほか 1 ファイル');
    expect(within(line).getByRole('link', { name: 'PR を開く' })).toBeTruthy();
    expect(within(line).getByRole('button', { name: 'フォルダーを開く' })).toBeTruthy();
  });
});
