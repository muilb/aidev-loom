// @vitest-environment jsdom
// T-16-23: màn Cần bạn (F16 R6), dựng trong khung F16 thật với engine giả. Màn Sessions thay bằng thẻ thử đọc đích.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ApiFailure, apiError, APPROVAL_KINDS, type ApprovalSummary } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useRef } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { formatDuration } from '../src/screens/needs-you/format.ts';
import { createFakeProjects, FAKE_PROJECT_IDS } from '../src/screens/projects/fake.ts';
import { getScreen } from '../src/screens/registry.ts';
import { useScreenLocation, useScreenTarget, useShell, type ShellApi } from '../src/shell/context.tsx';
import { installDomStubs, renderShellApp } from './shell/helpers.tsx';

const id = (n: number) => `01JBZ8Q3W5V6X7Y8Z9A0B1C${String(n).padStart(3, '0')}`;
const MIN = 60_000;
const HOUR = 60 * MIN;

const approval = (n: number, patch: Partial<ApprovalSummary> = {}): ApprovalSummary => ({
  id: id(n), sessionId: id(500 + n), sessionTitle: `Phiên ${n}`, projectId: FAKE_PROJECT_IDS.webShop, kind: 'changes', title: `Việc ${n}`,
  createdAt: Date.now() - 5 * MIN, expiresAt: null, ...patch,
});

let shell: ShellApi;
function Card({ approvalId }: { approvalId: string }) {
  const ref = useRef<HTMLElement>(null);
  useScreenTarget('approval', approvalId, () => ref.current?.focus());
  return <section ref={ref} tabIndex={0} aria-label={approvalId} />;
}
let cards: string[] = [];
function SessionsProbe() {
  const [open] = useScreenLocation();
  shell = useShell();
  return (
    <>
      <output aria-label="open">{open ?? 'empty'}</output>
      {cards.map((a) => <Card key={a} approvalId={a} />)}
    </>
  );
}

const sessions = getScreen('sessions') as { component: unknown };
const original = sessions.component;
beforeAll(installDomStubs);
beforeEach(() => {
  cards = [];
  sessions.component = SessionsProbe;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  sessions.component = original;
});

/** Engine giả: hàng chờ trong `queue`, cursor = id cuối trang như engine thật. */
async function setup(queue: ApprovalSummary[], lng: 'vi' | 'ja' = 'vi', prepare?: (e: ReturnType<typeof createFakeEngine>) => void) {
  const engine = createFakeEngine({ handlers: { ...createFakeProjects().handlers } });
  const pending = ({ cursor, limit }: { cursor?: string | undefined; limit: number }) => {
    const rest = cursor === undefined ? queue : queue.filter((a) => a.id > cursor);
    return { items: rest.slice(0, limit), nextCursor: rest.length > limit ? (rest[limit - 1]?.id ?? null) : null };
  };
  engine.handle('approvals.pending', pending);
  prepare?.(engine);
  await renderShellApp(lng, { engine });
  const user = userEvent.setup();
  await user.click(screen.getByRole('navigation').querySelector('[data-screen="needsYou"]') as HTMLElement);
  await screen.findByRole('heading', { name: lng === 'vi' ? 'Cần bạn' : '要対応' });
  const push = (count = queue.length) => act(async () => engine.emit('approvals', [{ type: 'approvals', pending: count }]));
  const reads = () => engine.calls.filter((c) => c.name === 'approvals.pending').map((c) => c.input);
  return { engine, user, push, reads, pending };
}
const region = () => within(document.querySelector('.shell-screen[data-screen="needsYou"]') as HTMLElement);
const rows = () => region().queryAllByRole('listitem').map((li) => (li.textContent ?? '').replace(/\s+/g, ' ').trim());
const firstRow = () => region().findAllByRole('listitem').then(() => rows()[0]);
const many = (n: number) => Array.from({ length: n }, (_, i) => approval(i + 1));

