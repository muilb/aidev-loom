// @vitest-environment jsdom
// T-16-20: badge Cần bạn trên thanh icon (F16 R6) từ topic `approvals`.
import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../src/dev/fake-engine.ts';
import { STATUS_FLUSH_MS } from '../../src/shell/status/useCoalescedTopic.ts';
import { installDomStubs, renderShellApp } from './helpers.tsx';

beforeAll(installDomStubs);
afterEach(cleanup);

const nav = () => screen.getByRole('navigation', { name: 'Điều hướng chính' });
const needsYouButton = () => nav().querySelector<HTMLButtonElement>('[data-screen="needsYou"]');
const badge = () => needsYouButton()?.querySelector('[data-testid="needs-you-badge"]') ?? null;
const flush = () => act(() => new Promise((r) => setTimeout(r, STATUS_FLUSH_MS + 20)));

describe('Badge Cần bạn trên thanh icon (F16 R6)', () => {
  it('AC-16-04 (badge): một approval mới → badge tăng 1 trong ≤ 1 s; tên đọc kèm số; về 0 → không còn badge', async () => {
    const engine = createFakeEngine();
    await renderShellApp('vi', { engine });
    expect(badge()).toBeNull();
    expect(needsYouButton()?.getAttribute('aria-label')).toBe('Cần bạn');

    await act(async () => engine.emit('approvals', [{ type: 'approvals', pending: 2 }]));
    await flush();
    expect(badge()?.textContent).toBe('2');
    const t0 = performance.now();
    await act(async () => engine.emit('approvals', [{ type: 'approvals', pending: 3 }]));
    await flush();
    expect(badge()?.textContent).toBe('3');
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(needsYouButton()?.getAttribute('aria-label')).toBe('Cần bạn, 3 việc đang chờ');

    await act(async () => engine.emit('approvals', [{ type: 'approvals', pending: 0 }]));
    await flush();
    expect(badge()).toBeNull();
    expect(needsYouButton()?.getAttribute('aria-label')).toBe('Cần bạn');
  });

  it('gộp nhiều event, giữ số mới nhất; số lớn hiện 99+, tên đọc vẫn đủ số; icon khác không có badge', async () => {
    const engine = createFakeEngine();
    await renderShellApp('vi', { engine });
    await act(async () => {
      for (let i = 1; i <= 20; i++) engine.emit('approvals', [{ type: 'approvals', pending: i * 10 }]);
    });
    await act(() => new Promise((r) => setTimeout(r, STATUS_FLUSH_MS * 2 + 20)));
    expect(badge()?.textContent).toBe('99+');
    expect(needsYouButton()?.getAttribute('aria-label')).toBe('Cần bạn, 200 việc đang chờ');
    expect(nav().querySelectorAll('[data-testid="needs-you-badge"]')).toHaveLength(1);
  });

  it('tiếng Nhật: tên đọc theo glossary (要対応)', async () => {
    const engine = createFakeEngine();
    await renderShellApp('ja', { engine });
    await act(async () => engine.emit('approvals', [{ type: 'approvals', pending: 4 }]));
    await flush();
    expect(screen.getByRole('navigation', { name: 'メインナビゲーション' }).querySelector('[data-screen="needsYou"]')?.getAttribute('aria-label')).toBe('要対応、対応待ち 4 件');
  });
});