describe('F16 R6: nội dung một dòng', () => {
  it('loại, tiêu đề, session, project, thời gian chờ, hạn; thứ tự của engine (cũ nhất trước)', async () => {
    const at = Date.now();
    await setup([approval(1, { createdAt: at - 26 * HOUR, kind: 'plan', expiresAt: at + 3 * HOUR + MIN }), approval(2)]);
    expect(await firstRow()).toMatch(/^Việc 1 Duyệt plan · Session: Phiên 1 · Project: web-shop chờ 1 ngày hạn .+ \(còn 3 giờ\) Mở để duyệt$/);
    expect(rows()[1]).toBe('Việc 2 Duyệt thay đổi · Session: Phiên 2 · Project: web-shop chờ 5 phút Mở để duyệt');
  });

  it('đủ sáu loại, chữ không trùng nhau, VI và JA', async () => {
    for (const lng of ['vi', 'ja'] as const) {
      await setup(APPROVAL_KINDS.map((kind, i) => approval(i + 1, { kind, title: 'T' })), lng);
      await firstRow();
      const kinds = [...document.querySelectorAll('.nq-kind')].map((e) => e.textContent ?? '');
      expect(new Set(kinds).size).toBe(6);
      expect(kinds.join()).not.toMatch(/needsYou\.|_/);
      cleanup();
    }
  });

  it('hạn: còn dưới 1 phút, đã quá hạn; vừa tạo → "dưới 1 phút"', async () => {
    const at = Date.now();
    await setup([approval(1, { createdAt: at + 1000, expiresAt: at + 30_000 }), approval(2, { expiresAt: at - 1 })]);
    expect(await firstRow()).toMatch(/chờ dưới 1 phút hạn .+ \(còn dưới 1 phút\) Mở để duyệt$/);
    expect(rows()[1]).toMatch(/chờ 5 phút quá hạn từ /);
  });

  it('F12 R4: project đã gỡ, session không project, chưa đọc được project là ba chữ khác nhau', async () => {
    const list = [approval(1, { projectId: id(900) }), approval(2, { projectId: null })];
    await setup(list);
    await waitFor(() => expect(rows()[0]).toContain('Project: project đã gỡ'));
    expect(rows()[1]).toContain('Project: không thuộc project');
    cleanup();
    await setup(list, 'vi', (e) => e.handle('projects.list', () => { throw new ApiFailure(apiError('internal', 'x')); }));
    expect(await firstRow()).toContain('Project: — chờ');
  });

  it('ký tự vô hình trong tên do workflow / người dùng đặt được hiện ra', async () => {
    await setup([approval(1, { title: 'a\u202eb', sessionTitle: 'c\u200bd' })]);
    expect(await firstRow()).toContain('a⟨U+202E⟩b Duyệt thay đổi · Session: c⟨U+200B⟩d ·');
  });

  it('formatDuration làm tròn xuống theo đơn vị lớn nhất', () => {
    expect([MIN - 1, MIN, HOUR - 1, HOUR, 24 * HOUR - 1, 49 * HOUR, -5].map((ms) => formatDuration(ms, 'vi'))).toEqual([null, '1 phút', '59 phút', '1 giờ', '23 giờ', '2 ngày', null]);
    expect(formatDuration(2 * HOUR, 'ja')).toMatch(/^2\s?時間$/);
  });
});

describe('F16 R6: bấm một dòng', () => {
  it('mỗi dòng một nút: câu hỏi và chọn phương án ghi "Trả lời", loại khác ghi "Mở để duyệt"; tên nút kèm tên việc, mô tả kèm nơi và thời gian', async () => {
    await setup(APPROVAL_KINDS.map((kind, i) => approval(i + 1, { kind })));
    await waitFor(() => expect(rows()[0]).toContain('web-shop'));
    const buttons = region().getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(APPROVAL_KINDS.map((k) => (k === 'input' || k === 'decision' ? 'Trả lời' : 'Mở để duyệt')));
    expect(region().getByRole('button', { name: 'Mở để duyệt Việc 1' })).toHaveProperty('id', buttons[0]?.id);
    const described = (buttons[0]?.getAttribute('aria-describedby') ?? '').split(' ').map((x) => document.getElementById(x)?.textContent?.trim());
    expect(described).toEqual(['Duyệt plan · Session: Phiên 1 · Project: web-shop', 'chờ 5 phút']);
  });

  it('vùng bấm của nút phủ cả dòng (CSS)', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../src/screens/needs-you/needs-you.css'), 'utf8');
    expect(css).toMatch(/\.nq-row \{\s*position: relative;/);
    expect(css).toMatch(/\.nq-open::after \{\s*content: '';\s*position: absolute;\s*inset: 0;/);
  });

  it('mở session ở màn Sessions, chọn project, thẻ đúng nhận focus (bằng bàn phím)', async () => {
    cards = [id(1), id(2)];
    const { user } = await setup([approval(1), approval(2, { projectId: FAKE_PROJECT_IDS.api })]);
    await waitFor(() => expect(rows()[1]).toContain('api'));
    region().getAllByRole('button')[1]?.focus();
    await user.keyboard('{Enter}');
    expect(shell.activeScreen).toBe('sessions');
    expect(screen.getByRole('status', { name: 'open' }).textContent).toBe(id(502));
    expect(shell.selectedProjectId).toBe(FAKE_PROJECT_IDS.api);
    expect(shell.state.extras.sessions?.view).toBe('session');
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe(id(2)));
  });

  it('project đã gỡ → vẫn mở session, không đổi project đang chọn', async () => {
    const { user } = await setup([approval(1, { projectId: id(900) })]);
    await waitFor(() => expect(rows()[0]).toContain('đã gỡ'));
    act(() => shell.selectProject(FAKE_PROJECT_IDS.webShop));
    await user.click(region().getByRole('button', { name: /Việc 1/ }));
    expect(screen.getByRole('status', { name: 'open' }).textContent).toBe(id(501));
    expect(shell.selectedProjectId).toBe(FAKE_PROJECT_IDS.webShop);
  });
});

describe('F16 R6: số việc và phân trang', () => {
  it('danh sách rỗng → "Không có việc chờ bạn", không có số hay danh sách', async () => {
    await setup([]);
    expect((await region().findByRole('status')).textContent).toBe('Không có việc chờ bạn.');
    expect(region().queryByRole('list')).toBeNull();
    expect(document.querySelector('.nq-hint')).toBeNull();
  });

  it('nói rõ đang đếm việc; còn trang sau thì có tổng của badge; tải thêm theo cursor; bấm đúp chỉ thêm một trang', async () => {
    const queue = many(130);
    const { user, push, reads } = await setup(queue);
    await firstRow();
    const status = () => region().getByRole('status').textContent;
    expect(status()).toBe('Đang hiện 50 việc cũ nhất, còn việc khác');
    expect(region().getByText(/Đếm từng việc/)).toBeTruthy();
    await push();
    await waitFor(() => expect(status()).toBe('Đang hiện 50 việc cũ nhất trong 130 việc cần bạn duyệt hoặc trả lời'));
    await user.dblClick(region().getByRole('button', { name: 'Tải thêm' }));
    await waitFor(() => expect(rows()).toHaveLength(100));
    expect(reads().at(-1)).toEqual({ limit: 50, cursor: id(50) });
    await user.click(region().getByRole('button', { name: 'Tải thêm' }));
    await waitFor(() => expect(rows()).toHaveLength(130));
    expect(status()).toBe('130 việc cần bạn duyệt hoặc trả lời');
    expect(region().queryByRole('button', { name: 'Tải thêm' })).toBeNull();
    expect(rows().at(-1)).toContain('Việc 130');
  });
});

describe('F16 R6: cập nhật theo topic approvals', () => {
  it('việc quyết ở nơi khác mất khỏi danh sách, trang đã tải giữ nguyên; việc mới vào cuối; hết việc → trống', async () => {
    const queue = many(60);
    const { user, push } = await setup(queue);
    await firstRow();
    await user.click(region().getByRole('button', { name: 'Tải thêm' }));
    await waitFor(() => expect(rows()).toHaveLength(60));
    queue.splice(0, 1);
    queue.push(approval(61));
    await push();
    await waitFor(() => expect(rows()[0]).toContain('Việc 2 '));
    expect(rows()).toHaveLength(60);
    expect(rows().at(-1)).toContain('Việc 61');
    queue.splice(0);
    await push();
    await waitFor(() => expect(region().getByRole('status').textContent).toBe('Không có việc chờ bạn.'));
  });

  it('event tới lúc đang đọc lần đầu, và lúc đang tải thêm, đều không bị mất', async () => {
    const queue = many(60);
    let release: (() => void)[] = [];
    let hold = true;
    const { user, push, pending, engine } = await setup(queue, 'vi', (e) =>
      e.handle('approvals.pending', async (i) => {
        const out = i.cursor === undefined ? { items: queue.slice(0, 50), nextCursor: id(50) } : { items: queue.filter((a) => a.id > (i.cursor ?? '')), nextCursor: null };
        if (hold) await new Promise<void>((ok) => release.push(ok));
        return out;
      }));
    const first = queue[0];
    await waitFor(() => expect(release).toHaveLength(1));
    queue.splice(0, 1);
    hold = false;
    await push();
    await act(async () => release.forEach((r) => r()));
    await waitFor(() => expect(rows()[0]).toContain('Việc 2 '));
    expect(first?.title).toBe('Việc 1');

    release = [];
    hold = true;
    engine.handle('approvals.pending', async (i) => {
      const out = pending(i);
      if (hold) await new Promise<void>((ok) => release.push(ok));
      return out;
    });
    await user.click(region().getByRole('button', { name: 'Tải thêm' }));
    await waitFor(() => expect(release).toHaveLength(1));
    queue.splice(0, 1);
    hold = false;
    await push();
    await act(async () => release.forEach((r) => r()));
    await waitFor(() => expect(rows()).toHaveLength(58));
    expect(rows()[0]).toContain('Việc 3 ');
  });

  it('đọc lỗi → báo mã lỗi + Thử lại; lỗi khi đã có danh sách thì giữ danh sách', async () => {
    let broken = true;
    const queue = many(2);
    const { user, push } = await setup(queue, 'vi', (e) =>
      e.handle('approvals.pending', () => {
        if (broken) throw new ApiFailure(apiError('internal', 'payload hỏng'));
        return { items: queue, nextCursor: null };
      }));
    expect((await region().findByRole('alert')).textContent).toContain('(internal)');
    expect(region().queryByText('Không có việc chờ bạn.')).toBeNull();
    expect(region().queryByRole('status')).toBeNull();
    broken = false;
    await user.click(region().getByRole('button', { name: 'Thử lại' }));
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(region().queryByRole('alert')).toBeNull();
    broken = true;
    await push();
    await region().findByRole('alert');
    expect(rows()).toHaveLength(2);
  });

  it('thời gian chờ tự tăng khi màn đang mở, không đọc lại engine', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    const { reads } = await setup([approval(1)]);
    expect(await firstRow()).toContain('chờ 5 phút');
    const before = reads().length;
    act(() => void vi.advanceTimersByTime(2 * MIN));
    expect(rows()[0]).toContain('chờ 7 phút');
    expect(reads()).toHaveLength(before);
  });
});
